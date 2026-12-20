# Presence sensors and the fan remote

ESPHome configs for the presence units (ESP32-C6 + HMMD mmWave + AM312 PIR), the fan remote (ESP32-C6 + CC1101) and the living-room sensor (ESP32-C6 + SCD40 + SHT41 + BH1750). Each board joins the home Wi-Fi and publishes to the box's Mosquitto.

| Board | Config | MQTT user / topic prefix |
|---|---|---|
| Ground floor | `presence-gf.yaml` | `presence-gf` |
| First floor | `presence-1f.yaml` | `presence-1f` |
| Fan remote | `rf-remote.yaml` | `rf-remote` |
| Living-room sensor | `living-room.yaml` | `living-room` |
| Air purifier | `air-purifier.yaml` | `air-purifier` |
| Pixel clock | `pixel-clock.yaml` | `clock` / `pixel-clock` |

Everything the presence boards share lives in `presence-base.yaml`; each board file only sets its `name` and its IP secret. Change the base and reflash every presence board. The fan remote is its own file.

## Wiring

| HMMD mmWave | C6 board |
|---|---|
| 3.3V | 3.3V |
| GND | GND |
| TX | RX (GPIO17) |
| RX | **not connected** |

The sensor streams `ON`/`OFF` and `Range <cm>` lines at 115200 baud, about 10 a second, even with nobody there. The board only listens.

**Leave the sensor's RX unconnected.** GPIO16/17 are the C6's UART0 pins, where its boot ROM prints at 115200 on every start. When the sensor powers up together with the board (a power cut, unplugging the board), that text reaches the sensor while it starts and it stays silent until it is power-cycled on its own; restarting the board doesn't bring it back. Nothing in the firmware sends to the sensor. Only `hmmd-read.yaml` does: put a wire from GPIO16 to the sensor's RX back for it, and take it out again after.

