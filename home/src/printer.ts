import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { device, entity, onConnect, publish, snapshot } from "./broker.ts";
import { config } from "./config.ts";

/**
 * The Ender 3 (Klipper on a Raspberry Pi), read through Moonraker's HTTP API at PRINTER_URL; off while that's empty.
 *
 * Every 10 s: what it's printing, how far along it is, temperatures and part fan. Only GETs: nothing here can start, stop or
 * change a print (that's Mainsail, the page at PRINTER_URL).
 *
 * PRINTER_URL is the printer's Caddy address, not the Pi's own: macOS Local Network privacy blocks this daemon from the
 * LAN, while Caddy on this Mac can reach it (see README, "3D printer").
 *
 * The readings are kept in memory for GET /api/printer, and published to MQTT like an ESPHome board, with Home Assistant
 * discovery, so the device list shows the printer and automations can use it:
 *   ender3/sensor/<object>/state, ender3/status online|offline
 *
 * The printer can't tell what it draws, but the smart plug it's on can. Which plug that is gets chosen on the Printer tab
 * (kept in home.db), and its power is recorded once a minute from then on (printer_power).
 */

const POLL_MS = 10_000;
const TIMEOUT_MS = 8_000;
const NODE = "ender3";
const OBJECTS = ["webhooks", "print_stats", "display_status", "virtual_sdcard", "extruder", "heater_bed", "fan"];

export interface PrinterState {
  configured: boolean;
  /** Moonraker answered within the last two polls */
  available: boolean;
  /** when it last answered (ms since epoch) */
  at: number | null;
  /** Mainsail */
  url: string | null;
  /** Klipper's print state, or "klipper" while Klipper itself isn't ready (printer board off, emergency stop) */
  state: "standby" | "printing" | "paused" | "complete" | "cancelled" | "error" | "klipper" | null;
  statusText: string | null;
  /** Klipper's own words about an error */
  message: string | null;
  file: string | null;
  /** 0..100 */
  progress: number | null;
  /** seconds since the print started, pauses included */
  elapsed: number | null;
  /** seconds left, from the slicer's estimate; null when it isn't known or the print has outrun the estimate */
  remaining: number | null;
  /** m of filament used by this print, and what the slicer says it will take */
  filamentUsed: number | null;
  filamentTotal: number | null;
  filamentType: string | null;
  nozzle: { temperature: number | null; target: number | null };
  bed: { temperature: number | null; target: number | null };
  /** part cooling fan, % */
  fan: number | null;
  /** why the last poll failed, while it's unavailable */
  error: string | null;
}

const idle = () => ({
  state: null,
  statusText: null,
  message: null,
  file: null,
  progress: null,
  elapsed: null,
  remaining: null,
  filamentUsed: null,
  filamentTotal: null,
  filamentType: null,
  nozzle: { temperature: null, target: null },
  bed: { temperature: null, target: null },
  fan: null,
});
let state: PrinterState = { configured: !!config.printerUrl, available: false, at: null, url: config.printerUrl || null, ...idle(), error: null };

export const printer = (): PrinterState => state;

const TEXT: Record<string, string> = { standby: "Idle", printing: "Printing", paused: "Paused", complete: "Finished", cancelled: "Cancelled", error: "Error" };

const num = (v: unknown, dp = 0) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10 ** dp) / 10 ** dp : null);

