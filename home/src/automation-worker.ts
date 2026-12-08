import { inspect } from "node:util";
import vm from "node:vm";
import { parentPort } from "node:worker_threads";
import type { AlarmStatus } from "./alarm.ts";
import type { Call, FromWorker, LogLevel, ScriptDevice, ToWorker } from "./automation-protocol.ts";
import type { Entity } from "./broker.ts";

/**
 * One automation script, in its own worker thread (started by automations.ts). The script runs in a vm context
 * that holds only the script API below: no require, no process, no files or network. That keeps scripts
 * from reaching things by accident; it is not a hard sandbox, and the real boundary is that only the
 * tailnet can reach the dashboard.
 *
 * The worker keeps a copy of every device, entity and the alarm, updated by the server, so reading them is
 * immediate. Anything that changes the house is sent to the server, which carries it out and logs it.
 * The API is documented for script writers in AUTOMATIONS.md; keep the two in step.
 */

const port = parentPort!;
const post = (m: FromWorker) => port.postMessage(m);

const devices = new Map<string, ScriptDevice>();
const entities = new Map<string, Entity>();
let connected = false;
let alarmNow: AlarmStatus;
let store: Record<string, unknown> = {};
let filename = "automation.js";

// ---- logging and errors ----

const text = (args: unknown[]) => args.map((a) => (typeof a === "string" ? a : inspect(a, { depth: 4, breakLength: Infinity }))).join(" ");
const log = (level: LogLevel, message: string) => post({ t: "log", level, message });

/** "line 12: x is not defined", the line being the script's own */
function describe(err: unknown): string {
  const e = err as { message?: unknown; stack?: unknown } | null;
  const message = e && typeof e === "object" && "message" in e ? String(e.message) : String(err);
  const stack = e && typeof e === "object" && typeof e.stack === "string" ? e.stack : "";
  const at = stack.split("\n").map((l) => l.match(new RegExp(`${filename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:(\\d+)`))).find(Boolean);
  return at ? `line ${at[1]}: ${message}` : message;
}
const report = (err: unknown, context: string) => log("error", `${context}: ${describe(err)}`);

/** call a script's function, logging what it throws, now or later (an async handler) */
function run(context: string, fn: (...a: never[]) => unknown, ...args: unknown[]) {
  try {
    const r = (fn as (...a: unknown[]) => unknown)(...args);
    if (r && typeof (r as Promise<unknown>).then === "function") (r as Promise<unknown>).then(undefined, (e) => report(e, context));
  } catch (e) {
    report(e, context);
  }
}

process.on("uncaughtException", (e) => report(e, "uncaught error"));
process.on("unhandledRejection", (e) => report(e, "unhandled promise"));

// ---- names ----

const ci = (s: string) => s.trim().toLowerCase();
const objectOf = (e: Entity) => e.id.slice(e.id.lastIndexOf("/") + 1);
const loadOf = (e: Entity) => devices.get(e.device)?.loads[objectOf(e)] ?? null;
const roomOf = (e: Entity) => loadOf(e)?.room ?? devices.get(e.device)?.room ?? null;
/** what logs call it: an appliance's label, else "Device/Entity" */
const nameOf = (e: Entity) => loadOf(e)?.label ?? `${devices.get(e.device)?.label ?? e.device}/${e.name}`;
const deviceMatches = (d: ScriptDevice, q: string) => ci(d.id) === q || ci(d.label) === q;

/** the switch entity an appliance (a device's load) is on */
const loadEntity = (d: ScriptDevice, object: string) => [...entities.values()].find((e) => e.device === d.id && e.command && objectOf(e) === object) ?? null;

/**
 * What a name means, in order: an entity id ("presence-gf/occupied"), an appliance's label from the Devices tab
 * ("Porch light"), "Device/Entity" by label or id ("Living room board/CO2"), or a device on its own when it has one
 * switch or one sensor. Case doesn't matter. [] when nothing is called that.
 */
