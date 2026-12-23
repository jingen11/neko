import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { choose, command, device, entity, place, setMode, setSpeed, snapshot, start, subscribe } from "./broker.ts";
import { isOpening, isRoom, openings, rooms } from "./areas.ts";
import { addAway, alarmDevices, alarms, alarmsSince, aways, clearOverride, clearSiren, DAYS, type Day, events, isDate, isTime, onAlarm, periods, removeAway, sessions, setArmed, setDeviceArmed, setPeriods, status } from "./alarm.ts";
import { config, layout, LOAD_KINDS, saveLayout, type Load } from "./config.ts";
import { registerMcp } from "./mcp.ts";
import { isCamera, setRecording, snapshotNow, startFrigate } from "./frigate.ts";
import { checkLaundry, lastLaundryCheck, startLaundry } from "./laundry.ts";
import { automation, automationLogs, automations, checkCode, createAutomation, deleteAutomation, onAutomation, reference, restartAutomation, startAutomations, updateAutomation } from "./automations.ts";
import { climateDevices, rainReadings, readings, startClimate } from "./climate.ts";
import { printer, printerPower, printerSnapshot, setPrinterPlug, startPrinter } from "./printer.ts";
import { solar, solarDays, solarReadings, startSolar } from "./solar.ts";

const app = Fastify({ logger: { level: "info" } });

await app.register(fastifyStatic, { root: config.publicDir });

app.get("/health", async () => ({ status: "ok", mqtt: snapshot().connected }));

/** Everything the page needs to draw itself. */
app.get("/api/state", async () => snapshot());

/** Live updates as server-sent events: one JSON `Update` per message. */
app.get("/api/events", (req, reply) => {
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const send = (data: unknown) => reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
  send({ type: "snapshot", ...snapshot(), alarm: status() });
  const off = subscribe(send);
  const offAlarm = onAlarm((alarm) => send({ type: "alarm", alarm }));
  const offAutomation = onAutomation(send);
  const ping = setInterval(() => reply.raw.write(": ping\n\n"), 25_000);
  req.raw.on("close", () => {
    off();
    offAlarm();
    offAutomation();
    clearInterval(ping);
  });
});

/** Where a device can go: room ids for presence boards and plugs, opening ids (doors, window panes) for contact/vibration sensors. */
app.get("/api/areas", async () => ({ rooms, openings }));

/** Every device found through discovery, with its label and place. */
app.get("/api/devices", async () => snapshot().devices);

/**
 * Change where a device is shown: any of
 *   label    what the dashboard calls it
 *   room     a room id from /api/areas, or null to take it out (clears opening)
 *   opening  a door or window id from /api/areas, or null (clears room)
 *   loads    what its switches drive, by the switch's object id: {"switch_top": {"kind":"light","label":"Ceiling light"}, "switch_center": null};
 *            each may name its own "room" when it isn't in the switch's
 *            (null forgets one; switches left out keep theirs)
 * e.g. PATCH /api/devices/lobby_plug {"label":"Lobby plug","room":"lobby"}
 * Saved to layout.json; the page updates straight away. The device's name (its id) belongs to Zigbee2MQTT or ESPHome:
 * rename it there; a Zigbee2MQTT rename carries its readings and its place in layout.json over to the new name.
 */
