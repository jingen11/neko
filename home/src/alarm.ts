import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Entity, entity, snapshot, subscribe, type Update } from "./broker.ts";
import { config, layout } from "./config.ts";
import { notifyAlarm } from "./notify.ts";
import { keepSounding, silence } from "./siren.ts";

/**
 * The alarm, kept in home.db so a restart doesn't drop it.
 *
 * It arms itself from a schedule, in the box's local time:
 *   - armed periods: windows like 23:00-07:00 on chosen days of the week (Mon-Fri, Sat+Sun, or every day).
 *     An end before the start runs past midnight; such a period belongs to the day it starts on,
 *     so a Friday 23:00-07:00 runs into Saturday morning.
 *   - away days: date ranges, armed all day long
 * Arming or disarming by hand overrides the schedule until the schedule itself next changes
 * (e.g. disarm at 23:30 inside a 23:00-07:00 period -> stays disarmed until 07:00, then follows the schedule).
 *
 * Each armed stretch is a session; while one is open, every live sensor change and every board going
 * online/offline is written to alarm_events, except from sensors left out of the alarm (alarm_devices). Each alarm among them sends a notification, and one that isn't a low battery or tamper starts the siren.
 * The siren sounds until it is cleared (clearSiren: it stops, the alarm stays armed, and the next alarm sounds it again)
 * or the alarm is disarmed. Retained values replayed on (re)connect are skipped:
 * they are old readings, not something that happened while armed.
 */

