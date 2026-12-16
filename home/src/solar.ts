import { mkdirSync } from "node:fs";
import { Socket } from "node:net";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { onConnect, publish } from "./broker.ts";
import { config } from "./config.ts";

/**
 * The Huawei SUN2000 solar inverter, read over Modbus TCP (SOLAR_HOST, SOLAR_PORT, SOLAR_UNIT; off while SOLAR_HOST is empty).
 *
 * Every 30 s: PV input power, AC output power, today's and lifetime yield, the strings' voltage and current, grid voltage and
 * frequency, efficiency, internal temperature and the inverter's status. Only reads: nothing is ever written to the inverter.
 * There's no power meter on it, so grid import/export and the house's own use aren't known (they'd come from Huawei's
 * DTSU666-H meter, registers 37100+, through this same connection).
 *
 * The readings are:
 *   - kept in memory for GET /api/solar
 *   - recorded in home.db once a minute (solar_readings, and each string's in solar_string_readings) and as one total
 *     per day (solar_days)
 *   - published to MQTT like an ESPHome board, with Home Assistant discovery, so the device list shows it and boards
 *     (the pixel clock) and automations can use it:  solar/sensor/<object>/state, solar/status online|offline
 *
 * The inverter's Modbus port is slow and takes very few clients at once: one connection is kept open, requests go one at
 * a time, and it waits a second after connecting (it drops requests sent sooner). It keeps answering at night, in standby.
 * Each poll is one read of 32016..32115, so the strings and the totals are from the same moment.
 */

const POLL_MS = 30_000;
const MINUTE = 60_000;
const TIMEOUT_MS = 5_000;

// ---------- a minimal Modbus TCP client: read holding registers (function 3), one request at a time ----------

class Modbus {
  private sock: Socket | null = null;
  private buf = Buffer.alloc(0);
  private tid = 0;
  private waiting: { tid: number; resolve: (b: Buffer) => void; reject: (e: Error) => void; timer: NodeJS.Timeout } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  private host: string;
  private port: number;
  private unit: number;

  constructor(host: string, port: number, unit: number) {
    this.host = host;
    this.port = port;
    this.unit = unit;
  }

  get open() {
    return this.sock !== null;
  }

  private async connect() {
    const sock = new Socket();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error(`no answer from ${this.host}:${this.port}`));
      }, TIMEOUT_MS);
      sock.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      sock.connect(this.port, this.host, () => {
        clearTimeout(timer);
        resolve();
      });
    });
    sock.setNoDelay(true);
    sock.on("data", (d: Buffer) => this.onData(d));
    // only this socket's own end closes the client: an old socket closing late mustn't drop a newer one
    sock.on("error", () => this.sock === sock && this.close());
    sock.on("close", () => this.sock === sock && this.close());
    this.sock = sock;
    this.buf = Buffer.alloc(0);
    await new Promise((r) => setTimeout(r, 1000)); // the inverter ignores requests in its first second
  }

  close() {
    this.sock?.destroy();
    this.sock = null;
    if (this.waiting) {
      clearTimeout(this.waiting.timer);
      this.waiting.reject(new Error("connection closed"));
      this.waiting = null;
    }
  }

  private onData(d: Buffer) {
    this.buf = Buffer.concat([this.buf, d]);
    // MBAP header: transaction id, protocol, length (of what follows), unit; then function code and data
    while (this.buf.length >= 6) {
      const len = this.buf.readUInt16BE(4);
      if (this.buf.length < 6 + len) return;
      const frame = this.buf.subarray(0, 6 + len);
      this.buf = this.buf.subarray(6 + len);
      const w = this.waiting;
      if (!w || frame.readUInt16BE(0) !== w.tid) continue; // a late answer to a request that already timed out
      clearTimeout(w.timer);
      this.waiting = null;
      const fn = frame[7];
      if (fn & 0x80) w.reject(new Error(`modbus exception ${frame[8]}`));
      else w.resolve(Buffer.from(frame.subarray(9, 9 + frame[8])));
    }
  }

  /** `count` holding registers from `reg`, as raw bytes (2 per register, big-endian) */
  read(reg: number, count: number): Promise<Buffer> {
    const run = async () => {
      if (!this.sock) await this.connect();
      this.tid = (this.tid + 1) & 0xffff;
      const tid = this.tid;
      const req = Buffer.alloc(12);
      req.writeUInt16BE(tid, 0);
      req.writeUInt16BE(0, 2);
      req.writeUInt16BE(6, 4);
      req.writeUInt8(this.unit, 6);
      req.writeUInt8(3, 7);
      req.writeUInt16BE(reg, 8);
      req.writeUInt16BE(count, 10);
      return new Promise<Buffer>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.waiting = null;
          reject(new Error(`no answer reading register ${reg}`));
          this.close(); // start clean: a late answer would be out of step with the next request
        }, TIMEOUT_MS);
        this.waiting = { tid, resolve, reject, timer };
        this.sock!.write(req);
      });
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
}