/** One GET. Moonraker reports failures as {"error": {code, message}}. */
async function get(path: string): Promise<{ status: number; result: any; error: string | null }> {
  const res = await fetch(config.printerUrl + path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = (await res.json().catch(() => null)) as { result?: unknown; error?: { message?: string } } | null;
  // no JSON: not Moonraker but the proxy in front of it, saying the Pi is off
  if (!body) throw new Error(`HTTP ${res.status}`);
  return { status: res.status, result: body.result ?? null, error: res.ok ? null : (body.error?.message ?? `HTTP ${res.status}`) };
}

interface Meta {
  estimate: number | null; // s
  filament: number | null; // mm
  type: string | null;
}
let meta: { file: string; info: Meta } | null = null;
/** what the slicer wrote in the file, asked for once per file */
async function metadata(file: string): Promise<Meta | null> {
  if (meta?.file === file) return meta.info;
  try {
    const { result: r } = await get(`/server/files/metadata?filename=${encodeURIComponent(file)}`);
    if (!r) return null;
    const info = { estimate: num(r.estimated_time), filament: num(r.filament_total), type: typeof r.filament_type === "string" ? r.filament_type : null };
    meta = { file, info };
    return info;
  } catch {
    return null; // tried again on the next poll
  }
}

async function poll() {
  const base = { configured: true, available: true, at: Date.now(), url: config.printerUrl, error: null };
  const { status, result, error } = await get(`/printer/objects/query?${OBJECTS.join("&")}`);
  const s = result?.status;
  if (!s || s.webhooks?.state !== "ready") {
    // Moonraker is up but Klipper isn't: 503 when it's disconnected, or shutdown / startup / error in webhooks
    if (!s && status !== 503) throw new Error(error ?? "unexpected answer");
    state = { ...base, ...idle(), state: "klipper", statusText: "Klipper not ready", message: s?.webhooks?.state_message?.trim() || error };
    return;
  }
  const p = s.print_stats ?? {};
  const st: PrinterState["state"] = p.state in TEXT ? p.state : "standby";
  const file: string | null = p.filename || null;
  const m = file ? await metadata(file) : null;
  // display_status is the slicer's own progress by time (M73); without M73 Klipper fills it with the position in the file
  const progress = !file ? null : st === "complete" ? 100 : num((s.display_status?.progress ?? s.virtual_sdcard?.progress ?? 0) * 100);
  const left = m?.estimate && typeof p.print_duration === "number" ? m.estimate - p.print_duration : null;
  state = {
    ...base,
    state: st,
    statusText: TEXT[st!],
    message: p.message || null,
    file,
    progress,
    elapsed: file ? num(p.total_duration) : null,
    remaining: (st === "printing" || st === "paused") && left !== null && left > 0 ? Math.round(left) : null,
    filamentUsed: file ? num((p.filament_used ?? 0) / 1000, 2) : null,
    filamentTotal: m?.filament ? num(m.filament / 1000, 2) : null,
    filamentType: m?.type ?? null,
    nozzle: { temperature: num(s.extruder?.temperature, 1), target: num(s.extruder?.target) },
    bed: { temperature: num(s.heater_bed?.temperature, 1), target: num(s.heater_bed?.target) },
    fan: num((s.fan?.speed ?? 0) * 100),
  };
}

/** What the printer's webcam sees now, as a JPEG. */
export async function printerSnapshot(): Promise<Buffer> {
  const res = await fetch(`${config.printerUrl}/webcam/snapshot`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok || !res.headers.get("content-type")?.startsWith("image/")) throw new Error(`printer webcam: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// ---------- MQTT: Home Assistant discovery + one state topic per reading, like solar.ts ----------

interface Sensor {
  name: string;
  value: (s: PrinterState) => number | string | null;
  unit?: string;
  deviceClass?: string;
  diagnostic?: boolean;
}
const SENSORS: Record<string, Sensor> = {
  status: { name: "Status", value: (s) => s.statusText },
  progress: { name: "Progress", value: (s) => s.progress ?? 0, unit: "%" },
  remaining: { name: "Time left", value: (s) => (s.remaining === null ? 0 : Math.ceil(s.remaining / 60)), unit: "min" },
  file: { name: "File", value: (s) => s.file ?? "None" },
  // diagnostic, so the Climate tab doesn't take the printer for a room sensor
  nozzle_temperature: { name: "Nozzle temperature", value: (s) => s.nozzle.temperature, unit: "°C", deviceClass: "temperature", diagnostic: true },
  bed_temperature: { name: "Bed temperature", value: (s) => s.bed.temperature, unit: "°C", deviceClass: "temperature", diagnostic: true },
};

/** what was last published per topic: only changes are sent */
const sent = new Map<string, string>();
function send(topic: string, payload: string) {
  if (sent.get(topic) !== payload && publish(topic, payload)) sent.set(topic, payload);
}

function announce() {
  sent.clear();
  const device = { name: NODE, identifiers: [`klipper_${NODE}`], manufacturer: "Creality", model: "Ender 3 (Klipper)" };
  for (const [obj, s] of Object.entries(SENSORS)) {
    publish(
      `${config.discoveryPrefix}/sensor/${NODE}/${obj}/config`,
      JSON.stringify({
        name: s.name,
        unique_id: `${NODE}_${obj}`,
        state_topic: `${NODE}/sensor/${obj}/state`,
        availability_topic: `${NODE}/status`,
        ...(s.unit ? { unit_of_measurement: s.unit } : {}),
        ...(s.deviceClass ? { device_class: s.deviceClass } : {}),
        ...(s.diagnostic ? { entity_category: "diagnostic" } : {}),
        device,
      }),
    );
  }
  publishStates();
}

let polled = false;
function publishStates() {
  if (!polled) return; // nothing known yet: don't say "offline" on every restart
  send(`${NODE}/status`, state.available ? "online" : "offline");
  if (!state.available) return;
  for (const [obj, s] of Object.entries(SENSORS)) {
    const v = s.value(state);
    if (v !== null) send(`${NODE}/sensor/${obj}/state`, String(v));
  }
}

// ---------- power: the smart plug the printer is on, recorded each minute ----------

const MINUTE = 60_000;
mkdirSync(config.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, "home.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS printer_plug (
    id   INTEGER PRIMARY KEY CHECK (id = 1),
    plug TEXT NOT NULL                 -- entity id of the plug's power sensor, e.g. 0xa4c13811270dffff/power; no row: none chosen
  );
  CREATE TABLE IF NOT EXISTS printer_power (
    plug  TEXT NOT NULL,               -- as printer_plug: each plug keeps its own history
    at    INTEGER NOT NULL,            -- ms since epoch, on the minute
    power REAL NOT NULL,               -- W
    status TEXT,                       -- what the printer was doing (powerStatus); null if not known (added later: see below)
    PRIMARY KEY (plug, at)
  ) WITHOUT ROWID;
`);
// tables made before the status was recorded get its column
if (!(db.prepare("PRAGMA table_info(printer_power)").all() as { name: string }[]).some((c) => c.name === "status"))
  db.exec("ALTER TABLE printer_power ADD COLUMN status TEXT");
const qPlug = db.prepare("SELECT plug FROM printer_plug WHERE id = 1");
const qSetPlug = db.prepare("INSERT INTO printer_plug (id, plug) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET plug = excluded.plug");
const qClearPlug = db.prepare("DELETE FROM printer_plug");
const qPower = db.prepare("INSERT OR IGNORE INTO printer_power (plug, at, power, status) VALUES (?, ?, ?, ?)");
// node:sqlite binds JS numbers as REAL: the bucket is cast so `at / bucket` is integer division
const qPowerRange = db.prepare(`
  SELECT (at / CAST(?1 AS INTEGER)) * CAST(?1 AS INTEGER) AS t, AVG(power) AS power
  FROM printer_power WHERE plug = ?2 AND at >= ?3 GROUP BY at / CAST(?1 AS INTEGER) ORDER BY t
`);

const qStatusRange = db.prepare(`
  SELECT (at / CAST(?1 AS INTEGER)) * CAST(?1 AS INTEGER) AS t, status, COUNT(*) AS n
  FROM printer_power WHERE plug = ?2 AND at >= ?3 AND status IS NOT NULL GROUP BY at / CAST(?1 AS INTEGER), status ORDER BY n
`);
const qByStatus = db.prepare(`
  SELECT status, AVG(power) AS power, COUNT(*) AS minutes FROM printer_power
  WHERE plug = ? AND at >= ? AND status IS NOT NULL GROUP BY status ORDER BY power DESC
`);
// energy: each recorded minute counts for a sixtieth of an hour at its power; minutes with no reading aren't guessed
const qEnergy = db.prepare(`
  SELECT strftime(?1, at / 1000, 'unixepoch', 'localtime') AS k, SUM(power) / 60000.0 AS kwh
  FROM printer_power WHERE plug = ?2 AND at >= ?3 GROUP BY k
`);
const qEnergySince = db.prepare("SELECT SUM(power) / 60000.0 AS kwh, MIN(at) AS first FROM printer_power WHERE plug = ? AND at >= ?");

const chosenPlug = () => (qPlug.get() as { plug: string } | undefined)?.plug ?? null;

export interface Plug {
  /** entity id of its power sensor: the plug's Zigbee address, so a rename doesn't lose it */
  id: string;
  label: string;
  /** W now */
  power: number | null;
  available: boolean;
}

/** Smart plugs: devices with both a relay and a (not diagnostic) power sensor. Wall switches' power is diagnostic; the UPS and inverter have no relay. */
function plugs(): Plug[] {
  const all = snapshot().entities;
  const relays = new Set(all.filter((e) => e.component === "switch" && e.command && !e.setting).map((e) => e.device));
  return all
    .filter((e) => e.component === "sensor" && e.deviceClass === "power" && !e.diagnostic && relays.has(e.device))
    .map((e) => {
      const d = device(e.device);
      return { id: e.id, label: d?.label ?? e.device, power: typeof e.value === "number" ? e.value : null, available: d?.available !== false };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

export interface PrinterEnergy {
  by: "hour" | "day";
  /** every hour or day of the period, the current one last; kwh is null where nothing was recorded */
  items: { at: number; kwh: number | null }[];
  /** kWh over all of them */
  total: number;
  /** the print under way: kWh so far, and whether recording only began after the print did */
  print: { kwh: number; partial: boolean } | null;
}
/** kWh per clock hour for up to 24 h, else per calendar day (the server's local time) */
function energy(plug: string, hours: number): PrinterEnergy {
  const by = hours <= 24 ? "hour" : "day";
  const n = by === "hour" ? hours : Math.ceil(hours / 24);
  const p2 = (v: number) => String(v).padStart(2, "0");
  const slots = Array.from({ length: n }, (_, i) => {
    const d = new Date();
    if (by === "hour") d.setMinutes(0, 0, 0);
    else d.setHours(0, 0, 0, 0);
    if (by === "hour") d.setTime(d.getTime() - (n - 1 - i) * 3_600_000);
    else d.setDate(d.getDate() - (n - 1 - i));
    const day = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    return { at: d.getTime(), key: by === "hour" ? `${day} ${p2(d.getHours())}` : day };
  });
  const rows = qEnergy.all(by === "hour" ? "%Y-%m-%d %H" : "%Y-%m-%d", plug, slots[0].at) as { k: string; kwh: number }[];
  const found = new Map(rows.map((r) => [r.k, r.kwh]));
  const round = (v: number) => Math.round(v * 10_000) / 10_000;
  const busy = state.available && (state.state === "printing" || state.state === "paused");
  let print: PrinterEnergy["print"] = null;
  if (busy && state.at !== null && state.elapsed !== null) {
    const start = state.at - state.elapsed * 1000;
    const r = qEnergySince.get(plug, start) as { kwh: number | null; first: number | null };
    if (r.kwh !== null && r.first !== null) print = { kwh: round(r.kwh), partial: r.first - start > 2 * MINUTE };
  }
  return {
    by,
    items: slots.map((s) => ({ at: s.at, kwh: found.has(s.key) ? round(found.get(s.key)!) : null })),
    total: round(rows.reduce((a, r) => a + r.kwh, 0)),
    print,
  };
}

/** The plugs to choose from, the chosen one, its energy, and its power over the last `hours`, averaged to at most ~720 points. */
export function printerPower(hours: number): { hours: number; plug: string | null; plugs: Plug[]; items: { at: number; power: number; status: string | null }[]; byStatus: { status: string; power: number; minutes: number }[]; energy: PrinterEnergy | null } {
  const span = hours * 3_600_000;
  const bucket = Math.max(MINUTE, Math.round(span / 720 / MINUTE) * MINUTE);
  const plug = chosenPlug();
  const rows = plug ? (qPowerRange.all(bucket, plug, Date.now() - span) as { t: number; power: number }[]) : [];
  const since = Date.now() - span;
  // a bucket's status is the one it spent most minutes in: rows come fewest first, so the last one set wins
  const statusAt = new Map<number, string>();
  if (plug) for (const r of qStatusRange.all(bucket, plug, since) as { t: number; status: string }[]) statusAt.set(Number(r.t), r.status);
  const byStatus = plug ? (qByStatus.all(plug, since) as { status: string; power: number; minutes: number }[]) : [];
  return { hours, plug, plugs: plugs(), byStatus: byStatus.map((r) => ({ ...r, power: Math.round(r.power * 10) / 10 })), items: rows.map((r) => ({ at: Number(r.t), power: Math.round(r.power * 10) / 10, status: statusAt.get(Number(r.t)) ?? null })), energy: plug ? energy(plug, hours) : null };
}

/** Choose the plug (an id from `plugs`), or null for none. Recorded history is kept. False for an id that isn't a plug. */
export function setPrinterPlug(id: string | null): boolean {
  if (id === null) qClearPlug.run();
  else if (plugs().some((p) => p.id === id)) qSetPlug.run(id);
  else return false;
  return true;
}

/**
 * What the printer is doing, as far as its power goes: its status, except "Heating" while a heater is more than HEATING_C
 * short of its target. Klipper calls that "printing" (or "standby" for a preheat), but it draws far more than either.
 */
const HEATING_C = 5;
function powerStatus(): string | null {
  if (!polled) return null;
  if (!state.available) return "Offline";
  const warming = [state.nozzle, state.bed].some((h) => h.target && h.temperature !== null && h.target - h.temperature > HEATING_C);
  return warming ? "Heating" : state.statusText;
}

function samplePower(at: number) {
  const plug = chosenPlug();
  const e = plug ? entity(plug) : undefined;
  // a gap means "unknown": the broker down, or the plug offline. A plug reports only changes, so its last value stands till the next
  if (!plug || !e || !snapshot().connected || device(e.device)?.available === false) return;
  if (typeof e.value === "number" && Number.isFinite(e.value)) qPower.run(plug, at, e.value, powerStatus());
}

export function startPrinter(log: { info: (m: string) => void; warn: (m: string) => void }) {
  if (!config.printerUrl) return;
  let failures = 0;
  const tick = async () => {
    try {
      await poll();
      if (failures >= 2) log.info("printer: answers again");
      failures = 0;
      polled = true;
    } catch (err) {
      failures++;
      const e = err as Error & { cause?: Error };
      // one missed poll is nothing; two in a row and it's off
      if (failures === 2) {
        state = { ...state, ...idle(), available: false, error: e.cause?.message || e.message };
        polled = true;
        log.warn(`printer: ${state.error}`);
      }
    }
    publishStates();
    setTimeout(tick, POLL_MS);
  };
  void tick();
  onConnect(announce);
  // hourly too, in case the broker lost its retained messages
  setInterval(announce, 3_600_000);
  const record = () => {
    const at = Math.floor(Date.now() / MINUTE) * MINUTE;
    try {
      samplePower(at);
    } catch (err) {
      log.warn(`printer: couldn't record power: ${(err as Error).message}`);
    }
    setTimeout(record, at + MINUTE - Date.now() + 50);
  };
  setTimeout(record, MINUTE - (Date.now() % MINUTE) + 50);
  log.info(`printer: reading ${config.printerUrl} every ${POLL_MS / 1000} s`);
}
