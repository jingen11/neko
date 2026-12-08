# Automation scripts: API reference

An automation is a short JavaScript script that runs on the home server. It sets up **triggers** (when something changes, at a time, every so often), and their callbacks **read devices** and **do things** (switch lights, set the purifier, notify you).

```js
// Porch light on at 19:00, off at 23:30, every day
at("19:00", () => turnOn("Porch light"));
at("23:30", () => turnOff("Porch light"));
```

Scripts are saved in `data/home.db` and managed through `/api/automations` (and ねこ's MCP tools). Each one runs in its own worker thread. Saving restarts it. A script that throws keeps running, and the error goes to its log with the line number. A script that hangs (an endless loop) is stopped.

Contents: [Naming devices](#naming-devices) · [Triggers](#triggers) · [Reading devices](#reading-devices) · [Actions](#actions) · [Alarm](#alarm) · [Time helpers](#time-helpers) · [Logging and store](#logging-and-store) · [Objects passed to callbacks](#objects-passed-to-callbacks) · [Rules and limits](#rules-and-limits) · [Examples](#examples)

---

## Naming devices

Anywhere the API takes a `name`, you can write any of these (case doesn't matter):

| Form | Example | Means |
|---|---|---|
| Appliance label (Devices tab → appliances) | `"Porch light"` | the switch that drives it |
| `"Device/Entity"`, by label or id | `"Living room board/CO2"`, `"presence-gf/Occupied"` | one entity of a device |
| Entity id (`/api/state`) | `"0x54ef44100196dcde/switch_top"` | exactly that entity |
| Device on its own | `"Lobby plug"` | its only switch, or its only sensor. A device with several is an error that lists them |

Actions also take a **list** of names, for example `turnOff(["Porch light", "Lobby light"])` or `turnOff(lights("living"))`.

In a trigger, `on()` can also take a **function that returns names**, asked again on every change, so devices that show up later still count: `on(cameras, true, ...)`, `on(() => lights("living"), ...)`. A list like `lights("living")` passed directly is read only once, when the script starts.

A name that means nothing is an error when an action or `state()` uses it. A trigger whose name never matches anything is reported in the log one minute after the script starts.

Room ids: `lobby`, `living`, `stairs`, `work`, `dining`, `kitchen`, `wc-g`, `master`, `wc-m`, `uliving`, `wc-u`, `bed2`, `bed1`, `corridor`, `porch`, `garden`, `yard`.

---

## Triggers

Every trigger function returns a **`cancel()`** function. Calling it removes the trigger.

Callbacks can be `async`, and any errors they throw (now or later) are logged with the line number. Triggers never fire for values replayed from the broker when the server (re)connects, only for real changes while the script is running.

### `on(names, callback)`
`names` is a [name](#naming-devices), a list of names, or a function returning either. The trigger fires for each entity they mean.

### `on(name, callback)`
Fires on **every change** of the entity's value (and of a fan's speed).

```js
on("Living room board/CO2", (value, previous, change) => log(`CO2 ${previous} → ${value} ${change.unit}`));
```

| Callback param | Type | |
|---|---|---|
| `value` | `boolean \| number \| string` | the new value |
| `previous` | `boolean \| number \| string \| null` | the value before (`null` if unknown) |
| `change` | [Change](#change) | the entity, its device and room, and when it changed |

### `on(name, match, callback)`
Fires only when the value **becomes** a match, meaning it didn't match before and does now. `match` is either:
- a **value**, compared with `===`: `true`, `false`, `"Auto"`, `3`
- a **test function** `(value) => boolean`: `v => v > 1000`

```js
on("Front door/Contact", false, () => notify("Front door opened"));   // contact false = open
on("air-purifier/PM2.5", (pm) => pm > 35, () => setMode("Air purifier", "Auto"));
```

Callback params: same as above (`value`, `previous`, `change`).

The test isn't called for `null` (unknown) values, so these never match.

### `on(name, match, { for: duration }, callback)`
Fires once the value has **matched for the whole duration**. If it stops matching, the countdown is cancelled. It fires once each time the value comes to match, not repeatedly while it keeps matching.

```js
// nobody in the living room for 10 minutes → lights off
on("Ground floor sensor/Occupied", false, { for: "10m" }, () => turnOff(lights("living")));
```

| Callback param | Type | |
|---|---|---|
| `value` | any | the value now, when the time is up |
| `previous` | any | the value before it started matching (`null` if it already matched when the script started) |
| `change` | [Change](#change) | `change.at` is when it started matching |

If a value already matches when the script starts, or when the server reconnects, the countdown starts then. So after a restart, an empty room still turns its lights off 10 minutes later.

### `at(time, [days], callback)`
Fires at a clock time (box's local time, 24-hour `"HH:MM"`), on the given days (default: every day).

```js
at("07:30", "weekdays", () => setMode("Air purifier", "Auto"));
at("23:00", ["fri", "sat"], () => turnOff(lights()));
```

| Param | |
|---|---|
| `days` | `"daily"`, `"weekdays"`, `"weekends"`, a day (`"mon"` or `"monday"`), a comma list (`"mon,wed,fri"`), or an array (`["sat","sun"]`) |

| Callback param | Type | |
|---|---|---|
| `now` | `Date` | when it fired |

A time missed while the server was down is **not** run late.

### `every(interval, callback)`
Fires every `interval` ([duration](#durations), at least `"1s"`), starting one interval after the script starts.

| Callback param | Type | |
|---|---|---|
| `now` | `Date` | when it fired |

### `onAlarm(callback)`
Fires when the alarm is armed or disarmed (by its schedule, by hand, or by a script).

| Callback param | Type | |
|---|---|---|
| `armed` | `boolean` | true when it was just armed |
| `status` | [AlarmInfo](#alarminfo) | the alarm now |

```js
onAlarm((armed) => armed && turnOff([...lights(), ...fans()]));
```

### `onOffline([device], callback)` / `onOnline([device], callback)`
Fires when a device goes offline / comes back online. `device` is a device label or id; leave it out for **any** device.

| Callback param | Type | |
|---|---|---|
| `device` | [DeviceInfo](#deviceinfo) | the device that changed |

```js
onOffline("Fan remote", (d) => notify(`${d.label} went offline`));
```

---

## Reading devices

These return immediately. Nothing to `await`.

| Function | Returns |
|---|---|
| `state(name)` | the entity's current value: `true`/`false` for switches and binary sensors, a number for readings, text for selects; `null` until it has reported |
| `entity(name)` | [EntityInfo](#entityinfo) |
| `online(name)` | `boolean`: its device is online and the broker is connected |
| `lights(...rooms)` | `string[]`: entity ids of the switches of every **light** in those rooms (no rooms = every light) |
| `fans(...rooms)` | same, for fans |
| `purifiers(...rooms)` | same, for air purifiers |
| `appliances(...rooms)` | same, for every assigned appliance |
| `cameras()` | `string[]`: each Frigate camera's Person sensor |
| `entities()` | [EntityInfo](#entityinfo)`[]`: every entity (use `.filter`) |
| `devices()` | [DeviceInfo](#deviceinfo)`[]`: every device |

`lights()`, `fans()` and the others use the appliances assigned on the Devices tab, each in its own room if it has one, otherwise its switch's room.

```js
const off = lights("living", "dining").filter((l) => state(l) !== true);
```

---

## Actions

Each action returns a `Promise<boolean>`: `true` once the command was sent, `false` if it couldn't be (device or broker offline, a speed it doesn't have…). You don't have to `await` it, and failures are written to the log either way. **Every action is logged.** The new state arrives later, when the device reports it, and that change can fire your `on()` triggers.

| Function | |
|---|---|
| `turnOn(names)` | switch on (a light, a plug, a fan at its last speed, a purifier) |
| `turnOff(names)` | switch off |
| `toggle(names)` | on if it's off, off if it's on |
| `setSpeed(names, speed)` | a fan's speed, `1` up to its `speeds`; turns it on |
| `setMode(names, mode)` | an air purifier's mode (the Levoit's: `"Manual"`, `"Sleep"`, `"Auto"`, `"Pet"`); turns it on first |
| `setSetting(name, value)` | a board setting from the Devices tab: `true`/`false`, or an option's text, e.g. `setSetting("air-purifier/Child lock", true)` |
| `notify(title, [message], [options])` | push notification through ntfy (needs `NTFY_URL`). `options`: `{ priority: 1–5 (default 3), tags: "warning" or ["warning","house"] }` |

`names` is one [name](#naming-devices) or a list. An empty list does nothing and resolves `true`.

The siren can't be switched by a script, because it follows the alarm. Board settings can't be switched with `turnOn`/`turnOff`; use `setSetting` for those.

---

## Alarm

`alarm` is read live:

| | |
|---|---|
| `alarm.armed` | `boolean` |
| `alarm.reason` | `"schedule"`, `"away"`, `"manual"`, or `null` when disarmed |
| `alarm.ringing` | `boolean`: the siren is sounding |
| `alarm.away` | `boolean`: today is an away day |
| `alarm.arm()` / `alarm.disarm()` | arm/disarm by hand, the same as the dashboard button (holds until the schedule next changes). Returns `Promise<true>` |

---

## Time helpers

| Function | |
|---|---|
| `await wait(duration)` | pause this callback (the rest of the script keeps running) |
| `between(start, end)` | `boolean`: the clock is between `"HH:MM"` times, start included, end not; `between("22:00", "06:00")` wraps past midnight |
| `isDay(days)` | `boolean`: today is one of `days` (same forms as `at()`) |
| `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval` | as usual; delays also take durations like `"5m"` (intervals at least 1 s) |

### Durations
A number of milliseconds, or text: `"500ms"`, `"30s"`, `"10m"`, `"2h"`, `"1d"`, `"1h30m"`.

---

## Logging and store

| | |
|---|---|
| `log(...values)` | writes a line to the script's log (objects are printed in full). `console.log/info/warn` do the same; `console.error` logs as an error |
| `store.get(key)` | a value this script saved, or `undefined` |
| `store.set(key, value)` | save any JSON value; kept across restarts and edits |
| `store.delete(key)` | |
| `store.keys()` | `string[]` |

Each script has its own store. The log keeps the newest 1000 lines per script: `GET /api/automations/:id/logs`.

---

## Objects passed to callbacks

### Change
The third argument of an `on()` callback: everything in [EntityInfo](#entityinfo), plus:

| Field | Type | |
|---|---|---|
| `previous` | any | the value before |
| `at` | `number` | when it changed (ms since epoch); for a held trigger, when it started matching |

### EntityInfo

| Field | Type | |
|---|---|---|
| `id` | `string` | entity id, `"presence-gf/occupied"` |
| `name` | `string` | entity name, `"Occupied"` |
| `label` | `string` | appliance label if it has one, else `"Device/Entity"` |
| `device` | `string` | device id |
| `deviceLabel` | `string` | device label from the Devices tab |
| `room` | `string \| null` | room id (an appliance's own room, else its device's) |
| `kind` | `"light" \| "fan" \| "purifier" \| null` | assigned appliance |
| `component` | `string` | `switch`, `fan`, `sensor`, `binary_sensor`, `select` |
| `deviceClass` | `string \| null` | `temperature`, `carbon_dioxide`, `occupancy`, `door`… |
| `unit` | `string \| null` | `"ppm"`, `"°C"`… |
| `value` | any | current value |
| `speed`, `speeds` | `number \| null` | a fan's speed and how many it has |
| `options` | `string[] \| null` | a select's choices |
| `online` | `boolean` | |
| `changedAt` | `number \| null` | when the value last changed; `null` if it's a value from before the server connected |

### DeviceInfo

| Field | Type | |
|---|---|---|
| `id` | `string` | `"presence-gf"`, a Zigbee friendly name |
| `label` | `string` | from the Devices tab |
| `room`, `opening` | `string \| null` | where it's placed |
| `model`, `ip` | `string \| null` | |
| `camera` | `boolean` | a Frigate camera |
| `online` | `boolean \| null` | `null` if unknown |

### AlarmInfo
`{ armed, reason, ringing, away }`, the same as [`alarm`](#alarm).

---

## Rules and limits

- **Top level runs once** when the script starts. Set up triggers there. It can `await`, but it must finish within 5 s of synchronous work.
- **Errors** are logged with the line, and the script keeps running. An error at the top level stops the script; fix it and save.
- **Endless loops**: a script that doesn't answer for 20 s is stopped.
- **Runaway actions**: more than 60 actions in a minute stops the script (usually a trigger and an action setting each other off, like `on("X", () => toggle("X"))`). More than 10 notifications in a minute: the extras aren't sent.
- **No modules**: there's no `require`, `import`, `fetch`, `process`, `eval` or file access. Just the API above and plain JavaScript (`Math`, `Date`, `JSON`…).
- Scripts run with the server's permissions, and anyone who can open the dashboard can edit them. The vm only limits what a script can reach by accident; it isn't a hard sandbox. The dashboard is only reachable on the tailnet.

---

## Examples

```js
// Living room light on when someone's there and it's dark: when they've been in view for 2 minutes,
// or when it has been dark for 5 minutes while they're there
const dark = () => (state("Automation sensor/Illuminance") ?? Infinity) < 50;  // unknown = not dark
const someone = () => state("Living room camera/Person") === true;
function lightUp(why) {
  if (state("Living room light") === true || !dark() || !someone()) return;
  log(`living room light on: ${why}`);
  turnOn("Living room light");
}
on("Living room camera/Person", true, { for: "2m" }, () => lightUp("someone's been here 2 min"));
on("Automation sensor/Illuminance", (lx) => lx < 50, { for: "5m" }, () => lightUp("it got dark"));
```

```js
// Bad air at night → purifier on, in Sleep mode so it stays quiet
on("air-purifier/PM2.5", (pm) => pm > 35, () => between("22:00", "07:00") && setMode("Air purifier", "Sleep"));
```

```js
// Dining fan on for 2 hours when it's hot in the evening, then off
on("Porch sensor/Temperature", (c) => c >= 31, async () => {
  if (!between("17:00", "22:00") || state("Dining room fan")) return;
  await setSpeed("Dining room fan", 2);
  await wait("2h");
  await turnOff("Dining room fan");
});
```

```js
// Count how often the front door opens, and say so each night
on("Front door/Contact", false, () => store.set("opens", (store.get("opens") ?? 0) + 1));
at("22:00", () => {
  notify("Front door", `opened ${store.get("opens") ?? 0} times today`);
  store.set("opens", 0);
});
```

```js
// Lights off when the alarm arms; tell me if a board drops while I'm away
onAlarm((armed) => armed && turnOff(lights()));
onOffline((d) => alarm.away && notify(`${d.label} offline`, "", { priority: 4 }));
```