// ---------- the inverter's registers (Huawei SUN2000 Modbus interface definitions) ----------

const text = (b: Buffer) => b.toString("latin1").replace(/\0.*$/s, "").trim() || null;
// 0xFFFF / 0x7FFFFFFF: "no value" (e.g. the meter registers when there's no meter)
const u16 = (b: Buffer, o: number) => (b.readUInt16BE(o * 2) === 0xffff ? null : b.readUInt16BE(o * 2));
const i16 = (b: Buffer, o: number) => (b.readInt16BE(o * 2) === 0x7fff ? null : b.readInt16BE(o * 2));
const u32 = (b: Buffer, o: number) => (b.readUInt32BE(o * 2) === 0xffffffff ? null : b.readUInt32BE(o * 2));
const i32 = (b: Buffer, o: number) => (b.readInt32BE(o * 2) === 0x7fffffff ? null : b.readInt32BE(o * 2));
const scale = (v: number | null, f: number) => (v === null ? null : Math.round((v / f) * 1000) / 1000);

/** register 32089, the inverter's state */
function statusText(code: number): string {
  if (code === 0xa000) return "Standby: no sun";
  if (code === 0x0200) return "Producing";
  if (code === 0x0201) return "Producing: power limited";
  if (code === 0x0202) return "Producing: self-derating";
  if (code === 0x0100) return "Starting";
  if (code >> 8 === 0x00) return "Standby";
  if (code === 0x0300) return "Shut down: fault";
  if (code === 0x0301) return "Shut down: by command";
  if (code >> 8 === 0x03) return "Shut down";
  if (code >> 8 === 0x04) return "Producing: grid scheduling";
  if (code >> 8 === 0x05 || code >> 8 === 0x06) return "Self-check";
  return `Status 0x${code.toString(16).padStart(4, "0")}`;
}
const producing = (code: number | null) => code !== null && (code >> 8 === 0x02 || code >> 8 === 0x04);

export interface SolarString {
  voltage: number | null; // V
  current: number | null; // A
}
export interface SolarState {
  configured: boolean;
  /** the inverter answered within the last two polls */
  available: boolean;
  /** when it last answered (ms since epoch) */
  at: number | null;
  model: string | null;
  serial: string | null;
  firmware: string | null;
  status: number | null;
  statusText: string | null;
  producing: boolean;
  /** W from the panels (DC) */
  inputPower: number | null;
  /** W the inverter puts out (AC) */
  power: number | null;
  /** kWh today; the inverter resets it each day */
  dailyYield: number | null;
  /** kWh since it was installed */
  totalYield: number | null;
  gridVoltage: number | null;
  frequency: number | null;
  /** % */
  efficiency: number | null;
  /** °C inside the inverter; 0 in standby */
  temperature: number | null;
  strings: SolarString[];
  /** why the last poll failed, while it's unavailable */
  error: string | null;
}

const state: SolarState = {
  configured: !!config.solarHost,
  available: false,
  at: null,
  model: null,
  serial: null,
  firmware: null,
  status: null,
  statusText: null,
  producing: false,
  inputPower: null,
  power: null,
  dailyYield: null,
  totalYield: null,
  gridVoltage: null,
  frequency: null,
  efficiency: null,
  temperature: null,
  strings: [],
  error: null,
};

export const solar = (): SolarState => state;

let modbus: Modbus | null = null;
let stringCount = 0;
let oneRead = true;
let log: { info: (m: string) => void; warn: (m: string) => void } = console;