app.patch<{ Params: { id: string }; Body: { label?: string; room?: string | null; opening?: string | null; loads?: Record<string, Load | null> } }>(
  "/api/devices/:id",
  {
    schema: {
      body: {
        type: "object",
        minProperties: 1,
        additionalProperties: false,
        properties: {
          label: { type: "string", minLength: 1, maxLength: 60 },
          room: { type: ["string", "null"] },
          opening: { type: ["string", "null"] },
          loads: {
            type: "object",
            additionalProperties: {
              type: ["object", "null"],
              required: ["kind"],
              additionalProperties: false,
              properties: {
                kind: { type: "string", enum: [...LOAD_KINDS] },
                label: { type: "string", minLength: 1, maxLength: 60 },
                room: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
  async (req, reply) => {
    const id = req.params.id;
    const b = req.body;
    const d = device(id);
    if (!d) return reply.code(404).send({ error: `no device "${id}" (see GET /api/devices)` });
    // unknown fields (e.g. "name": renames happen in Zigbee2MQTT) are stripped by validation, which can leave nothing
    if (b.label === undefined && b.room === undefined && b.opening === undefined && b.loads === undefined)
      return reply.code(400).send({ error: "nothing to change: send label, room, opening or loads (rename the device in Zigbee2MQTT)" });
    if (b.room && b.opening) return reply.code(400).send({ error: "a device goes in a room or on an opening, not both" });
    if (b.room && !isRoom(b.room)) return reply.code(400).send({ error: `unknown room "${b.room}" (see GET /api/areas)` });
    if (b.opening && !isOpening(b.opening)) return reply.code(400).send({ error: `unknown opening "${b.opening}" (see GET /api/areas)` });
    const switches = new Set(snapshot().entities.filter((e) => e.device === id && e.command).map((e) => e.id.split("/").at(-1)));
    const badLoad = Object.keys(b.loads ?? {}).find((k) => !switches.has(k));
    if (badLoad !== undefined)
      return reply.code(400).send({ error: `"${id}" has no switch "${badLoad}"${switches.size ? ` (it has ${[...switches].join(", ")})` : ""}` });
    const badRoom = Object.values(b.loads ?? {}).find((l) => l?.room && !isRoom(l.room))?.room;
    if (badRoom) return reply.code(400).send({ error: `unknown room "${badRoom}" (see GET /api/areas)` });

    const p = { ...(layout.devices[id] ?? { label: device(id)?.label ?? id }) };
    if (b.label !== undefined) p.label = b.label;
    if (b.room !== undefined) {
      if (b.room) p.room = b.room;
      else delete p.room;
      if (b.room) delete p.opening;
    }
    if (b.opening !== undefined) {
      if (b.opening) p.opening = b.opening;
      else delete p.opening;
      if (b.opening) delete p.room;
    }
    if (b.loads) {
      const loads = { ...p.loads };
      for (const [k, v] of Object.entries(b.loads)) {
        if (v) loads[k] = { kind: v.kind, ...(v.label?.trim() ? { label: v.label.trim() } : {}), ...(v.room ? { room: v.room } : {}) };
        else delete loads[k];
      }
      if (Object.keys(loads).length) p.loads = loads;
      else delete p.loads;
    }
    layout.devices[id] = p;
    saveLayout();
    place(id);
    return device(id);
  },
);

/**
 * Turn a switch (a wall switch rocker, a plug) or a fan on or off: POST /api/switches/0x54ef44100196dcde/switch_top {"on": true}.
 * A fan with speeds also takes {"speed": 3} (1..its `speeds`), which turns it on at that speed.
 * A fan with a mode select on its board (an air purifier) also takes {"mode": "Auto"}, which turns it on in that mode.
 * The id is an entity id from /api/state with `command: true`. Answers once the command is sent; the new state
 * arrives on /api/events when the device reports it.
 */
app.post<{ Params: { node: string; object: string }; Body: { on?: boolean; speed?: number; mode?: string } }>(
  "/api/switches/:node/:object",
  {
    schema: {
      body: {
        type: "object",
        minProperties: 1,
        additionalProperties: false,
        properties: { on: { type: "boolean" }, speed: { type: "integer", minimum: 1 }, mode: { type: "string", minLength: 1, maxLength: 40 } },
      },
    },
  },
  async (req, reply) => {
    const id = `${req.params.node}/${req.params.object}`;
    // the siren follows the alarm (src/siren.ts): it starts on an alarm, and clearing it or disarming stops it
    if (req.params.object === "switch_siren_on") return reply.code(403).send({ error: "the siren follows the alarm: clear it with DELETE /api/alarm/siren (stays armed), or disarm with POST /api/alarm" });
    const { on, speed, mode } = req.body;
    // a board's settings have their own route
    if (entity(id)?.setting) return reply.code(404).send({ error: `"${id}" is a setting (POST /api/settings/${id})` });
    if (mode !== undefined) {
      if (on === false || speed !== undefined) return reply.code(400).send({ error: "send a mode on its own: it turns the appliance on" });
      const m = await setMode(id, mode);
      if (m === "unknown") return reply.code(404).send({ error: `"${id}" has no modes` });
      if (m === "range") return reply.code(400).send({ error: `"${id}" has no mode "${mode}"` });
      if (m === "offline") return reply.code(409).send({ error: "the appliance or the MQTT broker is offline" });
      return reply.code(202).send(entity(id));
    }
    // a speed turns the fan on, so "off at speed 3" is just off
    const r = speed !== undefined && on !== false ? await setSpeed(id, speed) : await command(id, on ?? true);
    if (r === "unknown")
      return reply.code(404).send({
        error: speed !== undefined ? `no fan with speeds "${id}" (see GET /api/state, entities with speeds)` : `no switch "${id}" (see GET /api/state, entities with command: true)`,
      });
    if (r === "range") return reply.code(400).send({ error: `"${id}" has speeds 1 to ${entity(id)?.speeds}` });
    if (r === "offline") return reply.code(409).send({ error: "the switch or the MQTT broker is offline" });
    return reply.code(202).send(entity(id));
  },
);

/** The alarm now, plus its schedule. */
app.get("/api/alarm", async () => ({ ...status(), periods: periods(), away: aways(), devices: alarmDevices() }));

/** Arm or disarm by hand: {"armed": true|false}. Holds until the schedule next changes. */
app.post<{ Body: { armed: boolean } }>(
  "/api/alarm",
  { schema: { body: { type: "object", required: ["armed"], properties: { armed: { type: "boolean" } } } } },
  async (req) => setArmed(req.body.armed),
);

/** Stop the siren and stay armed; the next alarm sounds it again. */
app.delete("/api/alarm/siren", async () => clearSiren());

/** Drop a manual arm/disarm and follow the schedule again. */
app.delete("/api/alarm/override", async () => clearOverride());

/**
 * Armed periods, replaced as a whole: [{"start":"23:00","end":"07:00","days":["mon","tue","wed","thu","fri"]}, ...].
 * An end before the start runs past midnight, and belongs to the day it starts on. Without days it runs every day.
 */
app.get("/api/alarm/periods", async () => periods());
app.put<{ Body: { start: string; end: string; days?: Day[] }[] }>(
  "/api/alarm/periods",
  {
    schema: {
      body: {
        type: "array",
        maxItems: 20,
        items: {
          type: "object",
          required: ["start", "end"],
          properties: {
            start: { type: "string" },
            end: { type: "string" },
            days: { type: "array", minItems: 1, maxItems: 7, uniqueItems: true, items: { type: "string", enum: [...DAYS] } },
          },
          additionalProperties: false,
        },
      },
    },
  },
  async (req, reply) => {
    const bad = req.body.find((p) => !isTime(p.start) || !isTime(p.end) || p.start === p.end);
    if (bad) return reply.code(400).send({ error: `bad period ${bad.start}-${bad.end}: times are HH:MM and start differs from end` });
    return setPeriods(req.body);
  },
);

/** Which sensors the alarm watches: [{"device":"rain_sensor","armed":false}, ...]. Every device is watched unless left out. */
app.get("/api/alarm/devices", async () => alarmDevices());
app.put<{ Params: { device: string }; Body: { armed: boolean } }>(
  "/api/alarm/devices/:device",
  { schema: { body: { type: "object", required: ["armed"], properties: { armed: { type: "boolean" } }, additionalProperties: false } } },
  async (req) => setDeviceArmed(req.params.device, req.body.armed),
);

/** Days away from home, armed all day: {"from":"2026-12-20","to":"2026-12-27","note":"KL trip"} (dates inclusive). */
app.get("/api/alarm/away", async () => aways());
app.post<{ Body: { from: string; to: string; note?: string } }>(
  "/api/alarm/away",
  {
    schema: {
      body: {
        type: "object",
        required: ["from", "to"],
        properties: { from: { type: "string" }, to: { type: "string" }, note: { type: "string", maxLength: 200 } },
        additionalProperties: false,
      },
    },
  },
  async (req, reply) => {
    const { from, to, note } = req.body;
    if (!isDate(from) || !isDate(to) || from > to) return reply.code(400).send({ error: "from and to are YYYY-MM-DD, from on or before to" });
    return reply.code(201).send(addAway(from, to, note ?? null));
  },
);
app.delete<{ Params: { id: number } }>(
  "/api/alarm/away/:id",
  { schema: { params: { type: "object", properties: { id: { type: "integer" } } } } },
  async (req, reply) => (removeAway(req.params.id) ? reply.code(204).send() : reply.code(404).send({ error: "no such away entry" })),
);

/** Alarms (something turned on, or a board went offline, while armed), newest first. Next page: ?beforeAt=&beforeId= of the last one. */
app.get<{ Querystring: { limit?: number; beforeAt?: number; beforeId?: number; since?: number } }>(
  "/api/alarm/alarms",
  {
    schema: {
      querystring: {
        type: "object",
        properties: { limit: { type: "integer", minimum: 1, maximum: 200 }, beforeAt: { type: "integer" }, beforeId: { type: "integer" }, since: { type: "integer" } },
      },
    },
  },
  async (req) => {
    const { limit, beforeAt, beforeId, since } = req.query;
    const items = alarms(limit ?? 50, beforeAt !== undefined ? { at: beforeAt, id: beforeId ?? Number.MAX_SAFE_INTEGER } : undefined);
    return { items, since: since !== undefined ? alarmsSince(since) : null };
  },
);

/** Past arming sessions, newest first. */
app.get<{ Querystring: { limit?: number } }>(
  "/api/alarm/sessions",
  { schema: { querystring: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 500 } } } } },
  async (req) => sessions(req.query.limit),
);

/** What the sensors did during one session. */
app.get<{ Params: { id: number } }>(
  "/api/alarm/sessions/:id/events",
  { schema: { params: { type: "object", properties: { id: { type: "integer" } } } } },
  async (req) => events(req.params.id),
);

/**
 * Change a setting of an ESPHome board (an entity with `setting: true`): POST /api/settings/air-purifier/child_lock {"on": true},
 * or {"option": "Quiet"} for a select. Answers once sent; the new value arrives on /api/events.
 */
app.post<{ Params: { node: string; object: string }; Body: { on?: boolean; option?: string } }>(
  "/api/settings/:node/:object",
  {
    schema: {
      body: {
        type: "object",
        minProperties: 1,
        maxProperties: 1,
        additionalProperties: false,
        properties: { on: { type: "boolean" }, option: { type: "string", minLength: 1, maxLength: 60 } },
      },
    },
  },
  async (req, reply) => {
    const id = `${req.params.node}/${req.params.object}`;
    const { on, option } = req.body;
    const e = entity(id);
    if (!e?.setting) return reply.code(404).send({ error: `no setting "${id}" (see GET /api/state, entities with setting: true)` });
    if (e.options ? option === undefined : on === undefined) return reply.code(400).send({ error: e.options ? "send an option" : "send on" });
    const r = e.options ? await choose(id, option!) : await command(id, on!);
    if (r === "unknown") return reply.code(404).send({ error: `"${id}" can't be set` });
    if (r === "range") return reply.code(400).send({ error: `"${id}" takes ${e.options?.join(", ")}` });
    if (r === "offline") return reply.code(409).send({ error: "the board or the MQTT broker is offline" });
    return reply.code(202).send(entity(id));
  },
);

/** Devices with temperature, humidity, CO2, light, PM2.5 or UPS history (see climate.ts). */
app.get("/api/climate", async () => climateDevices());

/** One device's temperature, humidity, CO2, light, PM2.5 and UPS readings over the last `hours` (default 24), averaged so there are at most ~720 points. */
app.get<{ Params: { device: string }; Querystring: { hours?: number } }>(
  "/api/climate/:device",
  { schema: { querystring: { type: "object", properties: { hours: { type: "integer", minimum: 1, maximum: 24 * 366 } } } } },
  async (req) => {
    const hours = req.query.hours ?? 24;
    const span = hours * 3_600_000;
    return { device: req.params.device, hours, items: readings(req.params.device, Date.now() - span, span / 720) };
  },
);

/** Raining or not over the last `hours` (default 24), from every rain sensor, in the same buckets as the climate charts. */
app.get<{ Querystring: { hours?: number } }>(
  "/api/rain",
  { schema: { querystring: { type: "object", properties: { hours: { type: "integer", minimum: 1, maximum: 24 * 366 } } } } },
  async (req) => {
    const hours = req.query.hours ?? 24;
    const span = hours * 3_600_000;
    const bucket = Math.max(60_000, Math.round(span / 720 / 60_000) * 60_000);
    return { hours, bucket, items: rainReadings(Date.now() - span, bucket) };
  },
);

/** The solar inverter now (see solar.ts): power, today's and lifetime yield, status, strings. {"configured": false} without SOLAR_HOST. */
app.get("/api/solar", async () => solar());

/** Solar power over the last `hours` (default 24), averaged so there are at most ~720 points, like the climate charts. */
app.get<{ Querystring: { hours?: number } }>(
  "/api/solar/history",
  { schema: { querystring: { type: "object", properties: { hours: { type: "integer", minimum: 1, maximum: 24 * 366 } } } } },
  async (req) => {
    const hours = req.query.hours ?? 24;
    const span = hours * 3_600_000;
    return { hours, items: solarReadings(Date.now() - span, span / 720) };
  },
);

/** kWh made each day over the last `days` (default 30), today so far included. */
app.get<{ Querystring: { days?: number } }>(
  "/api/solar/days",
  { schema: { querystring: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 3660 } } } } },
  async (req) => ({ days: req.query.days ?? 30, items: solarDays(req.query.days ?? 30) }),
);

/** The 3D printer now (see printer.ts): what it prints, progress, time left, temperatures. {"configured": false} without PRINTER_URL. */
app.get("/api/printer", async () => printer());
/** The printer's power over the last `hours` (default 24), from the smart plug it's on; `plugs` are the ones to choose from. */
app.get<{ Querystring: { hours?: number } }>(
  "/api/printer/power",
  { schema: { querystring: { type: "object", properties: { hours: { type: "integer", minimum: 1, maximum: 24 * 366 } } } } },
  async (req) => printerPower(req.query.hours ?? 24),
);
/** Choose that plug: {"plug": "0xa4c13811270dffff/power"} (an id from `plugs`), or null for none. */
app.put<{ Body: { plug: string | null } }>(
  "/api/printer/plug",
  { schema: { body: { type: "object", required: ["plug"], additionalProperties: false, properties: { plug: { type: ["string", "null"], minLength: 1, maxLength: 200 } } } } },
  async (req, reply) => {
    if (!setPrinterPlug(req.body.plug)) return reply.code(400).send({ error: `no smart plug "${req.body.plug}" (see plugs in GET /api/printer/power)` });
    return { plug: req.body.plug };
  },
);
/** what the printer's webcam sees right now */
app.get("/api/printer/snapshot", async (_req, reply) => {
  if (!config.printerUrl) return reply.code(404).send({ error: "no printer set up (PRINTER_URL)" });
  try {
    return reply.type("image/jpeg").header("cache-control", "no-store").send(await printerSnapshot());
  } catch (err) {
    return reply.code(502).send({ error: (err as Error).message });
  }
});

/**
 * Automations: scripts that work the house (see AUTOMATIONS.md for what a script can do).
 *   GET    /api/automations              every script, with whether it runs (state: running | stopped | error, and error)
 *   POST   /api/automations              {"name", "code", "enabled"?}: a new one, started straight away when enabled
 *   PATCH  /api/automations/:id          any of name, code, enabled; changing code or enabled restarts it
 *   POST   /api/automations/:id/restart  start it again, e.g. after it stopped with an error
 *   DELETE /api/automations/:id          with its log and store
 *   GET    /api/automations/:id/logs     what it logged and did, newest first (?limit=, ?before=<id> for older)
 *   GET    /api/automations/reference    AUTOMATIONS.md
 * Code that doesn't compile is refused with 400 and the line. Changes and log lines also come on /api/events.
 */
const automationBody = {
  type: "object",
  additionalProperties: false,
  properties: { name: { type: "string", minLength: 1, maxLength: 80 }, code: { type: "string", maxLength: 100_000 }, enabled: { type: "boolean" } },
} as const;
const idParams = { type: "object", properties: { id: { type: "integer" } } } as const;

app.get("/api/automations", async () => automations());
app.get("/api/automations/reference", async (_req, reply) => reply.type("text/markdown; charset=utf-8").send(reference()));
app.get<{ Params: { id: number } }>("/api/automations/:id", { schema: { params: idParams } }, async (req, reply) =>
  automation(req.params.id) ?? reply.code(404).send({ error: "no such automation" }),
);
app.post<{ Body: { name: string; code: string; enabled?: boolean } }>(
  "/api/automations",
  { schema: { body: { ...automationBody, required: ["name", "code"] } } },
  async (req, reply) => {
    const bad = checkCode(req.body.code);
    if (bad) return reply.code(400).send({ error: bad });
    return reply.code(201).send(createAutomation(req.body));
  },
);
app.patch<{ Params: { id: number }; Body: { name?: string; code?: string; enabled?: boolean } }>(
  "/api/automations/:id",
  { schema: { params: idParams, body: { ...automationBody, minProperties: 1 } } },
  async (req, reply) => {
    const bad = req.body.code !== undefined ? checkCode(req.body.code) : null;
    if (bad) return reply.code(400).send({ error: bad });
    return updateAutomation(req.params.id, req.body) ?? reply.code(404).send({ error: "no such automation" });
  },
);
app.post<{ Params: { id: number } }>("/api/automations/:id/restart", { schema: { params: idParams } }, async (req, reply) =>
  restartAutomation(req.params.id) ?? reply.code(404).send({ error: "no such automation" }),
);
app.delete<{ Params: { id: number } }>("/api/automations/:id", { schema: { params: idParams } }, async (req, reply) =>
  deleteAutomation(req.params.id) ? reply.code(204).send() : reply.code(404).send({ error: "no such automation" }),
);
app.get<{ Params: { id: number }; Querystring: { limit?: number; before?: number } }>(
  "/api/automations/:id/logs",
  { schema: { params: idParams, querystring: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 1000 }, before: { type: "integer" } } } } },
  async (req) => automationLogs(req.params.id, req.query.limit ?? 100, req.query.before),
);

