import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import { Worker } from "node:worker_threads";
import { onAlarm, setArmed, status } from "./alarm.ts";
import type { Call, FromWorker, LogLevel, ScriptDevice, ToWorker } from "./automation-protocol.ts";
import { choose, command, type Device, device, type Entity, entity, setMode, setSpeed, snapshot, subscribe } from "./broker.ts";
import { config } from "./config.ts";
import { isCamera } from "./frigate.ts";
import { notifyText } from "./notify.ts";

/**
 * Automations: JavaScript the user writes on the dashboard, e.g.
 *   at("19:00", () => turnOn("Porch light"));
 * Each enabled script runs in its own worker thread (automation-worker.ts), so one that throws, loops or
 * crashes only stops itself. Scripts are kept in home.db with what they log and their store; saving a script
 * restarts it. The script API is documented in AUTOMATIONS.md.
 *
 * Guards, so a mistake can't run away with the house:
 *   - a script that doesn't answer for 20 s (an endless loop) is stopped
 *   - more than 60 actions in a minute (a trigger and an action feeding each other) stops it; notifications: 10 a minute
 *   - the siren can't be switched (it follows the alarm), nor can a board's settings through turnOn/turnOff
 *   - a worker gets 64 MB
 */

mkdirSync(config.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, "home.db"));
const isNew = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'automations'").get();
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS automations (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    code       TEXT NOT NULL,
    enabled    INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,       -- ms since epoch
    updated_at INTEGER NOT NULL
  );
  -- what each script logged, did and got wrong; the newest 1000 per script are kept
  CREATE TABLE IF NOT EXISTS automation_logs (
    id            INTEGER PRIMARY KEY,
    automation_id INTEGER NOT NULL,
    at            INTEGER NOT NULL,
    level         TEXT NOT NULL,       -- 'info' (log(), started/stopped) | 'action' (something switched) | 'error'
    message       TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS automation_logs_by ON automation_logs(automation_id, id);
  -- each script's store (store.set), JSON values
  CREATE TABLE IF NOT EXISTS automation_store (
    automation_id INTEGER NOT NULL,
    key           TEXT NOT NULL,
    value         TEXT NOT NULL,
    PRIMARY KEY (automation_id, key)
  ) WITHOUT ROWID;
`);

/** What person-lights (src/personlights.ts, before automations) did, as the first script. Added once, when the table is made. */
const PERSON_LIGHTS = `// While the alarm is armed, when a camera starts seeing someone, turn on the lights in these rooms.
// Only lights that are off are switched, so one turned off by hand stays off while the person is still
// in view. Nothing is turned off afterwards. Disarmed, nothing happens: the camera is in the living room.
const ROOMS = ${JSON.stringify((process.env.PERSON_LIGHT_ROOMS ?? "porch,living,lobby,dining").split(",").map((r) => r.trim()).filter(Boolean))};

on(cameras, true, async (seen, before, change) => {
  if (!alarm.armed) return;
  const off = lights(...ROOMS).filter((light) => state(light) !== true);
  log(\`person on \${change.deviceLabel}: \${off.length ? "lights on" : "all lights already on"}\`);
  await turnOn(off);
});
`;
if (isNew) {
  const now = Date.now();
  db.prepare("INSERT INTO automations (name, code, enabled, created_at, updated_at) VALUES (?, ?, 1, ?, ?)").run("Person lights", PERSON_LIGHTS, now, now);
}

// ---- types ----

export type RunState = "running" | "stopped" | "error";
export interface Automation {
  id: number;
  name: string;
  code: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  /** running; stopped (turned off); or error: it stopped itself or was stopped, see `error` */
  state: RunState;
  error: string | null;
}
export interface AutomationLog {
  id: number;
  automationId: number;
  at: number;
  level: LogLevel;
  message: string;
}
export type AutomationUpdate = { type: "automation"; automation: Automation } | { type: "automation-removed"; id: number } | { type: "automation-log"; log: AutomationLog };

type Row = Record<string, string | number | null>;
const qAll = db.prepare("SELECT * FROM automations ORDER BY name COLLATE NOCASE, id");
const qOne = db.prepare("SELECT * FROM automations WHERE id = ?");
const qLog = db.prepare("INSERT INTO automation_logs (automation_id, at, level, message) VALUES (?, ?, ?, ?)");
const qPrune = db.prepare(
  "DELETE FROM automation_logs WHERE automation_id = ? AND id <= (SELECT id FROM automation_logs WHERE automation_id = ? ORDER BY id DESC LIMIT 1 OFFSET 1000)",
);
const qLogs = db.prepare("SELECT * FROM automation_logs WHERE automation_id = ? AND id < ? ORDER BY id DESC LIMIT ?");
const qStore = db.prepare("SELECT key, value FROM automation_store WHERE automation_id = ?");
const qPut = db.prepare("INSERT INTO automation_store (automation_id, key, value) VALUES (?, ?, ?) ON CONFLICT (automation_id, key) DO UPDATE SET value = excluded.value");
const qDrop = db.prepare("DELETE FROM automation_store WHERE automation_id = ? AND key = ?");

// ---- running ----

const PING_MS = 5000;
const STUCK_MS = 20_000;
const MAX_ACTIONS = 60; // a minute
const MAX_NOTIFY = 10; // a minute
const MAX_LOGS = 300; // in 10 s; more are dropped

interface Runner {
  worker: Worker | null;
  state: RunState;
  error: string | null;
  lastPong: number;
  actions: number[];
  notifies: number[];
  logWindow: { start: number; n: number; dropped: number };
  logsSincePrune: number;
}
const runners = new Map<number, Runner>();
const listeners = new Set<(u: AutomationUpdate) => void>();
let appLog: { info: (m: string) => void; warn: (m: string) => void } = console;

const emit = (u: AutomationUpdate) => {
  for (const fn of listeners) fn(u);
};
export function onAutomation(fn: (u: AutomationUpdate) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const toAutomation = (r: Row): Automation => {
  const run = runners.get(Number(r.id));
  return {
    id: Number(r.id),
    name: String(r.name),
    code: String(r.code),
    enabled: Number(r.enabled) === 1,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    state: run?.state ?? "stopped",
    error: run?.error ?? null,
  };
};
export const automations = () => (qAll.all() as Row[]).map(toAutomation);
export const automation = (id: number) => {
  const r = qOne.get(id) as Row | undefined;
  return r ? toAutomation(r) : null;
};
const changed = (id: number) => {
  const a = automation(id);
  if (a) emit({ type: "automation", automation: a });
};

function write(id: number, level: LogLevel, message: string) {
  const r = runners.get(id);
  const now = Date.now();
  if (r) {
    const w = r.logWindow;
    if (now - w.start > 10_000) {
      if (w.dropped) write2(id, now, "error", `${w.dropped} log lines dropped: more than ${MAX_LOGS} in 10 s`);
      r.logWindow = { start: now, n: 0, dropped: 0 };
    }
    if (++r.logWindow.n > MAX_LOGS && level !== "error") {
      r.logWindow.dropped++;
      return;
    }
    if (++r.logsSincePrune >= 100) {
      r.logsSincePrune = 0;
      qPrune.run(id, id);
    }
  }
  write2(id, now, level, message);
}
function write2(id: number, at: number, level: LogLevel, message: string) {
  const text = message.length > 2000 ? `${message.slice(0, 2000)}…` : message;
  const { lastInsertRowid } = qLog.run(id, at, level, text);
  if (level === "error") appLog.warn(`automation ${id}: ${text}`);
  emit({ type: "automation-log", log: { id: Number(lastInsertRowid), automationId: id, at, level, message: text } });
}

/** Newest first; page with `before` = the last one's id. */
export const automationLogs = (id: number, limit = 100, before = Number.MAX_SAFE_INTEGER): AutomationLog[] =>
  (qLogs.all(id, before, limit) as Row[]).map((r) => ({ id: Number(r.id), automationId: Number(r.automation_id), at: Number(r.at), level: r.level as LogLevel, message: String(r.message) }));

const scriptDevice = (d: Device): ScriptDevice => ({ ...d, camera: isCamera(d.id) });
/** the last camera flag each device was sent with: Frigate says which are cameras after the device itself shows up */
const sentCamera = new Map<string, boolean>();

function send(r: Runner, m: ToWorker) {
  r.worker?.postMessage(m);
}
function broadcast(m: ToWorker) {
  for (const r of runners.values()) if (r.state === "running") send(r, m);
}

function stop(id: number, state: RunState, error: string | null = null) {
  const r = runners.get(id);
  if (!r) return;
  const w = r.worker;
  r.worker = null;
  r.state = state;
  r.error = error;
  if (w) void w.terminate();
  if (error) write(id, "error", `stopped: ${error}`);
  else if (w) write(id, "info", "stopped");
  changed(id);
}

/** (Re)start a script from what's saved: stops the old worker, and starts a new one if it is enabled. */
function launch(id: number) {
  const a = automation(id);
  if (runners.get(id)?.worker) stop(id, "stopped");
  if (!a) return;
  const r: Runner = runners.get(id) ?? { worker: null, state: "stopped", error: null, lastPong: 0, actions: [], notifies: [], logWindow: { start: 0, n: 0, dropped: 0 }, logsSincePrune: 0 };
  runners.set(id, r);
  r.error = null;
  r.actions = [];
  r.notifies = [];
  if (!a.enabled) {
    r.state = "stopped";
    changed(id);
    return;
  }
  const worker = new Worker(new URL("./automation-worker.ts", import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 64 }, name: `automation ${id}` });
  r.worker = worker;
  r.state = "running";
  r.lastPong = Date.now();
  const mine = () => r.worker === worker;
  worker.on("message", (m: FromWorker) => {
    if (mine()) void receive(id, r, m);
  });
  worker.on("error", (err) => {
    if (mine()) stop(id, "error", `crashed: ${(err as Error).message ?? err}`);
  });
  worker.on("exit", (code) => {
    if (mine()) stop(id, "error", `exited (code ${code})`);
  });
  const { connected, devices, entities } = snapshot();
  const store = Object.fromEntries((qStore.all(id) as { key: string; value: string }[]).map((s) => [s.key, JSON.parse(s.value)]));
  send(r, { t: "init", id, name: a.name, code: a.code, connected, devices: devices.map(scriptDevice), entities, alarm: status(), store });
  write(id, "info", "started");
  changed(id);
}

/** count one more within the last minute; false when that's over the limit */
function within(times: number[], max: number) {
  const now = Date.now();
  while (times.length && now - times[0] > 60_000) times.shift();
  times.push(now);
  return times.length <= max;
}

const label = (e: Entity) => {
  const d = device(e.device);
  return d?.loads[e.id.slice(e.id.lastIndexOf("/") + 1)]?.label ?? `${d?.label ?? e.device}/${e.name}`;
};
const WHY: Record<string, string> = { offline: "it or the broker is offline", unknown: "it can't be switched", range: "not one it has" };

async function receive(id: number, r: Runner, m: FromWorker) {
  switch (m.t) {
    case "pong":
      r.lastPong = Date.now();
      return;
    case "log":
      return write(id, m.level, m.message);
    case "store":
      if (m.value === null) qDrop.run(id, m.key);
      else qPut.run(id, m.key, m.value);
      return;
    case "fatal":
      return stop(id, "error", m.message);
    case "call": {
      let result = false;
      try {
        result = await perform(id, r, m.call);
      } catch (err) {
        write(id, "error", `${m.call.op}: ${(err as Error).message}`);
      }
      // failures are logged here; the script's promise only says whether it worked
      if (r.worker) send(r, { t: "reply", id: m.id, ok: true, result });
      return;
    }
  }
}

/** Carry out a script's call and log it. True when it was done (sent to the device). */
async function perform(id: number, r: Runner, c: Call): Promise<boolean> {
  if (c.op === "notify") {
    if (!within(r.notifies, MAX_NOTIFY)) {
      write(id, "error", `notify "${c.title}" not sent: more than ${MAX_NOTIFY} a minute`);
      return false;
    }
    if (!config.ntfyUrl) {
      write(id, "error", `notify "${c.title}" not sent: NTFY_URL isn't set`);
      return false;
    }
    const ok = await notifyText(c.title, c.message, { priority: c.priority, tags: c.tags });
    write(id, ok ? "action" : "error", `notify "${c.title}"${ok ? "" : ": ntfy refused it"}`);
    return ok;
  }
  if (!within(r.actions, MAX_ACTIONS)) {
    stop(id, "error", `more than ${MAX_ACTIONS} actions in a minute: a trigger and an action may be setting each other off`);
    return false;
  }
  if (c.op === "alarm") {
    setArmed(c.armed);
    write(id, "action", c.armed ? "alarm armed" : "alarm disarmed");
    return true;
  }
  const e = entity(c.entity);
  if (!e) throw new Error(`no entity "${c.entity}"`);
  const name = label(e);
  if (e.id.endsWith("/switch_siren_on")) throw new Error(`${name}: the siren follows the alarm and can't be switched by a script`);
  let what: string;
  let res: "ok" | "offline" | "unknown" | "range";
  switch (c.op) {
    case "switch":
    case "toggle": {
      if (!e.command) throw new Error(e.setting ? `${name} is a setting: use setSetting` : `${name} isn't a switch`);
      const on = c.op === "switch" ? c.on : e.value !== true;
      what = `${c.op === "toggle" ? "toggle" : on ? "turnOn" : "turnOff"} ${name}${c.op === "toggle" ? ` (to ${on ? "on" : "off"})` : ""}`;
      res = await command(e.id, on);
      break;
    }
    case "speed":
      what = `setSpeed ${name} ${c.speed}`;
      res = await setSpeed(e.id, c.speed);
      if (res === "range" || res === "unknown") throw new Error(e.speeds ? `${name} has speeds 1 to ${e.speeds}` : `${name} has no speeds`);
      break;
    case "mode":
      what = `setMode ${name} ${c.mode}`;
      res = await setMode(e.id, c.mode);
      if (res === "unknown") throw new Error(`${name} has no modes`);
      break;
    case "setting":
      if (!e.setting) throw new Error(`${name} isn't a setting`);
      if (e.options ? typeof c.value !== "string" : typeof c.value !== "boolean") throw new Error(e.options ? `${name} takes one of ${e.options.join(", ")}` : `${name} takes true or false`);
      what = `setSetting ${name} ${c.value}`;
      res = e.options ? await choose(e.id, c.value as string) : await command(e.id, c.value as boolean);
      break;
  }
  if (res === "ok") write(id, "action", what);
  else write(id, "error", `${what}: not done, ${res === "range" && c.op === "mode" ? `its modes are ${entityOptions(e)}` : WHY[res]}`);
  return res === "ok";
}
const entityOptions = (fan: Entity) => snapshot().entities.find((x) => x.device === fan.device && x.options && x.id.endsWith("/mode"))?.options?.join(", ") ?? "none";

// ---- editing ----

/** Null when the script compiles, else what's wrong and on which line. */
export function checkCode(code: string): string | null {
  try {
    new vm.Script(`(async () => {\n${code}\n})()`, { filename: "script.js", lineOffset: -1 });
    return null;
  } catch (err) {
    const e = err as Error;
    const line = e.stack?.match(/script\.js:(\d+)/)?.[1];
    return line ? `line ${line}: ${e.message}` : e.message;
  }
}

export function createAutomation(a: { name: string; code: string; enabled?: boolean }): Automation {
  const now = Date.now();
  const { lastInsertRowid } = db.prepare("INSERT INTO automations (name, code, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(a.name, a.code, a.enabled === false ? 0 : 1, now, now);
  const id = Number(lastInsertRowid);
  launch(id);
  return automation(id)!;
}

/** Change a script's name, code or whether it runs. A change to the code or `enabled` restarts it. Null when there is no such script. */
export function updateAutomation(id: number, p: { name?: string; code?: string; enabled?: boolean }): Automation | null {
  const a = automation(id);
  if (!a) return null;
  db.prepare("UPDATE automations SET name = ?, code = ?, enabled = ?, updated_at = ? WHERE id = ?").run(
    p.name ?? a.name,
    p.code ?? a.code,
    (p.enabled ?? a.enabled) ? 1 : 0,
    Date.now(),
    id,
  );
  if (p.code !== undefined || p.enabled !== undefined) launch(id);
  else changed(id);
  return automation(id);
}

/** Start it again from what's saved, e.g. after it stopped with an error. */
export function restartAutomation(id: number): Automation | null {
  if (!automation(id)) return null;
  launch(id);
  return automation(id);
}

export function deleteAutomation(id: number): boolean {
  if (!automation(id)) return false;
  stop(id, "stopped");
  runners.delete(id);
  db.prepare("DELETE FROM automations WHERE id = ?").run(id);
  db.prepare("DELETE FROM automation_logs WHERE automation_id = ?").run(id);
  db.prepare("DELETE FROM automation_store WHERE automation_id = ?").run(id);
  emit({ type: "automation-removed", id });
  return true;
}

/** AUTOMATIONS.md: the script API, for the dashboard and for ねこ */
export const reference = () => readFileSync(path.join(import.meta.dirname, "..", "AUTOMATIONS.md"), "utf8");

// ---- start ----

export function startAutomations(log: { info: (m: string) => void; warn: (m: string) => void }) {
  appLog = log;
  subscribe((u) => {
    if (u.type === "entity") {
      const d = device(u.entity.device);
      if (d && sentCamera.get(d.id) !== isCamera(d.id)) {
        sentCamera.set(d.id, isCamera(d.id));
        broadcast({ t: "device", device: scriptDevice(d) });
      }
      broadcast({ t: "entity", entity: u.entity });
    } else if (u.type === "device") {
      sentCamera.set(u.device.id, isCamera(u.device.id));
      broadcast({ t: "device", device: scriptDevice(u.device) });
    } else if (u.type === "device-removed") broadcast({ t: "device-removed", id: u.id });
    else if (u.type === "broker") broadcast({ t: "broker", connected: u.connected });
  });
  onAlarm((alarm) => broadcast({ t: "alarm", alarm }));

  // the watchdog: a script stuck in a loop stops answering
  setInterval(() => {
    const now = Date.now();
    for (const [id, r] of runners) {
      if (r.state !== "running") continue;
      if (now - r.lastPong > STUCK_MS) stop(id, "error", `not responding for ${STUCK_MS / 1000} s (an endless loop?)`);
      else send(r, { t: "ping" });
    }
  }, PING_MS).unref();

  // Start once the broker has connected and replayed its retained messages, so a script starts out knowing the
  // devices (and which are cameras); without a broker, start after 15 s anyway.
  let begun = false;
  const begin = () => {
    if (begun) return;
    begun = true;
    clearTimeout(fallback);
    offBroker();
    for (const a of automations()) launch(a.id);
    log.info(`automations: ${automations().filter((a) => a.enabled).length} running`);
  };
  const fallback = setTimeout(begin, 15_000);
  const offBroker = subscribe((u) => {
    if (u.type === "broker" && u.connected) setTimeout(begin, 3000);
  });
  if (snapshot().connected) setTimeout(begin, 3000);
}