If a board reads nothing, look at `<board>/sensor/uart_last/state` (below): when it stops changing, the sensor has gone silent. Then check the wires: a sensor that talks for a few seconds after reconnecting its power and then stops has a bad jumper (replace it, don't just reseat it), and every other fault so far was a broken or loose jumper wire too.

## Range cap

The sensor itself can see 5 m or more, including through thin walls. `presence-base.yaml` drops anything beyond `max_range_cm` (default `300`) in firmware. To change it for one board, add it to that board file's `substitutions:`:

```yaml
substitutions:
  name: presence-gf
  max_range_cm: "400"
```

The sensor's own max-gate setting isn't used: the vendor wiki documents reading it but not the write command.

## MQTT topics

| Topic | Payload | Retained |
|---|---|---|
| `<board>/status` | `online` / `offline` (offline about a minute after the board loses power) | yes |
| `<board>/binary_sensor/occupied/state` | `ON` / `OFF`, on change. `ON` while the mmWave sees someone within `max_range_cm` (default 300) **or** the PIR sees motion; goes `OFF` after 5 s with neither | yes |
| `<board>/binary_sensor/pir/state` | `ON` / `OFF`: AM312 PIR on GPIO5, on for ~2 s per motion | yes |
| `<board>/binary_sensor/intruder/state` | `ON` / `OFF`: the PIR fired while the mmWave sees someone (or the mmWave came on within `agree_window_ms`, default 5 s, after the pulse); stays `ON` for `intruder_hold` (10 s). The home alarm counts only this on a board that has it | yes |
| `<board>/sensor/distance/state` | cm to the detected person; median-filtered, at most once a second, only on a change of 15 cm or more; only updates while someone is within range | yes |
| `<board>/sensor/uart_last/state` | diagnostic: the last chunk the mmWave sent, e.g. `Range 105<0D><0A>` (non-text bytes as `<hex>`), every 2 s. Stops changing when the sensor goes silent | yes |
| `<board>/debug` | ESPHome log lines | no |

## Fan remote (`rf-remote.yaml`)

A C6 with a CC1101 433 MHz radio that sends the ceiling fans' remote codes, so the fans can be switched over MQTT (and from neko-home and ねこ). It also hears the real remotes, so a fan's state follows them.

| CC1101 | C6 board |
|---|---|
| VCC | 3.3V (not 5 V) |
| GND | GND |
| SCK | GPIO18 |
| MOSI | GPIO19 |
| MISO | GPIO20 |
| CSN | GPIO21 |
| GDO0 (data in when sending) | GPIO22 |
| GDO2 (data out when listening) | GPIO14 |

| Fan | Object id | Speeds |
|---|---|---|
| Living room | `living_room_fan` | 8 |
| Dining room | `dining_room_fan` | 6 |
| Master bedroom | `master_bedroom_fan` | 6 |
| Upper living | `upper_living_fan` | 6 |

| Topic | Payload |
|---|---|
| `rf-remote/fan/<fan>/command` | `ON` / `OFF` |
| `rf-remote/fan/<fan>/speed_level/command` | `1`..speeds; also turns the fan on |
| `rf-remote/fan/<fan>/state`, `.../speed_level/state` | what was last sent or heard from its remote (retained) |

The radio has no reply, so the state is the board's belief: after a board restart every fan reads off until it is used, and a remote press the board misses isn't seen. Nothing is sent at boot.

The codes and frame formats are in the comments at the top of `rf-remote.yaml`. Neither remote uses a rolling code. Two things that took a while to find:

- Don't give the `cc1101:` component a `gdo0_pin`. Its `begin_tx` sets that pin as a plain GPIO output, which unhooks it from the transmitter and nothing goes out. GDO0 is open-drain with a pull-up instead, so the CC1101 can drive it while listening.
- The dining, bedroom and upper living remotes send the long sync pulse only before the first frame of a press; the repeats are just the 24 bits with ~18 ms between them. A sync before every frame is ignored by the fans.

To record a new remote, a sniffer config that logs every frame's timings (receive only, like `hmmd-read.yaml`, not committed) is the way: compare its frames with what `send_code` builds.

## Living-room sensor (`living-room.yaml`)

A Waveshare ESP32-C6-Zero-B with an SCD40 (CO2, `0x62`), an SHT41 (temperature and humidity, `0x44`) and a BH1750 (light, `0x23`, ADDR unconnected or to GND). All three share the same I2C wires. On this board GP6/GP7 are pads underneath, so I2C is on the left edge (counting from the USB end):

| Sensor pin | C6-Zero-B |
|---|---|
| VCC | 3V3(OUT), 3rd pin (not 5–36V) |
| GND | GND, 2nd pin |
| SDA | GP2, 6th pin |
| SCL | GP3, 7th pin |

The SCD40 and BH1750 are set up only at boot: one connected while the board runs stays silent until the board restarts.

| Topic | Payload |
|---|---|
| `living-room/sensor/co2/state` | CO2 in ppm, every 30 s (retained) |
| `living-room/sensor/temperature/state` | °C from the SHT41, every 30 s (retained) |
| `living-room/sensor/humidity/state` | % RH from the SHT41, every 30 s (retained) |
| `living-room/sensor/illuminance/state` | lx from the BH1750, every 30 s (retained) |

Only CO2 comes from the SCD40. It measures temperature and humidity too, to correct the CO2 reading, but its own warmth makes them read high, so they come from the SHT41, kept a few cm away from the SCD40 and the C6. It calibrates itself on the lowest reading of the week, taken as fresh air (about 420 ppm): air the room out now and then.

## Air purifier (`air-purifier.yaml`)

A Levoit Vital 200S on its own ESP32-C3, reflashed with ESPHome and the [levoit component](https://github.com/tuct/levoit). Its state is the purifier's real one, not a belief like the fan remote's.

| Topic | Payload |
|---|---|
| `air-purifier/fan/air_purifier/command` | `ON` / `OFF` |
| `air-purifier/fan/air_purifier/speed_level/command` | `1`..`4`; also turns it on, in Manual |
| `air-purifier/select/mode/command` | `Manual`, `Sleep`, `Auto`, `Pet` |
| `air-purifier/sensor/pm2_5/state` | PM2.5 in µg/m³ (retained) |
| `air-purifier/sensor/filter_life/state` | % of the filter left (retained) |

Leave it out of the alarm (neko-home, **Settings → Sensors**): going offline while armed would sound the siren. If it can't join the Wi-Fi it opens its own network, `Air purifier`, so it can be fixed without opening it.

## Pixel clock (`pixel-clock.yaml`)

An ESP32-C6-Zero-B driving a DWIN 8.8" 1920×480 smart display (DMG19480C088_03W). The display stores the UI itself (pages, fonts, icons, the cat's frames, screensaver pictures, loaded from an SD card); the board only writes values to it over serial, with the frame helpers in `dwin.h`. Its Mosquitto user is `clock`; its topics use `pixel-clock/`.

Wiring: MAX3232 RS232↔TTL module at 3V3(OUT) (never 5 V: its TTL pins would put 5 V into the C6), on the board's dedicated serial pads: **TX pad (GPIO16) → the module's TTL input, RX pad (GPIO17) ← its TTL output**. The logger goes over USB, so those pads are free. The module's TXD/RXD labels are ambiguous: find out which header pin is which with a USB-serial adapter first (`dwin-test.py`, or bridge DB9 pins 2 and 3 for a loopback). A UART routed to GP18/GP19 put no signal on those pads at all, so keep it on TX/RX. Its DB9 goes through a straight male-male gender changer to the display's HDL65011 cable; a 12 V 1 A adapter powers the display. A working link gets `5A A5 03 82 4F 4B` ("OK") back from the display for every write.

The page, left to right: the date stacked vertically (`12`/月/`18`/日), the weekday stacked (`木曜日`) with its element below (日 sun, 月 moon, 火 fire, 水 water, 木 tree, 金 gold, 土 earth), 午前/午後, the big time `09時07分` (12-hour, Japanese style: 午前0時–午前11時, 午後0時–午後11時), the cat at the top right, and below it the weather word, temperature and humidity.

| Reads | For |
|---|---|
| `living-room/sensor/temperature/state`, `.../humidity/state` | Temperature and humidity; the cat is hot from 30 °C |
| `zigbee2mqtt/rain_sensor` (`rain`, `illuminance_average_20min`, `illuminance_maximum_today`) | 雨 while it rains; otherwise 曇り or 晴れ by the same rule as neko-home's 3D house (`readWeather` in `home/public/app.js`): in daylight, cloud = (0.9 − average / today's maximum) / 0.5, and 曇り from 0.5 |
| `solar/sensor/status/state`, `solar/status` | Day or night for the weather (the inverter producing = day), as on the dashboard; without it, the light cell, then 07:00–19:00 |
| `presence-gf/binary_sensor/occupied/state` | Screensaver after 5 min of an empty room (only a change counts: the retained state arriving again on a reconnect doesn't restart the countdown), off when someone is back; the cat sleeps when the room is empty and is happy for 2 min when someone comes back after 30 min or more |
| `living-room/sensor/illuminance/state` | Backlight, while Auto brightness is on: 35 % at 5 lx or darker, 100 % from 500 lx, log scale between (`brightness_for_lux` in `dwin.h`) |

| Topic | Payload |
|---|---|
| `pixel-clock/number/brightness/command` | `35`..`100` (DWIN backlights flicker below ~30 %). Turn Auto brightness off first, or the next light reading overrides it |
| `pixel-clock/switch/auto_brightness/command` | `ON` / `OFF` (setting) |
| `pixel-clock/switch/screensaver/command` | `ON` / `OFF` (setting) |

Screensaver and Auto brightness are `entity_category: config`, so neko-home lists them as the clock's settings, not as appliances. Keep the display from shining on the living-room BH1750, or the brightness creeps up on itself.

**The cat** is the virtual pet (`web/public/pet/*.gif`, 64×64, 9 frames at 170 ms) ×4. The C6 steps through the frames itself every 170 ms (DGUS's animation widget plays only one loop). First match wins: asleep (room empty, or 23:00–07:00) → happy (someone just came home) → sad in the rain → sick when hot → yawn (07:00–07:14) → sleepy (22:00–22:59) → eat (07:30, 12:00, 19:00, 30 min each) → idle.

### The display project (DGUS)

The DGUS project (DGUS V7.651, Windows only) must use the addresses at the top of `dwin.h`. Checked against DWIN's *T5L DGUS II Application Development Guide* V2.9 and on the display.

| Page 0 widget | Type | VP | Position / box | Settings |
|---|---|---|---|---|
| Month, day | Text Display | `5070`, `5074` | (40,48)–(136,144), (40,240)–(136,336) | GB2312, Font0 0, Font1 23, 96×96 dots, centred |
| Weekday | Variable Icon | `5015` | (160, 40) | lib 52, 0–6 → icons 14–20 |
| 午前/午後 | Variable Icon | `5046` | (290, 96) | lib 52, 0–1 → icons 12–13 |
| Time digits | Artistic Variable ×4 | `5040`–`5043` | x 450 / 594 / 882 / 1026, y 96 | lib 52, ICON0 0, 1 digit (`write_time_digits` writes all four in one frame) |
| The cat | Variable Icon | `5014` | (1540, 40), 256×256 | lib 52, 0–71 → icons 24–95 (mood × 9 + frame) |
| Weather, temperature, humidity | Text Display | `5050`, `5058`, `5060` | (1400,330)–(1530,390), (1560,330)–(1770,390), (1790,330)–(1910,390) | GB2312, Font0 0, Font1 15, 60×60 dots |

Pages 1–10 are the screensaver pictures, each with a corner clock: Text Display `5020`, (1640,360)–(1880,456), GB2312, Font0 0, 96×96 dots, right-aligned. 時 and 分 of the big time, and 月 and 日 of the date column, are drawn into page 0's background picture.

**Everything on the display is made by two scripts** in `sensors/dwin/`, from PixelMplus12 (M+ FONT LICENSE, not in the repo: [PixelMplus](https://github.com/itouhiro/PixelMplus)), `icon-sheet.png` and the pet GIFs:

```bash
cd sensors/dwin
python gen_dwin_fonts.py 0_pixelmplus_ascii.HZK 23_pixelmplus48_gb2312.BIN 15_pixelmplus60_mini.BIN  # PixelMplus12-Regular.ttf here
python gen_dwin_images.py --font PixelMplus12-Regular.ttf --out out --screensaver <folder of 10 pictures>
```

| SD card file (`DWIN_SET`) | Flash slots (256 KB each) | What |
|---|---|---|
| `0_pixelmplus_ascii.HZK` | 0–11 | PixelMplus ASCII, every size 4×8–64×128. **The T5L uses an ASCII font only in slot 0** ("ASCII字库即为T5L专用0号字库", DWIN's font tool): one in another slot is ignored and the built-in font shows instead |
| `13TouchFile.bin`, `14ShowFile.bin`, `22_Config.bin` | 13, 14, 22 | DGUS's Generate output |
| `15_pixelmplus60_mini.BIN` | 15 | Only the weather row's characters at 60×60, at codes A1A1–A1A8 (`MINI_*` in `dwin.h`) |
| `23_pixelmplus48_gb2312.BIN` | 23–31 | GB2312 at 48×48; 曇 sits in 昙's code `EABC`, since GB2312 has no 曇 |
| `32.ICL` | 32–39 | The 11 page pictures (0, then the screensaver 1–10) |
| `52.ICL` | 52–58 | The 96 icons (`gen_dwin_images.py` lists them) |

- **The ICL generator** writes `Root.icl` (sometimes in `DWIN_SET\Out`): copy it to `32.ICL` or `52.ICL`. Add the images in **number order**; Windows may list them 0, 1, 10, 100.
- **The project's size** is `SCREENDSIZE=1920X480` in `DWprj.hmi`. DGUS rewrites that file on save, so change it there only with DGUS closed. Type numbers with half-width input: a full-width `５` ended up in the project once.
- **The SD card:** FAT32 with 4 KB clusters, 16 GB or smaller, without `T5LCFG.CFG` (the display keeps its own working config, and a wrong one can leave the screen dark). Power off, insert the card, power on and wait (about a minute), power off, remove the card, power on. The display keeps everything in its own 16 MB flash, so the card isn't needed afterwards.

## Setup

```bash
pip install esphome
cp secrets.example.yaml secrets.yaml   # fill in Wi-Fi, OTA, broker IP, MQTT password, board IPs
esphome run presence-gf.yaml           # first flash over USB; later ones go over Wi-Fi to the board's IP
```

## Adding a board

1. Copy a board file, change `name` and the IP secret name.
2. Add a Mosquitto user with the same name (same password as `mqtt_pw`).
3. Flash over USB, then reserve its IP in DHCP and put it in `secrets.yaml`.

## Check

```bash
mosquitto_sub -h <box LAN IP> -u presence-gf -P <pw> -t 'presence-gf/#' -t 'presence-1f/#' -v
esphome logs presence-gf.yaml --device MQTT   # live log, no mosquitto_sub needed
```