async function poll() {
  const m = modbus!;
  if (!state.serial || !m.open) {
    // who it is: read once per connection (cheap, and picks up a firmware update)
    state.model = text(await m.read(30000, 15));
    state.serial = text(await m.read(30015, 10));
    state.firmware = text(await m.read(31025, 15));
    stringCount = Math.min(u16(await m.read(30071, 1), 0) ?? 2, 8);
    announce();
  }
  // One read, 32016..32115 (the 24 strings' voltage and current, then power, grid, yields), so every value is from the
  // same moment. An inverter that refuses the strings it doesn't have (modbus exception 2) gets two reads from then on.
  let pv: Buffer, b: Buffer, base: number;
  if (oneRead) {
    try {
      b = pv = await m.read(32016, 100);
      base = 32016;
    } catch (err) {
      if (!/modbus exception/.test((err as Error).message)) throw err;
      oneRead = false;
      log.warn(`solar: the inverter refused one read of 32016..32115 (${(err as Error).message}), reading in two from now on`);
      return poll();
    }
  } else {
    pv = stringCount ? await m.read(32016, stringCount * 2) : Buffer.alloc(0);
    b = await m.read(32064, 52); // 32064..32115
    base = 32064;
  }
  const o = (reg: number) => reg - base;
  state.strings = Array.from({ length: stringCount }, (_, i) => ({ voltage: scale(i16(pv, i * 2), 10), current: scale(i16(pv, i * 2 + 1), 100) }));
  state.inputPower = i32(b, o(32064));
  state.gridVoltage = scale(u16(b, o(32069)), 10);
  state.power = i32(b, o(32080));
  state.frequency = scale(u16(b, o(32085)), 100);
  state.efficiency = scale(u16(b, o(32086)), 100);
  state.temperature = scale(i16(b, o(32087)), 10);
  state.status = u16(b, o(32089));
  state.statusText = state.status === null ? null : statusText(state.status);
  state.producing = producing(state.status);
  state.totalYield = scale(u32(b, o(32106)), 100);
  state.dailyYield = scale(u32(b, o(32114)), 100);
  state.at = Date.now();
  state.available = true;
  state.error = null;
}

// ---------- MQTT: Home Assistant discovery + one state topic per reading, like an ESPHome board ----------

const NODE = "solar";
interface Sensor {
  name: string;
  value: (s: SolarState) => number | string | null;
  unit?: string;
  deviceClass?: string;
  stateClass?: string;
  diagnostic?: boolean;
}
function sensors(): Record<string, Sensor> {
  const out: Record<string, Sensor> = {
    power: { name: "Power", value: (s) => s.power, unit: "W", deviceClass: "power", stateClass: "measurement" },
    input_power: { name: "PV power", value: (s) => s.inputPower, unit: "W", deviceClass: "power", stateClass: "measurement" },
    daily_yield: { name: "Energy today", value: (s) => s.dailyYield, unit: "kWh", deviceClass: "energy", stateClass: "total_increasing" },
    total_yield: { name: "Energy total", value: (s) => s.totalYield, unit: "kWh", deviceClass: "energy", stateClass: "total_increasing" },
    status: { name: "Status", value: (s) => s.statusText },
    grid_voltage: { name: "Grid voltage", value: (s) => s.gridVoltage, unit: "V", deviceClass: "voltage", diagnostic: true },
    grid_frequency: { name: "Grid frequency", value: (s) => s.frequency, unit: "Hz", deviceClass: "frequency", diagnostic: true },
    efficiency: { name: "Efficiency", value: (s) => s.efficiency, unit: "%", diagnostic: true },
    // diagnostic, so the Climate tab doesn't take the inverter for a room sensor
    temperature: { name: "Internal temperature", value: (s) => s.temperature, unit: "°C", deviceClass: "temperature", diagnostic: true },
  };
  for (let i = 0; i < stringCount; i++) {
    out[`pv${i + 1}_voltage`] = { name: `PV${i + 1} voltage`, value: (s) => s.strings[i]?.voltage ?? null, unit: "V", deviceClass: "voltage", diagnostic: true };
    out[`pv${i + 1}_current`] = { name: `PV${i + 1} current`, value: (s) => s.strings[i]?.current ?? null, unit: "A", deviceClass: "current", diagnostic: true };
  }
  return out;
}

