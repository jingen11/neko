import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { rooms } from "./areas.ts";
import { command, modeOf, setMode, setSpeed, snapshot } from "./broker.ts";
import { automation, automationLogs, automations, checkCode, createAutomation, reference, updateAutomation } from "./automations.ts";
import { LOAD_KINDS } from "./config.ts";

/**
 * MCP server (Streamable HTTP, at /mcp) for ねこ, so the pet can work the lights and fans by voice through
 * the Hermes `neko` profile, and the air purifier too. It is part of neko-home because neko-home holds the live MQTT connection and
 * knows what each switch drives (layout.json `loads`).
 *
 *   list_appliances  every light and fan: name, kind, room, on or off, online or not
 *   set_appliance    turn lights or fans on or off, or set a fan's speed, picked by id, or by room, kind and name
 *   automation_reference / list_automations / get_automation / save_automation
 *                    read and write automation scripts (automations.ts, AUTOMATIONS.md); no deleting here, that's the dashboard's
 *
 * Only switches given an appliance on the Devices tab are here; a plug with nothing assigned isn't.
 * No key: the dashboard, and so /mcp, is only reachable on the tailnet.
 */

interface Appliance {
  id: string; // the switch entity id, e.g. 0x54ef44100196dcde/switch_center
  name: string;
  kind: (typeof LOAD_KINDS)[number];
  room: string | null; // room id
  roomName: string | null;
  floor: string | null;
  on: boolean | null; // null until the switch has reported
  online: boolean;
  /** a fan with speeds (an ESPHome fan entity): its speed and how many it has; null otherwise */
  speed: number | null;
  speeds: number | null;
  /** an air purifier's mode (Auto, Sleep ...) and the ones it has; null otherwise */
  mode: string | null;
  modes: string[] | null;
  /** what its board reads: PM2.5 in µg/m³ and the filter's % left */
  air: string[];
}

const ROOM = new Map(rooms.map((r) => [r.id, r]));
const FLOOR: Record<string, string> = { g: "ground floor", u: "upper floor", out: "outside" };
const KIND_NAME = { light: "Light", fan: "Fan", purifier: "Air purifier" } as const;

/** Every switch with an appliance, with the appliance's own room when it has one (a lobby light on the living room's switch). */
function appliances(): Appliance[] {
  const { connected, devices, entities } = snapshot();
  const byId = new Map(devices.map((d) => [d.id, d]));
  return entities
    .filter((e) => e.command)
    .flatMap((e) => {
      const d = byId.get(e.device);
      const load = d?.loads[e.id.split("/").at(-1)!];
      if (!d || !load) return [];
      const modes = load.kind === "purifier" ? modeOf(e) : null;
      const reads = load.kind === "purifier" ? entities.filter((x) => x.device === e.device && typeof x.value === "number") : [];
      const pm = reads.find((x) => x.deviceClass === "pm25"), filter = reads.find((x) => x.id.endsWith("/filter_life"));
      const room = ROOM.get(load.room ?? d.room ?? "") ?? null;
      return [{
        id: e.id,
        name: load.label ?? KIND_NAME[load.kind],
        kind: load.kind,
        room: room?.id ?? null,
        roomName: room?.name ?? null,
        floor: room ? FLOOR[room.floor] : null,
        on: typeof e.value === "boolean" ? e.value : null,
        online: connected && d.available !== false,
        speed: e.speed,
        speeds: e.speeds,
        mode: typeof modes?.value === "string" ? modes.value : null,
        modes: modes?.options ?? null,
        air: [...(pm ? [`PM2.5 ${pm.value} µg/m³`] : []), ...(filter ? [`filter ${Math.round(Number(filter.value))}% left`] : [])],
      }];
    })
    .sort((a, b) => (a.roomName ?? "").localeCompare(b.roomName ?? "") || a.name.localeCompare(b.name));
}

const where = (a: Appliance) => (a.roomName ? `${a.roomName}, ${a.floor}` : "no room");
const speedOf = (a: Appliance) => (a.speeds ? `, speed ${a.speed ?? "?"} of ${a.speeds}` : "");
const line = (a: Appliance) =>
  `- ${a.name} (${a.kind}) in ${where(a)}: ${!a.online ? "offline" : a.on === null ? "state unknown" : a.on ? `on${a.mode ? `, mode ${a.mode}` : ""}${speedOf(a)}` : "off"}${a.online && a.air.length ? `, ${a.air.join(", ")}` : ""}` +
  `${a.speeds ? ` (speeds 1-${a.speeds}${a.modes ? `; modes ${a.modes.join(", ")}` : ""})` : ""} [id ${a.id}]`;

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (t: string) => ({ ...text(t), isError: true });

