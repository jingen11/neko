import { randomUUID } from "node:crypto";
import mqtt from "mqtt";
import { config } from "./config.ts";

/**
 * Frigate's cameras as presence sensors. Frigate (~/frigate, Docker) detects people and publishes over MQTT,
 * but not as Home Assistant discovery, which is how this app finds devices. So this bridge does it:
 *
 *   frigate/<camera>/enabled/state   retained, one per camera: tells cameras apart from zones (frigate/<zone>/person)
 *   frigate/<camera>/person          how many people it sees now (not retained)
 *   frigate/<camera>/person/snapshot a JPEG of the best shot of the latest person (retained)
 *   frigate/available                online/offline: Frigate itself
 *
 * For each camera it publishes (retained) a binary_sensor discovery config, "Person" with device class occupancy,
 * and its state on home/frigate/<camera>/person, ON while anyone is in view. From there the camera is a device
 * like any other: on the Devices tab, in the alarm log, and while armed someone seen is an alarm
 * (notification plus siren). The notification carries the snapshot (see notify.ts).
 *
 * The device is named after the camera (e.g. living_room_main); its label and room are set on the Devices tab.
 *
 * Recording follows the alarm: Frigate only records while armed (setRecording, from index.ts), to save disk.
 * Detection stays on, so the Person sensor works when disarmed too. Frigate starts with recording on (its config)
 * after a restart, so the retained frigate/<camera>/recordings/state is watched, and "set" sent again when it differs.
 */

const STATE = (cam: string) => `home/frigate/${cam}/person`;
const cameras = new Set<string>();
const people = new Map<string, boolean>();
/** the latest person snapshot per camera, and when it arrived (0: retained, from before we connected) */
const snapshots = new Map<string, { jpeg: Buffer; at: number }>();
/** whether Frigate should be recording: the alarm is armed. null until the alarm has said */
let wantRecording: boolean | null = null;
/** what each camera last reported for recordings/state */
const recording = new Map<string, boolean>();
/** when "set" was last sent per camera: if Frigate won't switch, don't argue with it more than once a minute */
const recordingSent = new Map<string, number>();
let client: mqtt.MqttClient | null = null;

function syncRecording(cam: string) {
  if (!client || wantRecording === null || recording.get(cam) === wantRecording) return;
  if (Date.now() - (recordingSent.get(cam) ?? 0) < 60_000) return;
  recordingSent.set(cam, Date.now());
  client.publish(`frigate/${cam}/recordings/set`, wantRecording ? "ON" : "OFF");
}

/** Record only while the alarm is armed. */
export function setRecording(on: boolean) {
  if (wantRecording === on) return;
  wantRecording = on;
  recordingSent.clear();
  for (const cam of cameras) syncRecording(cam);
}

export function startFrigate(log: { info: (m: string) => void; warn: (m: string) => void }) {
  const c = (client = mqtt.connect(config.mqttUrl, {
    username: config.mqttUsername || undefined,
    password: config.mqttPassword || undefined,
    clientId: `home-frigate-${randomUUID().slice(0, 8)}`,
    reconnectPeriod: 5000,
  }));
  c.on("connect", () => c.subscribe(["frigate/+/enabled/state", "frigate/+/person", "frigate/+/person/snapshot", "frigate/+/recordings/state"]));
  c.on("error", (err) => log.warn(`frigate mqtt: ${err.message}`));
  c.on("message", (topic, payload, packet) => {
    const [, cam, kind, sub] = topic.split("/");
    if (kind === "recordings" && sub === "state") {
      const on = payload.toString() === "ON";
      if (recording.get(cam) !== on) log.info(`frigate ${cam} recording ${on ? "on" : "off"}`);
      recording.set(cam, on);
      if (cameras.has(cam)) syncRecording(cam);
    } else if (kind === "enabled" && sub === "state") {
      if (cameras.has(cam)) return;
      cameras.add(cam);
      log.info(`frigate camera ${cam}`);
      c.publish(
        `${config.discoveryPrefix}/binary_sensor/${cam}/person/config`,
        JSON.stringify({
          name: "Person",
          device_class: "occupancy",
          state_topic: STATE(cam),
          availability_topic: "frigate/available",
          device: { name: cam, identifiers: [`frigate_${cam}`], manufacturer: "Frigate", model: "Camera" },
        }),
        { retain: true },
      );
      syncRecording(cam);
    } else if (kind === "person" && sub === undefined) {
      if (!cameras.has(cam)) return; // a zone, not a camera
      const on = Number(payload.toString()) > 0;
      if (people.get(cam) === on) return;
      people.set(cam, on);
      c.publish(STATE(cam), on ? "ON" : "OFF", { retain: true });
    } else if (kind === "person" && sub === "snapshot") {
      snapshots.set(cam, { jpeg: Buffer.from(payload), at: packet.retain ? 0 : Date.now() });
    }
  });
}

export const isCamera = (device: string) => cameras.has(device);

/**
 * The person snapshot for an alarm at `at`: Frigate publishes it around the same moment as the count,
 * sometimes just after, so wait up to a few seconds for one from then. Null if none comes.
 */
export async function snapshotFor(cam: string, at: number, waitMs = 4000): Promise<Buffer | null> {
  const fresh = () => {
    const s = snapshots.get(cam);
    return s && s.at >= at - 3000 ? s.jpeg : null;
  };
  for (let waited = 0; waited < waitMs; waited += 250) {
    const s = fresh();
    if (s) return s;
    await new Promise((r) => setTimeout(r, 250));
  }
  return fresh();
}

/**
 * What a camera sees right now, as a JPEG. From go2rtc (GO2RTC_URL) at the camera's full resolution (1920x1080 for the
 * DVR's main streams, which Frigate restreams under the camera's own name), else from Frigate's API (FRIGATE_URL)
 * at the detect stream's size (704x576). Unlike the person snapshots above it needs no detection: any camera, any time.
 * Full resolution matters to the laundry check: at 704x576 the model missed a towel at night that it saw every time in HD.
 */
export async function snapshotNow(cam: string): Promise<Buffer> {
  let hdError: string | null = null;
  if (config.go2rtcUrl) {
    try {
      const res = await fetch(`${config.go2rtcUrl}/api/frame.jpeg?src=${encodeURIComponent(cam)}`, { signal: AbortSignal.timeout(10_000) });
      const jpeg = Buffer.from(await res.arrayBuffer());
      if (res.ok && jpeg.length > 1000) return jpeg;
      hdError = `go2rtc ${res.status}`;
    } catch (err) {
      hdError = `go2rtc: ${(err as Error).message}`;
    }
  }
  if (!config.frigateUrl) throw new Error(hdError ?? "neither GO2RTC_URL nor FRIGATE_URL is set");
  const res = await fetch(`${config.frigateUrl}/api/${encodeURIComponent(cam)}/latest.jpg?quality=90`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`frigate ${cam}: ${res.status} ${res.statusText}${hdError ? ` (and ${hdError})` : ""}`);
  return Buffer.from(await res.arrayBuffer());
}
