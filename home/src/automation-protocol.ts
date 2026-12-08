import type { AlarmStatus } from "./alarm.ts";
import type { Device, Entity } from "./broker.ts";

/**
 * Messages between automations.ts (the server) and automation-worker.ts (one worker thread per script).
 * The worker keeps a copy of the devices, entities and alarm, so a script can read them without waiting;
 * anything that changes the house (a switch, a notification, the alarm) is a call the server carries out.
 */

/** a device as a script sees it: the broker's, plus whether it is a Frigate camera */
export type ScriptDevice = Device & { camera: boolean };

export type ToWorker =
  | { t: "init"; id: number; name: string; code: string; connected: boolean; devices: ScriptDevice[]; entities: Entity[]; alarm: AlarmStatus; store: Record<string, unknown> }
  | { t: "entity"; entity: Entity }
  | { t: "device"; device: ScriptDevice }
  | { t: "device-removed"; id: string }
  | { t: "broker"; connected: boolean }
  | { t: "alarm"; alarm: AlarmStatus }
  | { t: "reply"; id: number; ok: boolean; result?: unknown; error?: string }
  | { t: "ping" };

export type Call =
  | { op: "switch"; entity: string; on: boolean }
  | { op: "toggle"; entity: string }
  | { op: "speed"; entity: string; speed: number }
  | { op: "mode"; entity: string; mode: string }
  | { op: "setting"; entity: string; value: boolean | string }
  | { op: "notify"; title: string; message: string; priority?: number; tags?: string }
  | { op: "alarm"; armed: boolean };

export type LogLevel = "info" | "action" | "error";

export type FromWorker =
  | { t: "call"; id: number; call: Call }
  | { t: "log"; level: LogLevel; message: string }
  | { t: "store"; key: string; value: string | null } // JSON, or null to delete
  | { t: "pong" }
  | { t: "fatal"; message: string };
