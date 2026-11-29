import { status } from "./alarm.ts";
import { command, device, snapshot, subscribe } from "./broker.ts";
import { isCamera } from "./frigate.ts";

/**
 * While the alarm is armed, when a camera starts seeing someone, turn on the lights in these rooms. Which switches those are comes from
 * the lights assigned on the Devices tab (layout.json `loads` of kind "light"): a load's own room, else its
 * switch's. Only lights that are off are switched, and only on the change from nobody to somebody, so a light
 * turned off by hand stays off while the person is still in view. Nothing is turned off afterwards.
 * Disarmed, nothing happens: the camera is in the living room, so otherwise anyone walking in would do it.
 *
 * Rooms: PERSON_LIGHT_ROOMS (comma-separated room ids), default porch, living room, lobby and dining room.
 */
const ROOMS = new Set((process.env.PERSON_LIGHT_ROOMS ?? "porch,living,lobby,dining").split(",").map((r) => r.trim()).filter(Boolean));

/** the switch entity ids of every light in ROOMS */
function lights(): string[] {
  const ids: string[] = [];
  for (const d of snapshot().devices)
    for (const [object, load] of Object.entries(d.loads))
      if (load.kind === "light" && ROOMS.has(load.room ?? d.room ?? "")) {
        const e = snapshot().entities.find((x) => x.device === d.id && x.command && x.id.endsWith(`/${object}`));
        if (e) ids.push(e.id);
      }
  return ids;
}

export function startPersonLights(log: { info: (m: string) => void; warn: (m: string) => void }) {
  const seen = new Map<string, boolean>();
  subscribe((u) => {
    if (u.type !== "entity") return;
    const e = u.entity;
    if (e.component !== "binary_sensor" || e.deviceClass !== "occupancy" || !isCamera(e.device)) return;
    const on = e.value === true;
    const was = seen.get(e.id);
    seen.set(e.id, on);
    // a retained state from before we connected (at null) is not someone arriving now
    if (!on || was === true || e.at === null) return;
    if (!status().armed) return;
    const off = lights().filter((id) => snapshot().entities.find((x) => x.id === id)?.value !== true);
    log.info(`person on ${device(e.device)?.label ?? e.device}: lights on (${off.length ? off.join(", ") : "all already on"})`);
    for (const id of off)
      command(id, true)
        .then((r) => r !== "ok" && log.warn(`person lights: ${id} not switched (${r})`))
        .catch((err) => log.warn(`person lights: ${id}: ${err.message}`));
  });
}