function resolve(name: string): Entity[] {
  if (typeof name !== "string") throw new TypeError(`expected a device name (a string), got ${inspect(name)}`);
  const exact = entities.get(name);
  if (exact) return [exact];
  const q = ci(name);
  const apps: Entity[] = [];
  for (const d of devices.values())
    for (const [object, load] of Object.entries(d.loads))
      if (load.label && ci(load.label) === q) {
        const e = loadEntity(d, object);
        if (e) apps.push(e);
      }
  if (apps.length) return apps;
  for (let i = q.indexOf("/"); i > 0; i = q.indexOf("/", i + 1)) {
    const dq = q.slice(0, i).trim(), eq = q.slice(i + 1).trim();
    const found = [...entities.values()].filter((e) => {
      const d = devices.get(e.device);
      return d && deviceMatches(d, dq) && (ci(e.name) === eq || ci(objectOf(e)) === eq);
    });
    if (found.length) return found;
  }
  const own = [...entities.values()].filter((e) => {
    const d = devices.get(e.device);
    return d && deviceMatches(d, q) && !e.diagnostic && !e.setting;
  });
  if (!own.length) return [];
  const switches = own.filter((e) => e.command);
  if (switches.length === 1) return switches;
  if (own.length === 1) return own;
  const label = devices.get(own[0].device)!.label;
  throw new Error(`"${name}" has several: say which, e.g. ${own.slice(0, 4).map((e) => `"${label}/${e.name}"`).join(", ")}`);
}

/** every entity a name or list of names means; throws for a name that means nothing */
function pick(names: unknown): Entity[] {
  const list = Array.isArray(names) ? names : [names];
  return list.flatMap((n) => {
    const found = resolve(n as string);
    if (!found.length) throw new Error(`nothing is called "${n}"${connected ? "" : " (not connected to the broker yet)"}`);
    return found;
  });
}
function one(name: unknown): Entity {
  if (Array.isArray(name)) throw new TypeError("give one name here, not a list");
  return pick(name)[0];
}

// ---- what a script sees ----

function entityInfo(e: Entity) {
  const d = devices.get(e.device);
  const load = loadOf(e);
  return {
    id: e.id,
    name: e.name,
    label: nameOf(e),
    device: e.device,
    deviceLabel: d?.label ?? e.device,
    room: roomOf(e),
    kind: load?.kind ?? null,
    component: e.component,
    deviceClass: e.deviceClass,
    unit: e.unit,
    value: e.value,
    speed: e.speed,
    speeds: e.speeds,
    options: e.options,
    online: connected && d?.available !== false,
    changedAt: e.at,
  };
}
const deviceInfo = (d: ScriptDevice) => ({
  id: d.id,
  label: d.label,
  room: d.room,
  opening: d.opening,
  model: d.model,
  ip: d.ip,
  camera: d.camera,
  online: d.available,
});
const alarmInfo = () => ({ armed: alarmNow.armed, reason: alarmNow.reason, ringing: alarmNow.ringing, away: alarmNow.scheduled === "away" });

function appliances(kind: string | null, rooms: unknown[]): string[] {
  const want = new Set(rooms.flat().map((r) => ci(String(r))));
  const ids: string[] = [];
  for (const d of devices.values())
    for (const [object, load] of Object.entries(d.loads)) {
      if (kind && load.kind !== kind) continue;
      if (want.size && !want.has(load.room ?? d.room ?? "")) continue;
      const e = loadEntity(d, object);
      if (e) ids.push(e.id);
    }
  return ids;
}

