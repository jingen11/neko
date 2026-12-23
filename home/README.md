# Home dashboard

The house at a glance on https://dash.home.je-dev.com: a 3D twin of the house (Three.js, `public/app.js`) with each room lit where someone is, how far from the sensor, and which boards are online. A Fastify server on `:8090` reads the MQTT broker; Caddy serves it over HTTPS on the tailnet.

## What it reads

Nothing is hard-coded per sensor. The server subscribes to Home Assistant MQTT discovery (`homeassistant/#`), which ESPHome publishes for every sensor, and builds the device list from that. Zigbee2MQTT devices show up the same way once its `homeassistant` option is on. Shown: `sensor` and `binary_sensor` entities, `switch` entities (a wall switch's rockers, a plug's relay) that can be turned on and off, and `fan` entities (the fan remote board, `sensors/rf-remote.yaml`), which also have a speed. An ESPHome board's selects and `entity_category: config` switches are kept as settings (`setting: true`). A Zigbee switch's settings (such as an Aqara rocker's *lock relay*) and Zigbee2MQTT's *permit join* are left out.

- Online / offline comes from each entity's availability topic (`<board>/status`). An offline board's last reading is never counted as someone being there.
- `esphome/discover/<board>` gives each board's IP.
- Sensor values aren't stored, except in the alarm log (below). The server keeps the latest value of each entity in memory and streams changes to the page. After a restart it starts from the broker's retained messages (the last state each board published), shown without a "changed … ago" time since that isn't known.

## Placing devices

`layout.json` puts each device in a room of the 3D house, by its discovery name:

```json
{
  "devices": { "presence-gf": { "label": "Ground floor sensor", "room": "living" } }
}
```

Room ids (`ROOMS` in `public/app.js`):

| Floor | Rooms |
|---|---|
| Ground | `lobby`, `living`, `stairs`, `work`, `dining`, `kitchen`, `wc-g` |
| Upper | `master`, `wc-m`, `uliving`, `wc-u`, `bed2`, `bed1`, `corridor` |
| Outside | `porch`, `garden`, `yard`, `roof` (the solar panels: click one in the 3D house) |

Door and window sensors (Zigbee contact or vibration sensors, once Zigbee2MQTT runs with `homeassistant: true`) go on an **opening** instead of a room, by the Zigbee2MQTT friendly name:

```json
"front-door": { "label": "Front door", "opening": "door-front" }
```

| Floor | Doors | Window panels |
|---|---|---|
| Ground | `door-front`, `door-living-1..2` (sliding, one per panel), `door-kitchen` (side) | `win-living-1..3`, `win-dining-1..3`, `win-work-1..2`, `win-kitchen-1..3` |
| Upper | `door-upper-living-1..2` (sliding, one per panel), `door-bed1`, `door-bed2` (to the corridor) | `win-master-front-1..3`, `win-master-side-1..2`, `win-bed1-1..2`, `win-bed2-1..2` |

Panels count from the lower x (west) or lower z (front) end of the window. The front door's leaves and the bedroom 1 and 2 corridor doors swing open in the 3D house while their sensor reads open. Each opening has a small sensor mark on its head: grey with no sensor, green closed, orange open (the whole opening is tinted then too).

**Weather in the 3D house** (whole-house view): rain falls while the rain sensor reads raining, more of it the higher its `rain_intensity` (about 10 mV dry, 1300–3200 mV wet). Clouds come from the rain sensor's light cell in daylight (the solar inverter producing): its 20-minute average against today's maximum, 90% or more clear, 40% or less overcast; rain makes it at least mostly cloudy, and at night only rain brings clouds. Clouds grey the sky, dim the light and sit on the horizon; in a partly cloudy sky the sun dims now and then as one passes. **Day and night** come from the solar inverter's status: producing or starting is day, standby is night. While the inverter is offline, the light cell's 20-minute average decides (over 1500 lx is day), and without that either, the clock (07:00–19:00). Night fades in over about 10 s: the sky turns deep blue, the sun becomes a dim, cool moonlight, clouds go dark grey, and in the whole-house view stars come out where clouds don't cover them. The floors darken in every view, but stay readable. To preview without waiting for the weather, add `?wx_rain=0..1&wx_cloud=0..1&wx_night=0..1` to the dashboard's URL.

The 3D house only puts a bubble on what isn't in its normal state: an occupied room, an open door or window, a shaking window (vibration sensor), and any sensor that's offline. Closed, clear and unsensored places have none; the room you click keeps its name.

## Lights and fans

Each switch can be given the appliance it drives, a `light`, a `fan` or a `purifier`, with an optional name and its own `room` when it isn't in the switch's (a lobby light wired to the living room's switch). Set it on the **Devices** tab (**Edit label, place or appliances**), or in `layout.json` under `loads`, keyed by the switch's object id (the end of its entity id: `switch_top`, `switch_center`, `switch_bottom` on an Aqara Z1 triple rocker, `switch` on a plug):

```json
"g_floor_living_gang_1": { "label": "Living room switch", "room": "living",
  "loads": { "switch_top": { "kind": "light", "label": "Lobby light", "room": "lobby" }, "switch_center": { "kind": "fan" } } }
```

Assigned appliances are listed under **Lights and fans** on the overview and in their room's card, each with an on/off button. A button shows the new state only once the switch reports it. Switches and fans never count toward the alarm.

A `fan` entity is assigned the same way (its object id, e.g. `living_room_fan` on `rf-remote`, with its own room) and gets a button per speed under its row; a speed turns it on. Its state is what the board last sent or heard from the real remote, so the row says "as last sent". In the 3D house its ceiling fan spins faster at a higher speed.

```json
"rf-remote": { "label": "Fan remote", "room": "living",
  "loads": { "living_room_fan": { "kind": "fan", "label": "Living room fan" }, "dining_room_fan": { "kind": "fan", "label": "Dining room fan", "room": "dining" },
             "master_bedroom_fan": { "kind": "fan", "label": "Master bedroom fan", "room": "master" }, "upper_living_fan": { "kind": "fan", "label": "Upper living fan", "room": "uliving" } } }
```

In the 3D house, a room with a light gets a ceiling lamp that's lit while the light is on; a room with a fan gets a ceiling fan that spins while it runs (still, with an orange ring under the hub, under reduced motion). A room with a presence sensor and no light assigned keeps its lamp for presence; with a light assigned, presence shows only as the warm floor.

A room glows warm while any online presence sensor in it reads occupied; an offline board's last reading is never counted. A device that isn't placed (or names a room that doesn't exist) is listed under **Not placed** in the side panel. Restart after editing.

**Lights on when someone is seen.** While the alarm is armed, when a Frigate camera's Person sensor goes from clear to someone in view, every light assigned to the porch, living room, lobby and dining room that is off is turned on. It only acts on that change, so a light turned off by hand stays off while the person is still in view, and nothing is turned off afterwards. This is the *Person lights* automation (below): change its rooms there.

## Automations

Automations are short JavaScript scripts that run on the server: when something changes, at a time or every so often, read the devices and do things (switch lights and fans, set the purifier's mode, send a notification, arm the alarm).

```js
at("19:00", () => turnOn("Porch light"));
on("Ground floor sensor/Occupied", false, { for: "10m" }, () => turnOff(lights("living")));
```

**[AUTOMATIONS.md](AUTOMATIONS.md) is the script API**: every trigger and what its callback is given, naming devices, actions, limits and examples. It is also served at `/api/automations/reference`, and ねこ can read it and write scripts through its MCP tools (`list_automations`, `get_automation`, `save_automation`, `automation_reference`).

`src/automations.ts` keeps the scripts in `data/home.db` (`automations`, with each one's log in `automation_logs` and its `store` in `automation_store`) and runs each enabled one in its own worker thread (`src/automation-worker.ts`). Scripts start once the broker has connected. Saving a script restarts it. A script that throws keeps running and logs the error with its line. One is stopped, with the reason shown as its error, if it doesn't compile at the top level, stops answering for 20 s (an endless loop) or does more than 60 actions in a minute (a trigger and an action setting each other off). Every action a script takes is logged. Values replayed by the broker on (re)connect never trigger anything.

The first time the table is made it gets one script, *Person lights*, which replaces `src/personlights.ts` (its rooms come from `PERSON_LIGHT_ROOMS` if that is still set then; after that, edit the script).

```bash
curl localhost:8090/api/automations
curl -X POST  localhost:8090/api/automations   -H 'content-type: application/json' -d '{"name":"Porch light","code":"at(\"19:00\", () => turnOn(\"Porch light\"));"}'
curl -X PATCH localhost:8090/api/automations/2 -H 'content-type: application/json' -d '{"enabled":false}'
curl -X POST  localhost:8090/api/automations/2/restart
curl         'localhost:8090/api/automations/2/logs?limit=50'
curl -X DELETE localhost:8090/api/automations/2
```

Code that doesn't compile is refused (400, with the line). Script changes and log lines are also sent on `/api/events` (`automation`, `automation-removed`, `automation-log`).

A script runs with the server's permissions, and the dashboard has no login: anyone on the tailnet can edit scripts. The script only sees the API in AUTOMATIONS.md (no `require`, `process`, files, network or `eval`), but Node's vm isn't a hard sandbox.

## Air purifier

A fan entity given the kind `purifier` (the Levoit on `air-purifier`, see `sensors/`) gets a button per mode besides its speeds, and its row shows its mode and PM2.5. The modes are the options of the select with object id `mode` on the same board; a mode turns it on first. Its other settings (auto mode, display, child lock, light detect) are in its details on the Devices tab. In the 3D house it is a tower on the floor whose ring is lit while it runs. Mode and setting changes never count toward the alarm.

```bash
curl -X POST localhost:8090/api/switches/air-purifier/air_purifier -H 'content-type: application/json' -d '{"mode":"Auto"}'
curl -X POST localhost:8090/api/settings/air-purifier/child_lock -H 'content-type: application/json' -d '{"on":true}'
```

## Alarm

`data/home.db` (SQLite, `HOME_DATA_DIR` to move it) holds the alarm. It arms itself from a schedule, in the box's local time:

- **Armed periods**: windows such as `23:00`–`07:00` on chosen days of the week, for example weekdays 23:00–07:00 and weekends 01:00–09:00. A period with no days runs every day. An end before the start runs past midnight, and the period belongs to the day it starts on: a Friday 23:00–07:00 runs until 07:00 on Saturday.
- **Away days**: date ranges, inclusive. The alarm stays armed all day.

Arming or disarming by hand overrides the schedule until the schedule itself next changes. For example, disarming at 23:30 inside a 23:00–07:00 period holds until 07:00. `DELETE /api/alarm/override` goes back to the schedule straight away.

On the dashboard, the **Alarm** tab shows the state, arm/disarm, a **Clear siren** button while the siren sounds, and the alarms: someone detected, a door or window opening, or a board going offline while armed, newest first by day. The **Settings** tab holds the periods, drawn as a week, and the away days.

**Settings → Sensors** chooses which devices the alarm watches. Every device is watched until it's switched off there (kept in `alarm_devices`); a device that's off is ignored while armed: none of its readings or offline flips are logged, and it never alarms. Turn off sensors that say nothing about intruders, such as the rain sensor (rain starting would otherwise be an alarm). Sensors with on/off readings are listed first; switches, plugs and the rest can only alarm by going offline.

```bash
curl localhost:8090/api/alarm/devices
curl -X PUT localhost:8090/api/alarm/devices/rain_sensor -H 'content-type: application/json' -d '{"armed":false}'
```

Each armed stretch is a session (`alarm_sessions`). While one is open, every live sensor change and every board going online or offline is written to `alarm_events`, with the device's room or opening. Retained values replayed on reconnect aren't logged.

On a presence board with an `Intruder` sensor (PIR and mmWave agreeing, see `sensors/`), only `Intruder` turning on is an alarm; its `Occupied` and `PIR` are still logged, since either alone is easily fooled by a fan, a curtain or heat. Each event is flagged as an alarm or not when it is written (`alarm_events.alarm`); events from before the flag keep the old rule.

Each alarm is also sent as a push notification when `NTFY_URL` is set (e.g. `http://127.0.0.1:2586/home`, the ntfy server on the box at https://ntfy.home.je-dev.com; Caddy block in `deploy/caddy/ntfy.caddy`). Only while armed, and only alarms: someone detected, a door or window opening, a vibration, a diagnostic warning turning on, or a board going offline. One notification per device and kind a minute, so a presence sensor flickering doesn't spam; tapping it opens the dashboard.

An alarm also starts the siren, and it sounds until it is cleared or the alarm is disarmed. **Clear siren** (`DELETE /api/alarm/siren`) only stops the siren: the alarm stays armed, and the next alarm sounds it again. Disarming stops it too. A low battery, a tamper switch or another diagnostic warning only sends a notification. A siren is any Zigbee2MQTT device with a `siren_on` switch (the SONOFF SNZB-09P, `Alarm`), and it sounds whether or not `NTFY_URL` is set. The siren stops by itself after its `alarm_duration`, so while the alarm is ringing the app sends "on" again every 4 minutes, or within 15 s if the siren reports it has stopped. This carries on across an app restart. Keep `alarm_duration` at its maximum, 900 s, in Zigbee2MQTT: that keeps the 4-minute resend well inside it, and if the app dies mid-alarm the siren still stops within 15 minutes. Volume and tone are the siren's own settings (`alarm_volume_level`, `alarm_sound_type`).

Frigate's cameras (`~/frigate`, Docker) are presence sensors too. `src/frigate.ts` reads Frigate's MQTT topics: a camera's retained `frigate/<camera>/enabled/state` tells it apart from a zone, and `frigate/<camera>/person` gives how many people it sees. For each camera it publishes a `binary_sensor` discovery config ("Person", occupancy) and an ON/OFF state on `home/frigate/<camera>/person`, so the camera is an ordinary device: on the Devices tab, in the alarm log, and while armed a person seen is an alarm, with a notification and the siren. Its availability is Frigate's own (`frigate/available`). The notification has the camera's person snapshot (`frigate/<camera>/person/snapshot`) attached, which needs ntfy's `attachment-cache-dir` set. Recording follows the alarm: the app sends `frigate/<camera>/recordings/set` ON while armed and OFF while disarmed, so Frigate only keeps video (motion, alerts) from armed stretches. Detection stays on, so the Person sensor still works when disarmed. Frigate turns recording back on when it restarts (its config has `record.enabled: true`, which runtime switching needs), so the app watches the retained `recordings/state` and sends the set again when it differs. Video is viewed in Frigate's own web app (https://frigate.home.je-dev.com, through Caddy, Tailscale only).

```bash
curl -X PUT  localhost:8090/api/alarm/periods -H 'content-type: application/json' -d '[{"start":"23:00","end":"07:00","days":["mon","tue","wed","thu","fri"]},{"start":"01:00","end":"09:00","days":["sat","sun"]}]'
curl -X POST localhost:8090/api/alarm/away    -H 'content-type: application/json' -d '{"from":"2026-12-20","to":"2026-12-27","note":"trip"}'
curl -X POST localhost:8090/api/alarm         -H 'content-type: application/json' -d '{"armed":true}'
curl -X PATCH localhost:8090/api/devices/ground_floor_smart_plug -H 'content-type: application/json' -d '{"label":"Lobby plug","room":"lobby"}'
curl -X POST  localhost:8090/api/switches/0x54ef44100196dcde/switch_top -H 'content-type: application/json' -d '{"on":true}'
curl -X POST  localhost:8090/api/switches/rf-remote/living_room_fan -H 'content-type: application/json' -d '{"speed":3}'
```

## Temperature, humidity, CO2, light, PM2.5 and the UPS

Every minute, on the minute, `src/climate.ts` saves the latest temperature, humidity, CO2 and light of each device that has any of them to `climate_readings` in `data/home.db`: one row per device per minute (`device`, `at` in ms, `temperature` °C, `humidity` %, `co2` ppm, `illuminance` lx; null for what a device doesn't have). Sensors are found by their device class (`temperature`, `humidity`, `carbon_dioxide`, `illuminance`). Diagnostic sensors, such as a switch's own chip temperature, aren't recorded. Zigbee sensors only report when a value changes, so a row repeats the last reading until the next one arrives. Nothing is saved while a device is offline or the broker is down, so a gap means "unknown". Today that's the porch sensor (`porch_sensor`) and the living-room board (`living-room`, see `sensors/`); a new sensor is picked up without code changes. PM2.5 (device class `pm25`, the air purifier) is saved the same way in `pm25`, µg/m³. CO2, light and PM2.5 were added later: their columns are added to an existing table at startup, and their history starts then.

The **Climate** tab (thermometer on the rail) charts each one, temperature, humidity, CO2 and light separately (only what the device has), over 24 h, 7 days or 30 days (one switch for every chart), refreshed each minute while the tab is open. Hover a chart to read a value.

A rain sensor's raining-or-not flag (a `binary_sensor` with object id `rain`, e.g. Zigbee2MQTT's `rain_sensor`) is saved the same way, each minute, to `rain_readings` (`device`, `at`, `rain` 1/0). The climate charts shade the times it rained in light blue, with a **Rain** key above the chart when there's any, the card's headline adds **Raining** or **Dry**, and the hover tip says which. Over 7 or 30 days a bucket is shaded if it rained at any point in it.

The UPS (the CyberPower CP1600EPFCLCD on the Mac) is published by a NUT bridge outside this repo (`~/homesvc/nut`, device `ups`). It is recorded in the same table: a device with an `input_voltage` sensor is taken for a UPS, and each minute gets its mains voltage (`voltage`, V), what its outputs draw (`power`, W), its charge (`battery`, %) and `on_battery` (1 while its status isn't *Online…*, i.e. a power cut). Its card on the Climate tab charts mains voltage, power drawn and battery, shades power cuts in light orange with a **Power cut** key (a bucket counts if it was on battery at any point in it), and the hover tip says *on battery* or *on mains*. Smart plugs' power and voltage aren't recorded. The UPS's sensors aren't on/off readings, so it never sets off the alarm; it is also switched off under **Settings → Sensors**, since its bridge restarting would otherwise count as a board going offline.

```bash
curl localhost:8090/api/climate                          # devices with history
curl 'localhost:8090/api/climate/porch_sensor?hours=24'  # averaged to at most ~720 points
curl 'localhost:8090/api/rain?hours=24'                  # rain share per bucket, from every rain sensor
sqlite3 data/home.db "SELECT datetime(at/1000,'unixepoch','localtime'), temperature, humidity FROM climate_readings WHERE device='porch_sensor' ORDER BY at DESC LIMIT 10"
```

## Solar

`src/solar.ts` reads the Huawei SUN2000-5KTL-L1 inverter over Modbus TCP every 30 s: `SOLAR_HOST=192.168.0.78`, `SOLAR_PORT=6607` (the inverter's own port with newer firmware; 502 through an SDongle), `SOLAR_UNIT=0` in `.env`. Without `SOLAR_HOST` it stays off. It only reads; nothing is written to the inverter. One connection is kept open and requests go one at a time, with a second's wait after connecting: the inverter's port is slow and takes very few clients. It keeps answering at night, in standby (*Standby: no sun*).

What it reads: PV input power and AC output power (W), today's and lifetime yield (kWh), status, each string's voltage and current, grid voltage and frequency, efficiency and internal temperature. There's no power meter on the inverter, so grid import/export and the house's own use aren't known; Huawei's DTSU666-H meter would add them on the same connection (registers 37100+).

- **History:** each minute's reading goes to `solar_readings` (`at`, `input_power`, `power`, `daily_yield`, `total_yield`) in `data/home.db`, and each day's total to `solar_days` (`day` as the server's local date, `yield` kWh). The day's total is only updated while the inverter is producing, because after midnight its counter still shows yesterday's until the morning.
- **MQTT:** published like an ESPHome board, with Home Assistant discovery (device `solar`), so it shows up in the device list and boards and automations can use it: `solar/sensor/<object>/state` for `power`, `input_power`, `daily_yield`, `total_yield`, `status`, and the diagnostic `grid_voltage`, `grid_frequency`, `efficiency`, `temperature`, `pv<n>_voltage`, `pv<n>_current`; `solar/status` is `online`/`offline`. All retained. The MQTT user (`MQTT_USERNAME`) needs write access to `homeassistant/sensor/solar/#` and `solar/#`. The internal temperature is diagnostic, so the Climate tab doesn't take the inverter for a room sensor.
- **Solar tab** (solar panel on the rail): power now and status, today's and lifetime yield, each string (V, A and W), then over 24 h, 7 days or 30 days (the Climate tab's range switch): AC output with efficiency and the inverter's temperature on the same chart (each on its own scale, ranges in the legend), each string's power, and the last 30 days' yield as bars. Each poll is one Modbus read (32016..32115), so the strings and totals are from the same moment.

```bash
curl localhost:8090/api/solar                       # now
curl 'localhost:8090/api/solar/history?hours=24'    # power, averaged to at most ~720 points
curl 'localhost:8090/api/solar/days?days=30'        # kWh per day
```

## 3D printer

`src/printer.ts` reads the Ender 3 (Klipper on a Raspberry Pi) through Moonraker every 10 s: `PRINTER_URL=https://printer.home.je-dev.com` in `.env`; without it it stays off. It only reads: starting, pausing and cancelling stay in Mainsail, which the tab links to.

- **Why Caddy's address** and not the Pi's: macOS Local Network privacy blocks this app from LAN hosts (see [Laundry in the rain](#laundry-in-the-rain)), but the Caddy address is this Mac's own tailnet address, and Caddy can reach the Pi. So no relay is needed.
- **Printer tab**: state, progress, time left (the slicer's estimate minus the time printed so far), filament, nozzle, bed and fan, and a webcam picture refreshed every 10 s.
- **Power**: choose the smart plug the printer is on, on the Printer tab. From then on that plug's power is saved each minute to `printer_power` in `data/home.db` (W; the last reading stands until the plug reports a change) and charted over 24 h, 7 days or 30 days. It's everything on that plug, not only the printer. Nothing is saved while the plug is offline, so a gap means "unknown". The printer's status is saved with each reading: the chart is shaded by it, and a table gives the average watts and time in each. *Heating* is a heater more than 5 °C short of its target, which Klipper itself calls printing or standby. Below it, bars show kWh per hour (24 h) or per day (7 and 30 days), with the total and what the current print has used, all worked out from those minutes: a minute with no reading isn't counted. Each plug keeps its own history, so choosing another one and coming back loses nothing. Any device with a relay and a non-diagnostic power sensor is offered.
- **MQTT**: published with Home Assistant discovery as the device `ender3`, so automations can use it: `ender3/sensor/<object>/state` for `status` (*Idle*, *Printing*, *Paused*, *Finished*, *Cancelled*, *Error*, *Klipper not ready*), `progress` (%), `remaining` (min, 0 when unknown), `file`, and the diagnostic `nozzle_temperature` and `bed_temperature`; `ender3/status` is `online`/`offline`.
- **Alarm**: switch `ender3` off under **Settings → Sensors**, or turning the printer off while armed counts as a board going offline and sounds the siren.

```bash
curl localhost:8090/api/printer                         # now
curl localhost:8090/api/printer/snapshot -o printer.jpg  # the webcam
curl 'localhost:8090/api/printer/power?hours=24'         # plugs to choose from, the chosen one, its power
curl -X PUT localhost:8090/api/printer/plug -H 'content-type: application/json' -d '{"plug":"0xa4c13811270dffff/power"}'
```

## Laundry in the rain

`src/laundry.ts`: when a rain sensor (`rain_sensor`) goes from dry to wet, the app takes a snapshot from each camera in `LAUNDRY_CAMERAS` (default `back_door_cam,side_corridor,back_corridor`) and asks a vision model whether laundry is hanging there. For each camera where it is, a push notification goes out with that snapshot attached. If the check can't finish (a camera doesn't answer, or the model is down), a plain "check the laundry" notification goes out instead, so you can look yourself. Only dry → wet counts, never a value replayed on reconnect, and there's at most one check an hour from rain.

- **Snapshots on demand** come at full resolution (1920x1080) from go2rtc inside Frigate, `GO2RTC_URL=http://127.0.0.1:1984`. If that fails, they come from Frigate's own API, `FRIGATE_URL=http://127.0.0.1:5000`, at the detect stream's 704x576. Neither port has a login, so `~/frigate/docker-compose.yml` publishes both on `127.0.0.1` only. Full resolution matters: at 704x576 the model missed a towel on the back door rack at night, and in HD it saw it every time. `GET /api/cameras/:cam/snapshot` gives what any camera sees right now.
- **The model** is llama.cpp on the UM890 (`192.168.0.100:8080`), reached as `VISION_URL=http://127.0.0.1:8088` through a relay. macOS Local Network privacy blocks this app (a launchd daemon running as a normal user) from connecting to LAN hosts, while root daemons are exempt. So `deploy/solar-relay.pl` (see its header) also runs as the root daemon `home.neko-vision-relay` (`deploy/home.neko-vision-relay.plist`), forwarding 127.0.0.1:8088 to the UM890. Without it the check fails with `fetch failed`. The model is called over the OpenAI-style API (`/v1/chat/completions` with the frames as base64 `image_url` parts, thinking off, a JSON schema answer: what each camera shows, then yes or no). Three HD frames take 35–50 s. It needs the model's vision projector (`--mmproj`); `curl $VISION_URL/props` shows `"modalities": {"vision": true}` when it's loaded. Without it the check fails and you get the "check the laundry" notification.
- **Test it** without waiting for rain: `curl -X POST localhost:8090/api/laundry/check` runs one and returns what each camera showed, without notifying; `-H 'content-type: application/json' -d '{"notify": true}'` sends the notifications too. `GET /api/laundry` is the last result. Each check is logged (`laundry check ...`).

## ねこ's house tools (MCP)

`POST /mcp` is an MCP server (Streamable HTTP, stateless) so ねこ can work the lights and fans by voice, through the Hermes `neko` profile. It lives here, not in `server/`, because neko-home already holds the MQTT connection and knows what each switch drives.

| Tool | What it does |
|---|---|
| `list_appliances()` | every light and fan: name, kind, room and floor, on/off (and a fan's speed), online or offline |
| `set_appliance(on?, speed?, mode?, id?, room?, kind?, name?)` | switches every appliance matching all the filters given (at least one): `room: "living", kind: "light"` is every light in the living area; `name` matches part of the name. `speed` sets a fan's speed (and turns it on); only fans with speeds are picked then. `mode` puts an air purifier in a mode (and turns it on). Says what was switched and what wasn't (an offline switch, a speed it doesn't have) |

Only switches given an appliance on the **Devices** tab are listed; a plug with nothing assigned isn't. There's no key: the dashboard, and so `/mcp`, is only reachable on the tailnet.

In `~/.hermes/profiles/neko/config.yaml` on the Hermes box, next to `neko_world`:

```yaml
  neko_home:
    url: https://dash.home.je-dev.com/mcp
    enabled: true
```

then restart the Hermes gateway, and check it with `hermes mcp test neko_home`. Keep the name unique: the gateway shares MCP servers by name across profiles.

## Run

```bash
cp .env.example .env         # MQTT user and password
npm install
npm run dev                  # http://127.0.0.1:8090
```

As a service: `neko-home` (`deploy/systemd/neko-home.service`, installed by `sudo ./deploy/install-services.sh`).

## Caddy

`deploy/caddy/home.caddy` goes inside the existing `*.home.je-dev.com` block in `/etc/caddy/Caddyfile`, above the final `handle { abort }`; then `sudo systemctl reload caddy`. The wildcard DNS record and certificate already cover `dash.home.je-dev.com`.

Live updates are server-sent events on `/api/events`; `flush_interval -1` sends each one through as it happens.

## API

| Path | What |
|---|---|
| `GET /api/state` | floors, devices, entities with their current values |
| `GET /api/events` | server-sent events: a `snapshot` (with `alarm`), then each `device` / `device-removed` / `entity` / `broker` / `alarm` change |
| `GET /api/devices` | devices with their label, room or opening, and Zigbee IEEE address (`zigbee`, null for ESPHome) |
| `GET /api/areas` | the room and opening ids a device can be put in, read from the 3D model in `public/app.js` |
| `PATCH /api/devices/:id` | any of `label`, `room`, `opening` (`null` takes it out; a room clears the opening and back), `loads` (`{"switch_top": {"kind": "light", "label": "…"}, "switch_center": null}`: `null` forgets one, switches left out keep theirs). Saved to `layout.json`, live straight away. Rename a device in Zigbee2MQTT or ESPHome, not here |
| `POST /api/switches/:node/:object` | `{"on": bool}`: turn a switch (an entity with `command: true`) on or off. `202` once sent; the new state follows on `/api/events`. `409` while the switch or broker is offline |
| `POST /api/settings/:node/:object` | `{"on": bool}` or `{"option": "…"}`: change an ESPHome board's setting (an entity with `setting: true`) |
| `GET /api/alarm` | armed or not, why (`schedule` / `away` / `manual`), any override, the open session, `ringing` (the siren is sounding), periods and away days |
| `POST /api/alarm` | `{"armed": bool}`: manual arm or disarm |
| `DELETE /api/alarm/override` | follow the schedule again |
| `DELETE /api/alarm/siren` | stop the siren and stay armed; the next alarm sounds it again |
| `GET`/`PUT /api/alarm/periods` | armed periods, replaced as a whole: `start`, `end` and `days` (`"mon"` … `"sun"`; left out = every day) |
| `GET`/`POST /api/alarm/away`, `DELETE /api/alarm/away/:id` | away days |
| `GET /api/alarm/alarms?limit=&beforeAt=&beforeId=&since=` | alarms across every armed stretch, newest first (`since` also counts those after that time) |
| `GET /api/alarm/sessions?limit=` | past armed sessions, newest first |
| `GET /api/alarm/sessions/:id/events` | what the sensors did during one session |
| `GET /api/solar` | the inverter now: `power`, `inputPower` (W), `dailyYield`, `totalYield` (kWh), `status`, `statusText`, `producing`, `strings`, `available`; `{"configured": false}` without `SOLAR_HOST` |
| `GET /api/solar/history?hours=` | solar power over the last `hours` (default 24), at most ~720 points |
| `GET /api/solar/days?days=` | kWh per day over the last `days` (default 30), today so far included |
| `GET /api/printer` | the 3D printer now: `state`, `statusText`, `file`, `progress` (%), `elapsed`, `remaining` (s), `nozzle`, `bed`, `fan`, `available`; `{"configured": false}` without `PRINTER_URL` |
| `GET /api/printer/power?hours=` | the plug the printer is on (`plug`), the `plugs` to choose from, its power over the last `hours` (default 24), at most ~720 points (each with its `status`), `byStatus`: average W and minutes in each, and `energy`: kWh per hour or day, `total`, and the current `print` |
| `PUT /api/printer/plug` | `{"plug": "<id from plugs>"}`, or `null` for none |
| `GET /api/printer/snapshot` | JPEG of what the printer's webcam sees now; `502` if it doesn't answer |
| `GET /api/cameras/:cam/snapshot` | JPEG of what a Frigate camera sees now (`FRIGATE_URL`); `404` for a name that isn't a camera, `502` if Frigate doesn't answer |
| `GET /api/laundry` | the last laundry check: `at`, `reason` (`rain` / `manual`), `ms`, `cameras` (`camera`, `label`, `laundry`, `what`), `error` |
| `POST /api/laundry/check` | run a laundry check now and return it; `{"notify": true}` to send its notifications |
| `POST /mcp` | MCP server for ねこ's house tools (see above) |
| `GET /health` | `{"status":"ok","mqtt":true}` |