mkdirSync(config.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, "home.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS alarm_periods (
    id    INTEGER PRIMARY KEY,
    start TEXT NOT NULL,               -- HH:MM local
    end   TEXT NOT NULL,               -- HH:MM local; before start = runs past midnight
    days  INTEGER NOT NULL DEFAULT 127 -- days it starts on, bit n = day n (0 Sunday .. 6 Saturday); 127 = every day
  );
  CREATE TABLE IF NOT EXISTS alarm_away (
    id        INTEGER PRIMARY KEY,
    from_date TEXT NOT NULL,           -- YYYY-MM-DD local, inclusive
    to_date   TEXT NOT NULL,           -- YYYY-MM-DD local, inclusive
    note      TEXT
  );
  -- one row: a manual arm/disarm, and what the schedule said when it was made
  CREATE TABLE IF NOT EXISTS alarm_override (
    id        INTEGER PRIMARY KEY CHECK (id = 1),
    armed     INTEGER NOT NULL,
    scheduled TEXT NOT NULL,           -- 'away' | 'schedule' | 'off'
    at        INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS alarm_sessions (
    id          INTEGER PRIMARY KEY,
    armed_at    INTEGER NOT NULL,      -- ms since epoch
    disarmed_at INTEGER,               -- null while still armed
    reason      TEXT NOT NULL          -- 'away' | 'schedule' | 'manual'
  );
  CREATE TABLE IF NOT EXISTS alarm_events (
    id         INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES alarm_sessions(id),
    at         INTEGER NOT NULL,       -- ms since epoch
    kind       TEXT NOT NULL,          -- 'entity' (a reading changed) | 'availability' (board online/offline)
    device     TEXT NOT NULL,          -- e.g. presence-gf
    entity     TEXT,                   -- e.g. presence-gf/occupied; null for availability
    name       TEXT,                   -- entity name, e.g. Occupied
    room       TEXT,                   -- from layout.json at the time
    opening    TEXT,
    value      TEXT,                   -- JSON: true/false, a number, a string
    unit       TEXT
  );
  CREATE INDEX IF NOT EXISTS alarm_events_session ON alarm_events(session_id, at);
  CREATE INDEX IF NOT EXISTS alarm_events_at ON alarm_events(at);
  -- sensors left out of the alarm; a device with no row is armed
  CREATE TABLE IF NOT EXISTS alarm_devices (
    device TEXT PRIMARY KEY,           -- e.g. rain_sensor
    armed  INTEGER NOT NULL            -- 0 = left out
  ) WITHOUT ROWID;
`);
// databases from before periods had days: their periods ran every day, and still do
if (!(db.prepare("PRAGMA table_info(alarm_periods)").all() as { name: string }[]).some((c) => c.name === "days")) {
  db.exec("ALTER TABLE alarm_periods ADD COLUMN days INTEGER NOT NULL DEFAULT 127");
}
// events from before the alarm flag: null, and TRIGGER falls back to the old rule for them
if (!(db.prepare("PRAGMA table_info(alarm_events)").all() as { name: string }[]).some((c) => c.name === "alarm")) {
  db.exec("ALTER TABLE alarm_events ADD COLUMN alarm INTEGER");
}
// 1 = an alarm that sounds the siren; 0 for everything else, and for alarms that only notify (low battery, tamper)
if (!(db.prepare("PRAGMA table_info(alarm_events)").all() as { name: string }[]).some((c) => c.name === "siren")) {
  db.exec("ALTER TABLE alarm_events ADD COLUMN siren INTEGER NOT NULL DEFAULT 0");
}

// when the siren was last cleared in an armed stretch: only alarms after it keep it sounding
if (!(db.prepare("PRAGMA table_info(alarm_sessions)").all() as { name: string }[]).some((c) => c.name === "siren_cleared_at")) {
  db.exec("ALTER TABLE alarm_sessions ADD COLUMN siren_cleared_at INTEGER");
}

// ---- types ----

/** days of the week, in the order of Date.getDay() */
export const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Day = (typeof DAYS)[number];

export interface Period {
  id: number;
  start: string;
  end: string;
  /** the days it starts on, Monday first */
  days: Day[];
}
export interface Away {
  id: number;
  from: string;
  to: string;
  note: string | null;
}
export interface AlarmSession {
  id: number;
  armedAt: number;
  disarmedAt: number | null;
  reason: Reason;
  /** when the siren was last cleared in this stretch, or null */
  sirenClearedAt: number | null;
}
export interface AlarmEvent {
  id: number;
  sessionId: number;
  at: number;
  kind: "entity" | "availability";
  device: string;
  entity: string | null;
  name: string | null;
  room: string | null;
  opening: string | null;
  value: unknown;
  unit: string | null;
}
type Reason = "away" | "schedule" | "manual";
/** what the schedule alone says right now */
type Scheduled = "away" | "schedule" | "off";

export interface AlarmStatus {
  armed: boolean;
  /** why it's armed; null when disarmed */
  reason: Reason | null;
  /** what the schedule says, ignoring any manual override */
  scheduled: Scheduled;
  /** a manual arm/disarm in force, or null when following the schedule */
  override: { armed: boolean; at: number } | null;
  session: AlarmSession | null;
  /** the siren is sounding: an alarm since it was armed (or since the siren was last cleared) */
  ringing: boolean;
}

type Row = Record<string, string | number | null>;

const toSession = (r: Row): AlarmSession => ({
  id: Number(r.id),
  armedAt: Number(r.armed_at),
  disarmedAt: r.disarmed_at === null ? null : Number(r.disarmed_at),
  reason: r.reason as Reason,
  sirenClearedAt: r.siren_cleared_at == null ? null : Number(r.siren_cleared_at),
});
const toEvent = (r: Row): AlarmEvent => ({
  id: Number(r.id),
  sessionId: Number(r.session_id),
  at: Number(r.at),
  kind: r.kind as AlarmEvent["kind"],
  device: String(r.device),
  entity: r.entity as string | null,
  name: r.name as string | null,
  room: r.room as string | null,
  opening: r.opening as string | null,
  value: r.value === null ? null : JSON.parse(String(r.value)),
  unit: r.unit as string | null,
});

// ---- schedule ----

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const isTime = (s: string) => HHMM.test(s);
export const isDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(s));

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const pad = (n: number) => String(n).padStart(2, "0");
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const qPeriods = db.prepare("SELECT id, start, end, days FROM alarm_periods ORDER BY start, id");
const qAways = db.prepare("SELECT id, from_date AS 'from', to_date AS 'to', note FROM alarm_away ORDER BY from_date, id");

const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];
const toMask = (days: readonly Day[]) => days.reduce((m, d) => m | (1 << DAYS.indexOf(d)), 0);
const fromMask = (mask: number) => MONDAY_FIRST.filter((i) => mask & (1 << i)).map((i) => DAYS[i]);

const periodRows = () => qPeriods.all() as { id: number; start: string; end: string; days: number }[];
export const periods = (): Period[] => periodRows().map((p) => ({ ...p, days: fromMask(Number(p.days)) }));
export const aways = () => qAways.all() as unknown as Away[];

function scheduledNow(now = new Date()): Scheduled {
  const today = localDate(now);
  if (aways().some((a) => a.from <= today && today <= a.to)) return "away";
  const m = now.getHours() * 60 + now.getMinutes();
  const thisDay = 1 << now.getDay();
  const dayBefore = 1 << (now.getDay() + 6) % 7;
  for (const p of periodRows()) {
    const s = minutes(p.start);
    const e = minutes(p.end);
    const on = (day: number) => (Number(p.days) & day) !== 0;
    // past midnight, the morning part belongs to the day before
    if (s < e ? on(thisDay) && s <= m && m < e : (on(thisDay) && m >= s) || (on(dayBefore) && m < e)) return "schedule";
  }
  return "off";
}

/** Replace all armed periods at once. A period without days runs every day. */
export function setPeriods(list: { start: string; end: string; days?: Day[] }[]) {
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM alarm_periods");
    const ins = db.prepare("INSERT INTO alarm_periods (start, end, days) VALUES (?, ?, ?)");
    for (const p of list) ins.run(p.start, p.end, p.days ? toMask(p.days) : 127);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  evaluate();
  return periods();
}

export function addAway(from: string, to: string, note: string | null): Away {
  const { lastInsertRowid } = db.prepare("INSERT INTO alarm_away (from_date, to_date, note) VALUES (?, ?, ?)").run(from, to, note);
  evaluate();
  return { id: Number(lastInsertRowid), from, to, note };
}

export function removeAway(id: number): boolean {
  const { changes } = db.prepare("DELETE FROM alarm_away WHERE id = ?").run(id);
  evaluate();
  return Number(changes) > 0;
}

// ---- state ----

const qOverride = db.prepare("SELECT armed, scheduled, at FROM alarm_override WHERE id = 1");
const qSetOverride = db.prepare("INSERT OR REPLACE INTO alarm_override (id, armed, scheduled, at) VALUES (1, ?, ?, ?)");
const qClearOverride = db.prepare("DELETE FROM alarm_override");
const qOpen = db.prepare("SELECT * FROM alarm_sessions WHERE disarmed_at IS NULL ORDER BY id DESC LIMIT 1");
const qArm = db.prepare("INSERT INTO alarm_sessions (armed_at, reason) VALUES (?, ?)");
const qDisarm = db.prepare("UPDATE alarm_sessions SET disarmed_at = ? WHERE disarmed_at IS NULL");
const qSessions = db.prepare("SELECT * FROM alarm_sessions ORDER BY id DESC LIMIT ?");
const qEvents = db.prepare("SELECT * FROM alarm_events WHERE session_id = ? ORDER BY at, id");
/** an alarm: something turned on while armed (someone detected, a door or window opened, a vibration) or a board went offline */
const TRIGGER =
  "(alarm = 1 OR (alarm IS NULL AND ((kind = 'entity' AND value = 'true') OR (kind = 'availability' AND value = 'false'))))";
const qAlarms = db.prepare(`SELECT * FROM alarm_events WHERE ${TRIGGER} AND (at < ? OR (at = ? AND id < ?)) ORDER BY at DESC, id DESC LIMIT ?`);
const qAlarmsSince = db.prepare(`SELECT COUNT(*) AS n FROM alarm_events WHERE ${TRIGGER} AND at >= ?`);
const qInsert = db.prepare(
  "INSERT INTO alarm_events (session_id, at, kind, device, entity, name, room, opening, value, unit, alarm, siren) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
);
const qRinging = db.prepare("SELECT 1 FROM alarm_events WHERE session_id = ? AND siren = 1 AND at > ? LIMIT 1");
const qClearSiren = db.prepare("UPDATE alarm_sessions SET siren_cleared_at = ? WHERE id = ?");

let current: AlarmSession | null = (() => {
  const r = qOpen.get() as Row | undefined;
  return r ? toSession(r) : null;
})();
let last: AlarmStatus | null = null;
const listeners = new Set<(s: AlarmStatus) => void>();

function override() {
  const r = qOverride.get() as Row | undefined;
  return r ? { armed: Number(r.armed) === 1, scheduled: r.scheduled as Scheduled, at: Number(r.at) } : null;
}

/** Work out what the alarm should be now, open or close the session to match, and tell listeners if anything changed. */
function evaluate(): AlarmStatus {
  const scheduled = scheduledNow();
  let o = override();
  if (o && o.scheduled !== scheduled) {
    qClearOverride.run(); // the schedule moved on since the manual change: follow it again
    o = null;
  }
  const armed = o ? o.armed : scheduled !== "off";
  const reason: Reason | null = !armed ? null : o ? "manual" : (scheduled as Reason);

  if (armed && !current) {
    const at = Date.now();
    const { lastInsertRowid } = qArm.run(at, reason);
    current = { id: Number(lastInsertRowid), armedAt: at, disarmedAt: null, reason: reason!, sirenClearedAt: null };
  } else if (!armed && current) {
    qDisarm.run(Date.now());
    current = null;
    silence();
  }

  const s: AlarmStatus = { armed, reason, scheduled, override: o && { armed: o.armed, at: o.at }, session: current, ringing: ringing() };
  const key = JSON.stringify(s);
  if (key !== JSON.stringify(last)) {
    last = s;
    for (const fn of listeners) fn(s);
  }
  return s;
}

export const status = () => evaluate();

export function onAlarm(fn: (s: AlarmStatus) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Arm or disarm by hand; holds until the schedule next changes. */
export function setArmed(armed: boolean): AlarmStatus {
  const scheduled = scheduledNow();
  if (armed === (scheduled !== "off")) qClearOverride.run(); // matches the schedule: nothing to override
  else qSetOverride.run(armed ? 1 : 0, scheduled, Date.now());
  return evaluate();
}

/** Stop the siren and stay armed. The next alarm sounds it again. */
export function clearSiren(): AlarmStatus {
  if (current) {
    current.sirenClearedAt = Date.now();
    qClearSiren.run(current.sirenClearedAt, current.id);
  }
  silence();
  return evaluate();
}

/** Drop a manual override and follow the schedule now. */
export function clearOverride(): AlarmStatus {
  qClearOverride.run();
  return evaluate();
}

export const sessions = (limit = 50) => (qSessions.all(limit) as Row[]).map(toSession);
export const events = (sessionId: number) => (qEvents.all(sessionId) as Row[]).map(toEvent);

/** Alarms across every armed stretch, newest first. Page with `before` = the last one's {at, id}. */
export function alarms(limit = 50, before?: { at: number; id: number }): AlarmEvent[] {
  const at = before?.at ?? Number.MAX_SAFE_INTEGER;
  return (qAlarms.all(at, at, before?.id ?? Number.MAX_SAFE_INTEGER, limit) as Row[]).map(toEvent);
}
export const alarmsSince = (t: number) => Number((qAlarmsSince.get(t) as Row).n);

// ---- logging ----

const PRESENCE = ["occupancy", "presence", "motion"];

/**
 * Whether a logged change is an alarm: something turning on. A presence board with an Intruder sensor
 * (the PIR and the mmWave agreeing, see sensors/presence-base.yaml) alarms on that alone; its own
 * Occupied and PIR are still logged but either one alone is too easily fooled (a fan, a curtain, heat).
 */
function isAlarm(e: Entity): boolean {
  if (e.value !== true) return false;
  const intruder = `${e.device}/intruder`;
  if (e.id !== intruder && PRESENCE.includes(e.deviceClass ?? "") && entity(intruder)) return false;
  return true;
}

/**
 * Whether an alarm sounds the siren as well as notifying. A low battery or a tamper switch (e.g. a sensor's
 * cover opened) only notifies: neither is a break-in, and the siren would ring until someone disarmed.
 * Nor do the other diagnostic warnings, like the bridge's restart_required.
 */
function soundsSiren(e: Entity): boolean {
  return !e.diagnostic && e.deviceClass !== "battery" && e.deviceClass !== "tamper";
}

// ---- which sensors the alarm watches ----

const qDevices = db.prepare("SELECT device, armed FROM alarm_devices");
const qSetDevice = db.prepare("INSERT INTO alarm_devices (device, armed) VALUES (?, ?) ON CONFLICT (device) DO UPDATE SET armed = excluded.armed");
const qResetDevice = db.prepare("DELETE FROM alarm_devices WHERE device = ?");
/** devices left out of the alarm, cached: record() checks on every reading */
let leftOut = new Set((qDevices.all() as { device: string; armed: number }[]).filter((r) => !r.armed).map((r) => r.device));

export function deviceArmed(id: string): boolean {
  return !leftOut.has(id);
}

/** Every known device and whether the alarm watches it. */
export function alarmDevices(): { device: string; armed: boolean }[] {
  const ids = new Set([...snapshot().devices.map((d) => d.id), ...leftOut]);
  return [...ids].sort().map((device) => ({ device, armed: deviceArmed(device) }));
}

/** Watch a device (the default) or leave it out of the alarm. */
export function setDeviceArmed(id: string, armed: boolean) {
  if (armed) qResetDevice.run(id);
  else qSetDevice.run(id, 0);
  leftOut = new Set((qDevices.all() as { device: string; armed: number }[]).filter((r) => !r.armed).map((r) => r.device));
  return alarmDevices();
}

/** availableAt of the last online/offline flip logged per device */
const availLogged = new Map<string, number>();

function record(u: Update) {
  if (!current) return;
  // a sensor left out of the alarm (e.g. a rain sensor) is not logged and never alarms
  const deviceId = u.type === "entity" ? u.entity.device : u.type === "device" ? u.device.id : null;
  if (deviceId && !deviceArmed(deviceId)) return;
  if (u.type === "entity") {
    const e = u.entity;
    if (e.at === null) return; // retained replay, not a live change
    // turning a light or fan on isn't an intrusion (and a switch reading "true" would count as an alarm)
    if (e.component === "switch" || e.component === "fan" || e.component === "select") return;
    // diagnostic numbers (battery %, voltage, link quality) change on almost every message: not worth logging.
    // Diagnostic on/off readings stay: battery_low, or the bridge's restart_required, turning on is an alarm.
    if (e.diagnostic && e.component !== "binary_sensor") return;
    const place = layout.devices[e.device];
    const alarm = isAlarm(e);
    const siren = alarm && soundsSiren(e);
    qInsert.run(current.id, e.at, "entity", e.device, e.id, e.name, place?.room ?? null, place?.opening ?? null, JSON.stringify(e.value), e.unit, alarm ? 1 : 0, siren ? 1 : 0);
    if (alarm) {
      if (siren) {
        keepSounding();
        evaluate(); // ringing may have just started
      }
      notifyAlarm({ kind: "entity", device: e.device, label: place?.label ?? e.device, deviceClass: e.deviceClass, name: e.name, opening: place?.opening ?? null, at: e.at });
    }
  } else if (u.type === "device") {
    const d = u.device;
    // device updates also fire for discovery and IP changes; only log live online/offline flips,
    // which are the ones that set a new availableAt
    if (d.available === null || d.availableAt === null || availLogged.get(d.id) === d.availableAt) return;
    availLogged.set(d.id, d.availableAt);
    qInsert.run(current.id, d.availableAt, "availability", d.id, null, null, d.room, d.opening, JSON.stringify(d.available), null, d.available ? 0 : 1, d.available ? 0 : 1);
    if (!d.available) {
      keepSounding();
      evaluate();
      notifyAlarm({ kind: "availability", device: d.id, label: d.label, deviceClass: null, name: null, opening: d.opening, at: d.availableAt });
    }
  }
}

/**
 * The siren rings from an alarm until it is cleared or the alarm disarmed: any siren alarm in this armed stretch
 * since the last clear. Read from the log, so a restart mid-alarm carries on.
 */
function ringing() {
  return !!current && !!qRinging.get(current.id, current.sirenClearedAt ?? 0);
}
function ring() {
  if (ringing()) keepSounding();
}

subscribe(record);
evaluate();
ring();
// periods start and end on the minute; check a few times a minute. The siren is checked as often, to restart it if it stops.
setInterval(() => {
  evaluate();
  ring();
}, 15_000).unref();
