import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { device, isRainFlag, snapshot } from "./broker.ts";
import { config } from "./config.ts";

/**
 * Temperature, humidity, CO2, light, PM2.5, UPS and rain history, in home.db.
 *
 * Once a minute, on the minute, every device with a temperature, humidity, CO2, light or PM2.5 sensor (not a diagnostic one:
 * a switch's own chip temperature doesn't count) gets one row with its latest values. So does a UPS (the NUT bridge in
 * ~/homesvc/nut, device `ups`, told apart by its `input_voltage` sensor): its mains voltage, power drawn, battery % and
 * whether it was on battery. Smart plugs' power and voltage aren't recorded here (printer.ts records the 3D printer's plug). Zigbee sensors only
 * report when a value changes, so a row repeats the last reading until the next one arrives.
 * Nothing is written for a device that's offline, or while the MQTT broker is down: a gap in the history means "unknown".
 */

mkdirSync(config.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, "home.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS climate_readings (
    device      TEXT NOT NULL,         -- e.g. porch_sensor
    at          INTEGER NOT NULL,      -- ms since epoch, on the minute
    temperature REAL,                  -- °C; null if the device has none or hasn't reported
    humidity    REAL,                  -- % relative humidity; likewise
    co2         REAL,                  -- ppm; likewise (added later: see below)
    illuminance REAL,                  -- lx; likewise (added later)
    pm25        REAL,                  -- µg/m³; likewise (added later)
    voltage     REAL,                  -- V, a UPS's mains (input) voltage; likewise (added later)
    power       REAL,                  -- W, what a UPS's outputs draw; likewise (added later)
    battery     REAL,                  -- %, a UPS's charge; likewise (added later)
    on_battery  REAL,                  -- 1 while a UPS runs on battery (a power cut), 0 on mains; likewise (added later)
    PRIMARY KEY (device, at)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS rain_readings (
    device TEXT NOT NULL,              -- e.g. rain_sensor
    at     INTEGER NOT NULL,           -- ms since epoch, on the minute
    rain   INTEGER NOT NULL,           -- 1 raining, 0 dry
    PRIMARY KEY (device, at)
  ) WITHOUT ROWID;
`);

// tables made before CO2, light, PM2.5 and the UPS were recorded: add their columns, keeping the history
const climateCols = (db.prepare("PRAGMA table_info(climate_readings)").all() as { name: string }[]).map((c) => c.name);
for (const col of ["co2", "illuminance", "pm25", "voltage", "power", "battery", "on_battery"]) {
  if (!climateCols.includes(col)) db.exec(`ALTER TABLE climate_readings ADD COLUMN ${col} REAL`);
}

const MINUTE = 60_000;
const qInsert = db.prepare(
  "INSERT OR IGNORE INTO climate_readings (device, at, temperature, humidity, co2, illuminance, pm25, voltage, power, battery, on_battery) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
);
// node:sqlite binds JS numbers as REAL: the bucket is cast so `at / bucket` is integer division
const qRange = db.prepare(`
  SELECT (at / CAST(?1 AS INTEGER)) * CAST(?1 AS INTEGER) AS t,
         AVG(temperature) AS temperature, AVG(humidity) AS humidity, AVG(co2) AS co2, AVG(illuminance) AS illuminance, AVG(pm25) AS pm25,
         AVG(voltage) AS voltage, AVG(power) AS power, AVG(battery) AS battery, MAX(on_battery) AS on_battery
  FROM climate_readings WHERE device = ?2 AND at >= ?3
  GROUP BY at / CAST(?1 AS INTEGER) ORDER BY t
`);

const qRainInsert = db.prepare("INSERT OR IGNORE INTO rain_readings (device, at, rain) VALUES (?, ?, ?)");
// any rain sensor raining in a bucket marks the bucket; `rain` is the share of its minutes that were wet
const qRainRange = db.prepare(`
  SELECT (at / CAST(?1 AS INTEGER)) * CAST(?1 AS INTEGER) AS t, AVG(rain) AS rain
  FROM (SELECT at, MAX(rain) AS rain FROM rain_readings WHERE at >= ?2 GROUP BY at)
  GROUP BY at / CAST(?1 AS INTEGER) ORDER BY t
`);

type Kind = "temperature" | "humidity" | "co2" | "illuminance" | "pm25" | "voltage" | "power" | "battery" | "on_battery";
const KINDS: Kind[] = ["temperature", "humidity", "co2", "illuminance", "pm25", "voltage", "power", "battery", "on_battery"];
const empty = (): Latest => ({ temperature: null, humidity: null, co2: null, illuminance: null, pm25: null, voltage: null, power: null, battery: null, on_battery: null });
/** Home Assistant device class -> column */
const KIND_OF: Record<string, Kind> = {
  temperature: "temperature",
  humidity: "humidity",
  carbon_dioxide: "co2",
  illuminance: "illuminance",
  pm25: "pm25",
};

export type ClimateReading = { at: number } & Record<Kind, number | null>;
type Latest = Record<Kind, number | null>;

const objectId = (entityId: string) => entityId.slice(entityId.lastIndexOf("/") + 1);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** devices whose temperature/humidity/CO2/light/PM2.5 is worth recording, and UPSes, with their latest values */
function current() {
  const out = new Map<string, Latest>();
  const entities = snapshot().entities;
  for (const e of entities) {
    const kind = e.deviceClass ? KIND_OF[e.deviceClass] : undefined;
    if (e.diagnostic || !kind) continue;
    const row = out.get(e.device) ?? empty();
    if (typeof e.value === "number" && Number.isFinite(e.value)) row[kind] = e.value;
    out.set(e.device, row);
  }
  // a UPS from the NUT bridge: sensors input_voltage, power, battery and a status text ("Online", "On battery", ...)
  for (const ups of new Set(entities.filter((e) => objectId(e.id) === "input_voltage").map((e) => e.device))) {
    const of = (obj: string) => entities.find((e) => e.device === ups && objectId(e.id) === obj)?.value;
    const row = out.get(ups) ?? empty();
    const status = of("status");
    row.voltage = num(of("input_voltage"));
    row.power = num(of("power"));
    row.battery = num(of("battery"));
    row.on_battery = typeof status === "string" && status ? (/^online\b/i.test(status) ? 0 : 1) : null;
    out.set(ups, row);
  }
  return out;
}

/** rain sensors' raining-or-not flags */
function currentRain() {
  const out = new Map<string, boolean>();
  for (const e of snapshot().entities) {
    if (!isRainFlag(e)) continue;
    if (typeof e.value === "boolean") out.set(e.device, e.value);
  }
  return out;
}

function sample(at: number) {
  if (!snapshot().connected) return;
  for (const [id, r] of current()) {
    if (device(id)?.available === false) continue;
    if (KINDS.every((k) => r[k] === null)) continue;
    qInsert.run(id, at, r.temperature, r.humidity, r.co2, r.illuminance, r.pm25, r.voltage, r.power, r.battery, r.on_battery);
  }
  for (const [id, raining] of currentRain()) {
    if (device(id)?.available === false) continue;
    qRainInsert.run(id, at, raining ? 1 : 0);
  }
}

/** Readings of one device since `since`, averaged into buckets of `bucket` ms (one minute = the raw rows). */
export function readings(deviceId: string, since: number, bucket = MINUTE): ClimateReading[] {
  const b = Math.max(MINUTE, Math.round(bucket / MINUTE) * MINUTE);
  const round = (v: number | null) => (v === null ? null : Math.round(Number(v) * 100) / 100);
  return (qRange.all(b, deviceId, since) as Record<string, number | null>[]).map((r) => ({
    at: Number(r.t),
    temperature: round(r.temperature),
    humidity: round(r.humidity),
    co2: round(r.co2),
    illuminance: round(r.illuminance),
    pm25: round(r.pm25),
    voltage: round(r.voltage),
    power: round(r.power),
    battery: round(r.battery),
    on_battery: round(r.on_battery), // 1 if it was on battery at any point in the bucket
  }));
}

export interface RainReading {
  at: number;
  rain: number; // share of the bucket's recorded minutes that were raining, 0..1
}

/** Whether it rained, from every rain sensor, since `since`, in buckets of `bucket` ms. Minutes with no reading are left out. */
export function rainReadings(since: number, bucket = MINUTE): RainReading[] {
  const b = Math.max(MINUTE, Math.round(bucket / MINUTE) * MINUTE);
  return (qRainRange.all(b, since) as Record<string, number>[]).map((r) => ({
    at: Number(r.t),
    rain: Math.round(Number(r.rain) * 100) / 100,
  }));
}

/** Devices that have climate or UPS history, or a climate sensor or UPS right now. */
export function climateDevices(): string[] {
  const ids = new Set(current().keys());
  for (const r of db.prepare("SELECT DISTINCT device FROM climate_readings").all() as { device: string }[]) ids.add(r.device);
  return [...ids].sort();
}

/** Start sampling, on each minute boundary. */
export function startClimate(log: { warn: (m: string) => void }) {
  const tick = () => {
    const at = Math.floor(Date.now() / MINUTE) * MINUTE;
    try {
      sample(at);
    } catch (err) {
      log.warn(`climate: couldn't record readings: ${(err as Error).message}`);
    }
    setTimeout(tick, at + MINUTE - Date.now() + 50);
  };
  setTimeout(tick, MINUTE - (Date.now() % MINUTE) + 50);
}