const roomIds = rooms.map((r) => r.id) as [string, ...string[]];
const roomList = rooms.map((r) => `${r.id} = ${r.name} (${FLOOR[r.floor]})`).join("; ");

function build() {
  const server = new McpServer({ name: "neko-home", version: "0.1.0" });

  server.registerTool("list_appliances", {
    description:
      "The lights, fans and air purifiers in the house that can be switched, each with its room, whether it is on or off (and a fan's " +
      "speed, when it has speeds), and whether its switch is online. Use it to answer 'is the light on?' or to find " +
      "the right one before switching. An air purifier also gives its mode, the PM2.5 it reads (the room's air quality) " +
      "and how much of its filter is left. A fan's on/off and speed are what was last sent or heard from its remote.",
    annotations: { readOnlyHint: true },
  }, async () => {
    const list = appliances();
    return text(list.length ? list.map(line).join("\n") : "No lights or fans have been set up yet.");
  });

  server.registerTool("set_appliance", {
    description:
      "Turn lights, fans or air purifiers on or off, set the speed of a fan or air purifier, or put an air purifier in a mode " +
      "such as Auto or Sleep (a speed or mode also turns it on, and a speed puts an air purifier in Manual). Pick them by `id` (from " +
      "list_appliances), or by `room`, `kind` and/or `name`: " +
      "every appliance that matches all the ones given is switched, so room 'living' with kind 'light' switches every " +
      "light in the living area. Give at least one. Says what was switched and what couldn't be (an offline switch). " +
      `Rooms: ${roomList}.`,
    inputSchema: {
      on: z.boolean().optional().describe("true to turn on, false to turn off; can be left out when giving a speed"),
      speed: z.number().int().min(1).optional().describe("A fan's speed, 1 (slowest) up to its number of speeds; turns it on"),
      mode: z.string().optional().describe("An air purifier's mode, one of its modes from list_appliances, e.g. Auto or Sleep; turns it on. Not with a speed"),
      id: z.string().optional().describe("One appliance's id from list_appliances"),
      room: z.enum(roomIds).optional().describe("A room id"),
      kind: z.enum(LOAD_KINDS).optional().describe("light, fan or purifier"),
      name: z.string().optional().describe("Part of the appliance's name, e.g. 'lobby'"),
    },
    annotations: { destructiveHint: false, idempotentHint: true },
  }, async ({ on, speed, mode, id, room, kind, name }) => {
    if (!id && !room && !kind && !name) return fail("Say which: give an id, a room, a kind or a name.");
    if (on === undefined && speed === undefined && mode === undefined) return fail("Say what to do: give on (true or false), a speed or a mode.");
    if (speed !== undefined && mode !== undefined) return fail("Give a speed or a mode, not both.");
    const m = on === false ? undefined : mode?.trim().toLowerCase();
    // a speed turns the fan on, so "off at speed 3" is just off
    const bySpeed = speed !== undefined && on !== false;
    const all = appliances();
    const q = name?.trim().toLowerCase();
    const picked = all.filter((a) =>
      (!id || a.id === id) && (!room || a.room === room) && (!kind || a.kind === kind) && (!q || a.name.toLowerCase().includes(q)) &&
      // a speed only goes to fans with speeds: "the living room to 3" mustn't also switch its light
      (!bySpeed || !!a.speeds) && (!m || !!a.modes),
    );
    if (!picked.length)
      return fail(`Nothing matches. The lights and fans are:\n${all.map(line).join("\n") || "(none set up)"}`);
    const done: string[] = [];
    const failed: string[] = [];
    for (const a of picked) {
      const toMode = m ? (a.modes!.find((x) => x.toLowerCase() === m) ?? mode!) : null;
      const r = await (toMode ? setMode(a.id, toMode) : bySpeed ? setSpeed(a.id, speed!) : command(a.id, on!)).catch(() => "offline" as const);
      if (r === "ok") done.push(`${a.name} in ${where(a)}`);
      else
        failed.push(`${a.name} in ${where(a)} (${r === "offline" ? "its switch is offline" : r === "range" && m ? `its modes are ${a.modes!.join(", ")}` : r === "range" ? `its speeds are 1 to ${a.speeds}` : "not found"})`);
    }
    const out = [
      done.length ? (m ? `Put in ${mode} mode: ${done.join("; ")}.` : bySpeed ? `Set to speed ${speed}: ${done.join("; ")}.` : `Turned ${on ? "on" : "off"}: ${done.join("; ")}.`) : "",
      failed.length ? `Could not switch: ${failed.join("; ")}.` : "",
    ].filter(Boolean).join("\n");
    return done.length ? text(out) : fail(out);
  });

  server.registerTool("automation_reference", {
    description: "How to write an automation script: the whole script API (triggers, reading devices, actions) with examples. Read it before save_automation.",
    annotations: { readOnlyHint: true },
  }, async () => text(reference()));

  server.registerTool("list_automations", {
    description: "The automation scripts: id, name, whether each is running, stopped (turned off) or stopped by an error, and the error.",
    annotations: { readOnlyHint: true },
  }, async () => {
    const list = automations();
    return text(list.length ? list.map((a) => `- [${a.id}] ${a.name}: ${a.state}${a.error ? ` (${a.error})` : ""}`).join("\n") : "No automations yet.");
  });

  server.registerTool("get_automation", {
    description: "One automation script's code and its latest log lines (what it logged, switched, and any errors), newest first.",
    inputSchema: { id: z.number().int().describe("The automation's id from list_automations"), logLines: z.number().int().min(0).max(200).optional().describe("How many log lines, default 30") },
    annotations: { readOnlyHint: true },
  }, async ({ id, logLines }) => {
    const a = automation(id);
    if (!a) return fail(`No automation ${id}.`);
    const logs = automationLogs(id, logLines ?? 30).map((l) => `${new Date(l.at).toLocaleString("sv-SE")} ${l.level}: ${l.message}`);
    return text(`[${a.id}] ${a.name}: ${a.state}${a.error ? ` (${a.error})` : ""}\n\n\`\`\`js\n${a.code}\n\`\`\`\n\nLog:\n${logs.join("\n") || "(empty)"}`);
  });

  server.registerTool("save_automation", {
    description:
      "Create an automation script (leave out id) or change one (give its id): its name, its JavaScript code (the whole script, " +
      "see automation_reference), or whether it runs. Saving code or turning it on (re)starts it. Code that doesn't compile is refused " +
      "with the line. Check get_automation's log afterwards for errors. Say what it will do before saving a new one.",
    inputSchema: {
      id: z.number().int().optional().describe("An existing automation's id; leave out to create one"),
      name: z.string().min(1).max(80).optional().describe("What to call it; needed to create one"),
      code: z.string().max(100_000).optional().describe("The whole script; needed to create one"),
      enabled: z.boolean().optional().describe("false stops it and keeps it stopped, true runs it"),
    },
    annotations: { destructiveHint: false },
  }, async ({ id, name, code, enabled }) => {
    const bad = code !== undefined ? checkCode(code) : null;
    if (bad) return fail(`Not saved, the code doesn't compile: ${bad}`);
    if (id === undefined) {
      if (!name || code === undefined) return fail("To create one, give a name and the code.");
      const a = createAutomation({ name, code, enabled });
      return text(`Saved as automation ${a.id}, ${a.state}.`);
    }
    if (name === undefined && code === undefined && enabled === undefined) return fail("Nothing to change: give a name, code or enabled.");
    const a = updateAutomation(id, { name, code, enabled });
    return a ? text(`Saved automation ${a.id}, ${a.state}${a.error ? ` (${a.error})` : ""}.`) : fail(`No automation ${id}.`);
  });

  return server;
}

/** Stateless: a fresh server and transport per request, so a Hermes restart or a dropped connection leaves nothing behind. */
export function registerMcp(app: FastifyInstance) {
  app.post("/mcp", async (req, reply) => {
    const server = build();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.raw.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    reply.hijack();
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });
  // no server-sent stream or sessions in stateless mode
  const notAllowed = { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null };
  app.get("/mcp", async (_req, reply) => reply.code(405).header("allow", "POST").send(notAllowed));
  app.delete("/mcp", async (_req, reply) => reply.code(405).header("allow", "POST").send(notAllowed));
}