/** discovery configs (retained), sent on each inverter connection and broker reconnection */
function announce() {
  if (!state.serial) return;
  const device = { name: NODE, identifiers: [`huawei_${state.serial}`], manufacturer: "Huawei", model: state.model, sw_version: state.firmware };
  for (const [obj, s] of Object.entries(sensors())) {
    publish(
      `${config.discoveryPrefix}/sensor/${NODE}/${obj}/config`,
      JSON.stringify({
        name: s.name,
        unique_id: `${NODE}_${state.serial}_${obj}`,
        state_topic: `${NODE}/sensor/${obj}/state`,
        availability_topic: `${NODE}/status`,
        ...(s.unit ? { unit_of_measurement: s.unit } : {}),
        ...(s.deviceClass ? { device_class: s.deviceClass } : {}),
        ...(s.stateClass ? { state_class: s.stateClass } : {}),
        ...(s.diagnostic ? { entity_category: "diagnostic" } : {}),
        device,
      }),
    );
  }
  publishStates();
}

let lastAvailable: boolean | null = null;
function publishStates() {
  if (state.available !== lastAvailable && publish(`${NODE}/status`, state.available ? "online" : "offline")) lastAvailable = state.available;
  if (!state.available) return;
  for (const [obj, s] of Object.entries(sensors())) {
    const v = s.value(state);
    if (v !== null) publish(`${NODE}/sensor/${obj}/state`, String(v));
  }
}

// ---------- history: one row a minute, and one total per day ----------

mkdirSync(config.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, "home.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS solar_readings (
    at          INTEGER PRIMARY KEY,   -- ms since epoch, on the minute
    input_power REAL,                  -- W from the panels
    power       REAL,                  -- W out of the inverter
    daily_yield REAL,                  -- kWh today, as the inverter counts it
    total_yield REAL,                  -- kWh since it was installed
    temperature REAL                   -- °C inside the inverter, while it produces (it reads 0 in standby)
  );
  CREATE TABLE IF NOT EXISTS solar_string_readings (
    at      INTEGER NOT NULL,          -- ms since epoch, on the minute (as solar_readings)
    string  INTEGER NOT NULL,          -- 1 for PV1, 2 for PV2...
    voltage REAL,                      -- V
    current REAL,                      -- A
    PRIMARY KEY (at, string)
  );
  CREATE TABLE IF NOT EXISTS solar_days (
    day   TEXT PRIMARY KEY,            -- YYYY-MM-DD, the server's local date
    yield REAL NOT NULL                -- kWh made that day
  );
`);
// tables made before temperature was recorded get its column
if (!(db.prepare("PRAGMA table_info(solar_readings)").all() as { name: string }[]).some((c) => c.name === "temperature"))
  db.exec("ALTER TABLE solar_readings ADD COLUMN temperature REAL");
const qInsert = db.prepare("INSERT OR IGNORE INTO solar_readings (at, input_power, power, daily_yield, total_yield, temperature) VALUES (?, ?, ?, ?, ?, ?)");
const qDay = db.prepare("INSERT INTO solar_days (day, yield) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET yield = MAX(yield, excluded.yield)");
// node:sqlite binds JS numbers as REAL: the bucket is cast so `at / bucket` is integer division
const qRange = db.prepare(`
  SELECT (at / CAST(?1 AS INTEGER)) * CAST(?1 AS INTEGER) AS t, AVG(input_power) AS input_power, AVG(power) AS power, AVG(temperature) AS temperature
  FROM solar_readings WHERE at >= ?2 GROUP BY at / CAST(?1 AS INTEGER) ORDER BY t
`);
const qStringInsert = db.prepare("INSERT OR IGNORE INTO solar_string_readings (at, string, voltage, current) VALUES (?, ?, ?, ?)");
// a string's power is averaged as V×A minute by minute, not as average V × average A
const qStringRange = db.prepare(`
  SELECT (at / CAST(?1 AS INTEGER)) * CAST(?1 AS INTEGER) AS t, string, AVG(voltage) AS voltage, AVG(current) AS current, AVG(voltage * current) AS power
  FROM solar_string_readings WHERE at >= ?2 GROUP BY at / CAST(?1 AS INTEGER), string ORDER BY t
