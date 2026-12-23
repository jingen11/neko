import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

/** Where each device is in the house. Keyed by the device name in its discovery message (ESPHome `name`, Z2M friendly name). */
export interface Placement {
  label: string;
  /** presence boards: a room id of the 3D house (ROOMS in public/app.js), e.g. "living" */
  room?: string;
  /** door and window sensors: an opening id (OPENINGS in public/app.js), e.g. "door-front", "win-kitchen-2" */
  opening?: string;
  /** what each relay of a switch or plug drives, keyed by the switch entity's object id (e.g. "switch_top" for an Aqara rocker) */
  loads?: Record<string, Load>;
}
export const LOAD_KINDS = ["light", "fan", "purifier"] as const;
export interface Load {
  kind: (typeof LOAD_KINDS)[number];
  /** what the dashboard calls it, e.g. "Ceiling fan"; the kind's name when missing */
  label?: string;
  /** the room it's in, when not the switch's own (a lobby light on the living room's switch); a room id like Placement.room */
  room?: string;
}
interface Layout {
  devices: Record<string, Placement>;
}

const layoutPath = process.env.HOME_LAYOUT ?? path.join(root, "layout.json");
/** Read once at startup; the devices API (PATCH /api/devices/:id) changes it in place and saves it. */
export const layout: Layout = JSON.parse(readFileSync(layoutPath, "utf8"));

/** Write layout.json back, one device per line like the hand-written file. Written to a temp file first so a crash can't leave half a file. */
export function saveLayout() {
  const lines = Object.entries(layout.devices).map(([id, p]) => `    ${JSON.stringify(id)}: ${JSON.stringify(p).replace(/^\{/, "{ ").replace(/\}$/, " }").replace(/":/g, '": ').replace(/,"/g, ', "')}`);
  writeFileSync(`${layoutPath}.tmp`, `{\n  "devices": {\n${lines.join(",\n")}\n  }\n}\n`);
  renameSync(`${layoutPath}.tmp`, layoutPath);
}

export const config = {
  host: process.env.HOME_HOST ?? "127.0.0.1",
  port: Number(process.env.HOME_PORT ?? 8090),
  mqttUrl: process.env.MQTT_URL ?? "mqtt://127.0.0.1:1883",
  mqttUsername: process.env.MQTT_USERNAME ?? "",
  mqttPassword: process.env.MQTT_PASSWORD ?? "",
  /** Home Assistant discovery prefix. ESPHome publishes here; Zigbee2MQTT does too with `homeassistant: true`. */
  discoveryPrefix: process.env.DISCOVERY_PREFIX ?? "homeassistant",
  publicDir: path.join(root, "public"),
  /** home.db (alarm sessions and what the sensors did while armed) */
  dataDir: process.env.HOME_DATA_DIR ?? path.join(root, "data"),
  /** ntfy topic URL that alarms are posted to, e.g. http://127.0.0.1:2586/home; no notifications while empty */
  ntfyUrl: process.env.NTFY_URL ?? "",
  /** opened when a notification is tapped */
  dashboardUrl: process.env.DASHBOARD_URL ?? "https://dash.home.je-dev.com",
  /** Frigate's own API without login (published on 127.0.0.1:5000 only), for snapshots on demand; none while empty */
  frigateUrl: process.env.FRIGATE_URL ?? "",
  /** Frigate's go2rtc API (published on 127.0.0.1:1984 only), for full-resolution frames; Frigate's detect-size frame while empty */
  go2rtcUrl: process.env.GO2RTC_URL ?? "",
  /** a llama.cpp server with a vision model (--mmproj), e.g. http://192.168.0.100:8080 on the UM890; no laundry check while empty */
  visionUrl: process.env.VISION_URL ?? "",
  /** the Frigate cameras that look at where the laundry hangs, checked when it starts to rain (laundry.ts) */
  laundryCameras: (process.env.LAUNDRY_CAMERAS ?? "back_door_cam,side_corridor,back_corridor").split(",").map((c) => c.trim()).filter(Boolean),
  /** Huawei SUN2000 inverter, read over Modbus TCP (solar.ts); no solar while the host is empty */
  solarHost: process.env.SOLAR_HOST ?? "",
  /** 6607 on the inverter's own Wi-Fi/LAN with newer firmware; 502 through an SDongle */
  solarPort: Number(process.env.SOLAR_PORT ?? 6607),
  /** Modbus unit (slave) id: 0 on the inverter's own port, 1 through an SDongle */
  solarUnit: Number(process.env.SOLAR_UNIT ?? 0),
  /** the Ender 3's Mainsail/Moonraker, through Caddy, e.g. https://printer.home.je-dev.com (printer.ts); no printer while empty */
  printerUrl: (process.env.PRINTER_URL ?? "").replace(/\/+$/, ""),
};
