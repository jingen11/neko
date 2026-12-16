import { device, isRainFlag, subscribe } from "./broker.ts";
import { config } from "./config.ts";
import { snapshotNow } from "./frigate.ts";
import { notifyImage, notifyText } from "./notify.ts";

/**
 * Laundry left out in the rain. When a rain sensor goes from dry to wet, take a snapshot from each laundry camera
 * (LAUNDRY_CAMERAS; full resolution from go2rtc, see snapshotNow) and ask a vision model (VISION_URL, llama.cpp with --mmproj on the UM890) whether
 * clothes are hanging there. If so, a push notification per camera with clothes, its snapshot attached.
 * If the check itself fails (a camera, or the model), a plain notification says so, so you can look yourself.
 *
 * At most one check an hour from rain, so a sensor flipping wet/dry in a drizzle doesn't spam.
 * POST /api/laundry/check runs one now, with or without notifications, to test it.
 */

const COOLDOWN = 60 * 60_000;
const MODEL_TIMEOUT = 180_000; // three full-resolution frames take 35-50 s on the UM890

export interface CameraVerdict {
  camera: string;
  label: string;
  laundry: boolean;
  /** what the model saw, in a few words */
  what: string;
}
export interface LaundryCheck {
  at: number;
  reason: "rain" | "manual";
  ms: number;
  cameras: CameraVerdict[];
  /** why the check couldn't finish; the cameras that did answer are still listed */
  error: string | null;
}

let last: LaundryCheck | null = null;
let lastRainCheck = 0;
let running: Promise<LaundryCheck> | null = null;

const PROMPT = `You are checking a house's outdoor and semi-outdoor drying areas because it has just started to rain.
Each image is a security camera's current view, named before it. At night the images are greyscale infrared.
For each camera, say whether any laundry is hanging out to dry: clothes, towels, sheets or similar fabric on a drying rack,
clothes line, hanger or railing. Empty racks, empty hangers, pegs, pots, plants, furniture, bags and shoes are not laundry.
Answer every camera, in the order given: first "what", briefly what you see hanging (or "nothing"), then "laundry".`;

const SCHEMA = {
  type: "object",
  properties: {
    cameras: {
      type: "array",
      items: {
        type: "object",
        // what it sees before the verdict, so the yes/no follows from the description
        properties: { camera: { type: "string" }, what: { type: "string" }, laundry: { type: "boolean" } },
        required: ["camera", "what", "laundry"],
      },
    },
  },
  required: ["cameras"],
};

async function askModel(shots: { camera: string; label: string; jpeg: Buffer }[]): Promise<{ camera: string; laundry: boolean; what: string }[]> {
  const content: object[] = [{ type: "text", text: PROMPT }];
  for (const s of shots) {
    content.push({ type: "text", text: `Camera "${s.camera}" (${s.label}):` });
    content.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${s.jpeg.toString("base64")}` } });
  }
  const res = await fetch(`${config.visionUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content }],
      temperature: 0,
      max_tokens: 600,
      response_format: { type: "json_schema", json_schema: { schema: SCHEMA } },
      chat_template_kwargs: { enable_thinking: false },
    }),
    signal: AbortSignal.timeout(MODEL_TIMEOUT),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`vision model ${res.status}: ${body?.error?.message ?? res.statusText}`);
  const text: string = body?.choices?.[0]?.message?.content ?? "";
  const parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  if (!Array.isArray(parsed?.cameras)) throw new Error(`vision model: no cameras in ${text.slice(0, 200)}`);
  return parsed.cameras;
}

async function run(reason: LaundryCheck["reason"], notify: boolean, log: Log): Promise<LaundryCheck> {
  const t0 = Date.now();
  const check: LaundryCheck = { at: t0, reason, ms: 0, cameras: [], error: null };
  const shots: { camera: string; label: string; jpeg: Buffer }[] = [];
  const failed: string[] = [];
  for (const camera of config.laundryCameras) {
    const label = device(camera)?.label ?? camera;
    try {
      shots.push({ camera, label, jpeg: await snapshotNow(camera) });
    } catch (err) {
      failed.push(`${label}: ${(err as Error).message}`);
    }
  }
  try {
    if (!config.visionUrl) throw new Error("VISION_URL isn't set");
    if (!shots.length) throw new Error("no camera snapshots");
    const answers = await askModel(shots);
    for (const [i, s] of shots.entries()) {
      // match by name, else by position: the model was asked to keep the order
      const a = answers.find((x) => x.camera === s.camera) ?? answers[i];
      if (a) check.cameras.push({ camera: s.camera, label: s.label, laundry: a.laundry === true, what: String(a.what ?? "") });
    }
    if (failed.length) check.error = `no snapshot from ${failed.join("; ")}`;
  } catch (err) {
    check.error = [(err as Error).message, ...failed].join("; ");
  }
  check.ms = Date.now() - t0;
  last = check;

  const seen = check.cameras.filter((c) => c.laundry);
  log.info(`laundry check (${reason}, ${check.ms} ms): ${check.cameras.map((c) => `${c.camera}=${c.laundry ? c.what : "no"}`).join(", ") || "-"}${check.error ? `; error: ${check.error}` : ""}`);
  if (!notify) return check;
  const title = reason === "rain" ? "It's raining: laundry is out" : "Laundry is out";
  for (const c of seen) {
    const jpeg = shots.find((s) => s.camera === c.camera)!.jpeg;
    await notifyImage(title, `${c.label}: ${c.what}`, jpeg, `${c.camera}.jpg`, { priority: 4, tags: "umbrella,shirt" }).catch((err) => log.warn(`laundry ntfy: ${err.message}`));
  }
  if (check.error && !seen.length) {
    await notifyText("It's raining: check the laundry", `Couldn't check the cameras for laundry (${check.error}). Have a look yourself.`, { priority: 3, tags: "umbrella" }).catch((err) =>
      log.warn(`laundry ntfy: ${err.message}`),
    );
  }
  return check;
}

type Log = { info: (m: string) => void; warn: (m: string) => void };

/** Run a check now (one at a time: a second call while one runs gets the same result). */
export function checkLaundry(reason: LaundryCheck["reason"], notify: boolean, log: Log): Promise<LaundryCheck> {
  running ??= run(reason, notify, log).finally(() => (running = null));
  return running;
}

export const lastLaundryCheck = () => last;

export function startLaundry(log: Log) {
  if (!config.laundryCameras.length) return;
  /** each rain flag's last value: a check needs dry → wet, not a value replayed on (re)connect */
  const wet = new Map<string, boolean>();
  subscribe((u) => {
    if (u.type !== "entity" || !isRainFlag(u.entity) || typeof u.entity.value !== "boolean") return;
    const before = wet.get(u.entity.id);
    wet.set(u.entity.id, u.entity.value);
    if (!u.entity.value || before !== false || u.entity.at === null) return;
    if (Date.now() - lastRainCheck < COOLDOWN) return log.info("laundry: rain again within the hour, not checking");
    lastRainCheck = Date.now();
    checkLaundry("rain", true, log).catch((err) => log.warn(`laundry: ${err.message}`));
  });
}