// ---- time ----

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const FULL_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
function dayMask(spec: unknown): number {
  if (spec === undefined || spec === null) return 127;
  const list = Array.isArray(spec) ? spec : String(spec).split(/[\s,]+/);
  let mask = 0;
  for (const raw of list) {
    const s = ci(String(raw));
    if (!s) continue;
    if (s === "daily" || s === "everyday" || s === "all") mask |= 127;
    else if (s === "weekdays") mask |= 0b0111110;
    else if (s === "weekends" || s === "weekend") mask |= 0b1000001;
    else {
      const i = DAY_NAMES.indexOf(s.slice(0, 3));
      if (i < 0 || (s !== DAY_NAMES[i] && s !== FULL_DAYS[i])) throw new TypeError(`"${raw}" isn't a day: use mon..sun, weekdays, weekends or daily`);
      mask |= 1 << i;
    }
  }
  if (!mask) throw new TypeError("no days given");
  return mask;
}
function clock(hhmm: unknown): number {
  const m = String(hhmm).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new TypeError(`"${hhmm}" isn't a time: use "HH:MM", 24-hour`);
  return Number(m[1]) * 60 + Number(m[2]);
}
const UNIT: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** 5000, "30s", "10m", "1h30m" -> ms */
function duration(d: unknown): number {
  if (typeof d === "number" && Number.isFinite(d) && d >= 0) return d;
  const s = String(d).replace(/\s+/g, "");
  if (!/^(\d+(\.\d+)?(ms|s|m|h|d))+$/.test(s)) throw new TypeError(`"${d}" isn't a duration: use ms, or text like "30s", "10m", "1h30m"`);
  return [...s.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)].reduce((n, [, v, u]) => n + Number(v) * UNIT[u], 0);
}
const minuteOf = (d: Date) => d.getHours() * 60 + d.getMinutes();

// ---- triggers ----

type Fn = (...a: never[]) => unknown;
const describeName = (n: unknown) => (typeof n === "function" ? n.name || "function" : Array.isArray(n) ? `[${n.length} names]` : JSON.stringify(n));

interface OnTrigger {
  names: unknown;
  label: string;
  hasMatch: boolean;
  match: unknown;
  holdMs: number | null;
  fn: Fn;
  /** held triggers: a timer per entity counting down, and the entities that already fired this time round */
  timers: Map<string, { timer: NodeJS.Timeout; before: unknown; since: number }>;
  fired: Set<string>;
  warned: boolean;
}
const onTriggers = new Set<OnTrigger>();

/** a trigger's names; a function (on(cameras, ...)) is asked again each time, so devices found later count */
function namesOf(t: OnTrigger): unknown[] {
  let n = t.names;
  if (typeof n === "function") {
    try {
      n = (n as () => unknown)();
    } catch (e) {
      report(e, t.label);
      return [];
    }
  }
  return Array.isArray(n) ? n : [n];
}

function targets(t: OnTrigger, e: Entity): boolean {
  const list = namesOf(t);
  return list.some((n) => {
    try {
      return resolve(n as string).some((x) => x.id === e.id);
    } catch {
      return false;
    }
  });
}
function matches(t: OnTrigger, value: unknown): boolean {
  if (!t.hasMatch) return true;
  if (value === null || value === undefined) return false;
  if (typeof t.match === "function") {
    try {
      return !!(t.match as (v: unknown) => unknown)(value);
    } catch (e) {
      report(e, `${t.label} test`);
      return false;
    }
  }
  return value === t.match;
}
function change(e: Entity, before: unknown, at: number | null) {
  return { ...entityInfo(e), previous: before, at: at ?? Date.now() };
}
/** start a held trigger's countdown for this entity, unless it is counting or already fired */
function hold(t: OnTrigger, e: Entity, before: unknown) {
  if (t.timers.has(e.id) || t.fired.has(e.id)) return;
  const since = e.at ?? Date.now();
  const timer = setTimeout(() => {
    t.timers.delete(e.id);
    t.fired.add(e.id);
    const now = entities.get(e.id) ?? e;
    run(t.label, t.fn, now.value, before, change(now, before, since));
  }, t.holdMs!);
  t.timers.set(e.id, { timer, before, since });
}
function release(t: OnTrigger, id: string) {
  const h = t.timers.get(id);
  if (h) clearTimeout(h.timer);
  t.timers.delete(id);
  t.fired.delete(id);
}

function onEntity(next: Entity) {
  const prev = entities.get(next.id);
  entities.set(next.id, next);
  if (prev && prev.value === next.value && prev.speed === next.speed) return;
  const before = prev?.value ?? null;
  // a retained value replayed on (re)connect is old news: it never triggers, but a held trigger can start counting from it
  const live = next.at !== null;
  for (const t of onTriggers) {
    if (!targets(t, next)) continue;
    const now = matches(t, next.value);
    if (t.holdMs !== null) {
      if (!now) release(t, next.id);
      else hold(t, next, before);
      continue;
    }
    if (!live) continue;
    if (t.hasMatch && (!now || matches(t, before))) continue; // only on becoming a match
    run(t.label, t.fn, next.value, before, change(next, before, next.at));
  }
}

