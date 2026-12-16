import { config } from "./config.ts";
import { isCamera, snapshotFor } from "./frigate.ts";

/**
 * Push notifications through ntfy (NTFY_URL, e.g. http://127.0.0.1:2586/home; off while empty).
 * Only alarms are sent: the alarm module calls this for something turning on, or a board going
 * offline, while armed. The wording matches the dashboard's Alarm tab.
 * A camera's alarm (frigate.ts) carries its snapshot of the person as an image attachment.
 */

const OCC = ["occupancy", "presence", "motion"];
/** one notification per device and kind of alarm in this window, so a flickering presence sensor doesn't spam */
const COOLDOWN = 60_000;
const lastSent = new Map<string, number>();

export interface AlarmNotice {
  kind: "entity" | "availability";
  device: string;
  /** the device's label from layout.json, else its name */
  label: string;
  deviceClass: string | null;
  /** the entity's name, for alarms that aren't a door, window, vibration or someone */
  name: string | null;
  /** an opening id like "door-front" / "win-living-1", for contact and vibration sensors */
  opening: string | null;
  at: number;
}

function describe(n: AlarmNotice): { title: string; tags: string; priority: number } {
  const dc = n.deviceClass ?? "";
  if (n.kind === "availability") return { title: "Sensor went offline", tags: "electric_plug", priority: 4 };
  if (OCC.includes(dc)) return { title: "Someone detected", tags: "walking", priority: 5 };
  if (dc === "vibration") return { title: "Vibration", tags: "warning", priority: 5 };
  if (dc === "door" || dc === "garage_door" || n.opening?.startsWith("door-")) return { title: "Door opened", tags: "door", priority: 5 };
  if (dc === "window" || dc === "opening" || n.opening) return { title: "Window opened", tags: "window", priority: 5 };
  return { title: `${n.name ?? "Sensor"} on`, tags: "rotating_light", priority: 4 };
}

/**
 * A plain notification, from an automation script's notify(). Same ntfy topic as the alarms; no cooldown here
 * (automations.ts limits how many a script may send). Resolves false when NTFY_URL isn't set or ntfy refuses it.
 */
export async function notifyText(title: string, message: string, opts: { priority?: number; tags?: string } = {}): Promise<boolean> {
  if (!config.ntfyUrl) return false;
  const res = await fetch(config.ntfyUrl, {
    method: "POST",
    headers: {
      // RFC 2047 so a title can be any text
      Title: `=?UTF-8?B?${Buffer.from(title).toString("base64")}?=`,
      Priority: String(opts.priority ?? 3),
      ...(opts.tags ? { Tags: opts.tags } : {}),
      Click: config.dashboardUrl,
    },
    body: message || title,
    signal: AbortSignal.timeout(10_000),
  });
  return res.ok;
}

/** A notification with a JPEG attached (ntfy takes one attachment a message). Resolves false when NTFY_URL isn't set or ntfy refuses it. */
export async function notifyImage(title: string, message: string, jpeg: Buffer, filename: string, opts: { priority?: number; tags?: string } = {}): Promise<boolean> {
  if (!config.ntfyUrl) return false;
  const b64 = (t: string) => `=?UTF-8?B?${Buffer.from(t).toString("base64")}?=`;
  const res = await fetch(config.ntfyUrl, {
    method: "POST",
    headers: {
      Title: b64(title),
      Message: b64(message),
      Filename: filename,
      Priority: String(opts.priority ?? 3),
      ...(opts.tags ? { Tags: opts.tags } : {}),
      Click: config.dashboardUrl,
    },
    body: new Uint8Array(jpeg),
    signal: AbortSignal.timeout(10_000),
  });
  return res.ok;
}

export function notifyAlarm(n: AlarmNotice) {
  if (!config.ntfyUrl) return;
  const { title, tags, priority } = describe(n);
  const key = `${n.device}|${title}`;
  if (n.at - (lastSent.get(key) ?? 0) < COOLDOWN) return;
  lastSent.set(key, n.at);

  const time = new Date(n.at).toTimeString().slice(0, 5);
  const message = `${n.label} at ${time}`;
  const headers: Record<string, string> = { Title: `Alarm: ${title}`, Tags: tags, Priority: String(priority), Click: config.dashboardUrl };
  const image = n.kind === "entity" && isCamera(n.device) ? snapshotFor(n.device, n.at) : Promise.resolve(null);
  image
    .then((jpeg) =>
      fetch(config.ntfyUrl, {
        method: "POST",
        // with an image, the body is the image and the message goes in a header, RFC 2047-encoded so a label can be any text
        headers: jpeg ? { ...headers, Filename: `${n.device}.jpg`, Message: `=?UTF-8?B?${Buffer.from(message).toString("base64")}?=` } : headers,
        body: jpeg ? new Uint8Array(jpeg) : message,
        signal: AbortSignal.timeout(10_000),
      }),
    )
    .then((res) => {
      if (!res.ok) console.error(`ntfy: ${res.status} ${res.statusText}`);
    })
    .catch((err) => console.error(`ntfy: ${err.message}`));
}