`);
const qDays = db.prepare("SELECT day, yield FROM solar_days WHERE day >= ? ORDER BY day");

const localDay = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function sample(at: number) {
  // only a reading from this minute: a gap in the history means "the inverter didn't answer"
  if (!state.available || state.at === null || at - state.at > 90_000) return;
  qInsert.run(at, state.inputPower, state.power, state.dailyYield, state.totalYield, state.producing ? state.temperature : null);
  state.strings.forEach((s, i) => qStringInsert.run(at, i + 1, s.voltage, s.current));
  // the day's total only while it's producing: after midnight the counter still shows yesterday's until the morning
  if (state.producing && state.dailyYield !== null) qDay.run(localDay(at), state.dailyYield);
}

export interface SolarReading {
  at: number;
  inputPower: number | null;
  power: number | null;
  /** % (AC out ÷ DC in), only while the panels give at least EFFICIENCY_MIN_W: below that it's noise */
  efficiency: number | null;
  /** °C inside the inverter, while it produces */
  temperature: number | null;
  /** per string, from PV1: W (V×A), V and A; empty for minutes recorded before strings were */
  strings: { power: number | null; voltage: number | null; current: number | null }[];
}

const EFFICIENCY_MIN_W = 100;

/** Power since `since`, averaged into buckets of `bucket` ms. Minutes with no reading are left out. */
export function solarReadings(since: number, bucket = MINUTE): SolarReading[] {
  const b = Math.max(MINUTE, Math.round(bucket / MINUTE) * MINUTE);
  const num = (v: unknown, dp: number) => (v === null || v === undefined ? null : Math.round(Number(v) * 10 ** dp) / 10 ** dp);
  const strings = new Map<number, SolarReading["strings"]>();
  for (const r of qStringRange.all(b, since) as Record<string, number | null>[]) {
    const list = strings.get(Number(r.t)) ?? [];
    list[Number(r.string) - 1] = { power: num(r.power, 0), voltage: num(r.voltage, 1), current: num(r.current, 2) };
    strings.set(Number(r.t), list);
  }
  return (qRange.all(b, since) as Record<string, number | null>[]).map((r) => {
    const inW = r.input_power === null ? null : Number(r.input_power);
    const outW = r.power === null ? null : Number(r.power);
    return {
      at: Number(r.t),
      inputPower: num(inW, 0),
      power: num(outW, 0),
      efficiency: inW !== null && outW !== null && inW >= EFFICIENCY_MIN_W ? num((outW / inW) * 100, 2) : null,
      temperature: num(r.temperature, 1),
      strings: Array.from(strings.get(Number(r.t)) ?? [], (s) => s ?? { power: null, voltage: null, current: null }),
    };
  });
}

/** kWh per day for the last `days` days (today included, so far); days with no record are left out */
export function solarDays(days: number): { day: string; yield: number }[] {
  return (qDays.all(localDay(Date.now() - (days - 1) * 86_400_000)) as { day: string; yield: number }[]).map((r) => ({ day: r.day, yield: Math.round(r.yield * 100) / 100 }));
}

// ---------- start ----------

export function startSolar(logger: { info: (m: string) => void; warn: (m: string) => void }) {
  if (!config.solarHost) return;
  log = logger;
  modbus = new Modbus(config.solarHost, config.solarPort, config.solarUnit);
  let failures = 0;
  const tick = async () => {
    try {
      await poll();
      if (failures) log.info(`solar: the inverter answers again`);
      failures = 0;
    } catch (err) {
      failures++;
      state.error = (err as Error).message;
      modbus!.close();
      // one missed poll is common (the port is slow); two in a row and it's unavailable
      if (failures === 2) {
        state.available = false;
        log.warn(`solar: ${state.error}`);
      }
    }
    publishStates();
    setTimeout(tick, POLL_MS);
  };
  void tick();
  onConnect(() => {
    lastAvailable = null;
    announce();
  });
  // hourly too, in case the broker lost its retained messages
  setInterval(announce, 3_600_000);

  const record = () => {
    const at = Math.floor(Date.now() / MINUTE) * MINUTE;
    try {
      sample(at);
    } catch (err) {
      log.warn(`solar: couldn't record readings: ${(err as Error).message}`);
    }
    setTimeout(record, at + MINUTE - Date.now() + 50);
  };
  setTimeout(record, MINUTE - (Date.now() % MINUTE) + 50);
  log.info(`solar: reading ${config.solarHost}:${config.solarPort} every ${POLL_MS / 1000} s, registers 32016..32115 in one read`);
}