interface AtTrigger { minute: number; days: number; fn: Fn; label: string }
const atTriggers = new Set<AtTrigger>();
let lastMinute = -1;
function tick() {
  const now = new Date();
  const key = Math.floor(now.getTime() / 60_000);
  if (key !== lastMinute) {
    lastMinute = key;
    const m = minuteOf(now);
    for (const t of atTriggers) if (t.minute === m && t.days & (1 << now.getDay())) run(t.label, t.fn, now);
  }
  setTimeout(tick, 60_000 - (Date.now() % 60_000) + 20);
}

interface DeviceTrigger { name: string | null; online: boolean; fn: Fn; label: string; warned: boolean }
const deviceTriggers = new Set<DeviceTrigger>();
function onDevice(next: ScriptDevice) {
  const prev = devices.get(next.id);
  devices.set(next.id, next);
  if (!prev || prev.available === next.available || next.available === null || next.availableAt === null) return;
  for (const t of deviceTriggers)
    if (t.online === next.available && (t.name === null || deviceMatches(next, ci(t.name)))) run(t.label, t.fn, deviceInfo(next));
}

const alarmTriggers = new Set<{ fn: Fn }>();
function onAlarmChange(s: AlarmStatus) {
  const was = alarmNow.armed;
  alarmNow = s;
  if (was !== s.armed) for (const t of alarmTriggers) run(s.armed ? "onAlarm (armed)" : "onAlarm (disarmed)", t.fn, s.armed, alarmInfo());
}

/** a minute after starting, say which triggers name nothing: most likely a typo */
function checkNames() {
  for (const t of onTriggers) {
    if (t.warned) continue;
    const list = namesOf(t);
    if (!list.length) {
      t.warned = true;
      log("error", `${t.label}: names nothing yet, so it never runs`);
    }
    for (const n of list) {
      let found = false;
      try {
        found = resolve(n as string).length > 0;
      } catch (e) {
        report(e, t.label);
        found = true;
      }
      if (!found) {
        t.warned = true;
        log("error", `${t.label}: nothing is called ${JSON.stringify(n)}, so it never runs`);
      }
    }
  }
  for (const t of deviceTriggers)
    if (!t.warned && t.name !== null && ![...devices.values()].some((d) => deviceMatches(d, ci(t.name!)))) {
      t.warned = true;
      log("error", `${t.label}: no device is called ${JSON.stringify(t.name)}, so it never runs`);
    }
}

const fnArg = (f: unknown, what: string): Fn => {
  if (typeof f !== "function") throw new TypeError(`${what}: the last argument must be a function`);
  return f as Fn;
};

// ---- calls to the server ----

let nextCall = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
function call(c: Call): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = nextCall++;
    pending.set(id, { resolve, reject });
    post({ t: "call", id, call: c });
  });
}
const all = (ps: Promise<unknown>[]) => Promise.all(ps).then((rs) => rs.every((r) => r === true));

// ---- the script API ----

function on(names: unknown, ...rest: unknown[]) {
  const fn = fnArg(rest.pop(), "on");
  let hasMatch = false, match: unknown, holdMs: number | null = null;
  if (rest.length >= 1) [hasMatch, match] = [true, rest[0]];
  if (rest.length >= 2) {
    const opts = rest[1] as { for?: unknown } | null;
    if (!opts || typeof opts !== "object" || opts.for === undefined) throw new TypeError('on(name, value, options, fn): options is { for: "10m" }');
    holdMs = duration(opts.for);
  }
  if (rest.length > 2) throw new TypeError("on(name, [value], [options], fn): too many arguments");
  const label = `on(${describeName(names)}${hasMatch ? `, ${typeof match === "function" ? "test" : inspect(match)}` : ""}${holdMs !== null ? `, for ${holdMs / 1000}s` : ""})`;
  const t: OnTrigger = { names, label, hasMatch, match, holdMs, fn, timers: new Map(), fired: new Set(), warned: false };
  onTriggers.add(t);
  // a held trigger counts from now for whatever already matches
  if (holdMs !== null) for (const e of entities.values()) if (targets(t, e) && matches(t, e.value)) hold(t, { ...e, at: null }, null);
  return () => {
    onTriggers.delete(t);
    for (const id of [...t.timers.keys()]) release(t, id);
  };
}