/** what a Frigate camera sees right now (frigate.ts snapshotNow) */
app.get<{ Params: { cam: string } }>("/api/cameras/:cam/snapshot", async (req, reply) => {
  if (!isCamera(req.params.cam)) return reply.code(404).send({ error: "no such camera" });
  try {
    return reply.type("image/jpeg").header("cache-control", "no-store").send(await snapshotNow(req.params.cam));
  } catch (err) {
    return reply.code(502).send({ error: (err as Error).message });
  }
});
/** the laundry-in-the-rain check (laundry.ts): the last result, or run one now (notifications only when asked) */
app.get("/api/laundry", async () => lastLaundryCheck());
app.post<{ Body: { notify?: boolean } | undefined }>(
  "/api/laundry/check",
  { schema: { body: { type: ["object", "null"], properties: { notify: { type: "boolean" } }, additionalProperties: false } } },
  async (req) => checkLaundry("manual", req.body?.notify === true, app.log),
);

/** ねこ's tools for the lights, fans and air purifiers, for the Hermes neko profile (see mcp.ts). */
registerMcp(app);

start(app.log);
startFrigate(app.log);
startClimate(app.log);
startSolar(app.log);
startPrinter(app.log);
startAutomations(app.log);
startLaundry(app.log);
// Frigate records only while the alarm is armed
setRecording(status().armed);
onAlarm((s) => setRecording(s.armed));

await app.listen({ host: config.host, port: config.port });