function at(time: unknown, ...rest: unknown[]) {
  const fn = fnArg(rest.pop(), "at");
  const t: AtTrigger = { minute: clock(time), days: dayMask(rest[0]), fn, label: `at(${JSON.stringify(time)})` };
  atTriggers.add(t);
  return () => void atTriggers.delete(t);
}

function every(interval: unknown, f: unknown) {
  const fn = fnArg(f, "every");
  const ms = duration(interval);
  if (ms < 1000) throw new RangeError("every(): at least 1s apart");
  const label = `every(${JSON.stringify(interval)})`;
  const timer = setInterval(() => run(label, fn, new Date()), ms);
  return () => clearInterval(timer);
}

function onAvailability(online: boolean) {
  return (...args: unknown[]) => {
    const fn = fnArg(args.pop(), online ? "onOnline" : "onOffline");
    const name = args.length ? String(args[0]) : null;
    const t: DeviceTrigger = { name, online, fn, label: `${online ? "onOnline" : "onOffline"}(${name === null ? "" : JSON.stringify(name)})`, warned: false };
    deviceTriggers.add(t);
    return () => void deviceTriggers.delete(t);
  };
}

const api = {
  on,
  at,
  every,
  onAlarm(f: unknown) {
    const t = { fn: fnArg(f, "onAlarm") };
    alarmTriggers.add(t);
    return () => void alarmTriggers.delete(t);
  },
  onOffline: onAvailability(false),
  onOnline: onAvailability(true),

  state: (name: unknown) => one(name).value,
  entity: (name: unknown) => entityInfo(one(name)),
  online: (name: unknown) => entityInfo(one(name)).online,
  entities: () => [...entities.values()].map(entityInfo),
  devices: () => [...devices.values()].map(deviceInfo),
  lights: (...rooms: unknown[]) => appliances("light", rooms),
  fans: (...rooms: unknown[]) => appliances("fan", rooms),
  purifiers: (...rooms: unknown[]) => appliances("purifier", rooms),
  appliances: (...rooms: unknown[]) => appliances(null, rooms),
  cameras: () =>
    [...entities.values()].filter((e) => devices.get(e.device)?.camera && e.component === "binary_sensor" && e.deviceClass === "occupancy").map((e) => e.id),

  turnOn: (names: unknown) => all(pick(names).map((e) => call({ op: "switch", entity: e.id, on: true }))),
  turnOff: (names: unknown) => all(pick(names).map((e) => call({ op: "switch", entity: e.id, on: false }))),
  toggle: (names: unknown) => all(pick(names).map((e) => call({ op: "toggle", entity: e.id }))),
  setSpeed(names: unknown, speed: unknown) {
    if (!Number.isInteger(speed) || (speed as number) < 1) throw new RangeError(`setSpeed: speed must be a whole number from 1, got ${inspect(speed)}`);
    return all(pick(names).map((e) => call({ op: "speed", entity: e.id, speed: speed as number })));
  },
  setMode(names: unknown, mode: unknown) {
    if (typeof mode !== "string" || !mode) throw new TypeError(`setMode: mode must be text like "Auto", got ${inspect(mode)}`);
    return all(pick(names).map((e) => call({ op: "mode", entity: e.id, mode })));
  },
  setSetting(name: unknown, value: unknown) {
    if (typeof value !== "boolean" && typeof value !== "string") throw new TypeError(`setSetting: value must be true/false or an option, got ${inspect(value)}`);
    return call({ op: "setting", entity: one(name).id, value }).then((r) => r === true);
  },
  notify(title: unknown, message?: unknown, opts?: unknown) {
    const o = (opts ?? {}) as { priority?: unknown; tags?: unknown };
    const priority = o.priority === undefined ? undefined : Number(o.priority);
    if (priority !== undefined && !(Number.isInteger(priority) && priority >= 1 && priority <= 5)) throw new RangeError("notify: priority is 1 (min) to 5 (max)");
    const tags = Array.isArray(o.tags) ? o.tags.join(",") : o.tags === undefined ? undefined : String(o.tags);
    return call({ op: "notify", title: String(title), message: message === undefined ? "" : String(message), priority, tags }).then((r) => r === true);
  },
  alarm: Object.freeze({
    get armed() {
      return alarmNow.armed;
    },
    get reason() {
      return alarmNow.reason;
    },
    get ringing() {
      return alarmNow.ringing;
    },
    get away() {
      return alarmNow.scheduled === "away";
    },
    arm: () => call({ op: "alarm", armed: true }).then(() => true),
    disarm: () => call({ op: "alarm", armed: false }).then(() => true),
  }),

  wait: (d: unknown) => new Promise<void>((resolve) => setTimeout(resolve, duration(d))),
  between(start: unknown, end: unknown) {
    const s = clock(start), e = clock(end), m = minuteOf(new Date());
    return s <= e ? s <= m && m < e : m >= s || m < e;
  },
  isDay: (days: unknown) => (dayMask(days) & (1 << new Date().getDay())) !== 0,
  log: (...args: unknown[]) => log("info", text(args)),
  console: Object.freeze({
    log: (...args: unknown[]) => log("info", text(args)),
    info: (...args: unknown[]) => log("info", text(args)),
    warn: (...args: unknown[]) => log("info", text(args)),
    error: (...args: unknown[]) => log("error", text(args)),
  }),
  store: Object.freeze({
    get: (key: unknown) => store[String(key)],
    set(key: unknown, value: unknown) {
      if (value === undefined) throw new TypeError("store.set: value can't be undefined (use store.delete)");
      const json = JSON.stringify(value);
      store[String(key)] = JSON.parse(json);
      post({ t: "store", key: String(key), value: json });
    },
    delete(key: unknown) {
      delete store[String(key)];
      post({ t: "store", key: String(key), value: null });
    },
    keys: () => Object.keys(store),
  }),
  // timers that report a callback's errors like the triggers do
  setTimeout: (f: unknown, d?: unknown, ...a: unknown[]) => setTimeout(() => run("setTimeout", fnArg(f, "setTimeout"), ...a), duration(d ?? 0)),
  setInterval: (f: unknown, d?: unknown, ...a: unknown[]) => setInterval(() => run("setInterval", fnArg(f, "setInterval"), ...a), Math.max(1000, duration(d ?? 0))),
  clearTimeout: (t: NodeJS.Timeout) => clearTimeout(t),
  clearInterval: (t: NodeJS.Timeout) => clearInterval(t),
};

// ---- messages from the server ----

function start(m: Extract<ToWorker, { t: "init" }>) {
  filename = `automation-${m.id}.js`;
  connected = m.connected;
  for (const d of m.devices) devices.set(d.id, d);
  for (const e of m.entities) entities.set(e.id, e);
  alarmNow = m.alarm;
  store = m.store;

  const context = vm.createContext({ ...api }, { name: m.name, codeGeneration: { strings: false, wasm: false } });
  let script: vm.Script;
  try {
    script = new vm.Script(`(async () => {\n${m.code}\n})()`, { filename, lineOffset: -1 });
  } catch (e) {
    post({ t: "fatal", message: describe(e) });
    return;
  }
  tick();
  setTimeout(checkNames, 60_000);
  try {
    (script.runInContext(context, { timeout: 5000 }) as Promise<unknown>).then(undefined, (e) => post({ t: "fatal", message: describe(e) }));
  } catch (e) {
    post({ t: "fatal", message: describe(e) });
  }
}

port.on("message", (m: ToWorker) => {
  switch (m.t) {
    case "init":
      return start(m);
    case "entity":
      return onEntity(m.entity);
    case "device":
      return onDevice(m.device);
    case "device-removed":
      return void devices.delete(m.id);
    case "broker":
      connected = m.connected;
      return;
    case "alarm":
      return onAlarmChange(m.alarm);
    case "reply": {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (!p) return;
      return m.ok ? p.resolve(m.result) : p.reject(new Error(m.error));
    }
    case "ping":
      return post({ t: "pong" });
  }
});
