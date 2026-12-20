// dwin.h: helpers for DWIN T5L (DGUS II) smart displays over UART, used by pixel-clock.yaml.
// Write frame: 5A A5 <len> 82 <addr_hi> <addr_lo> <data...>, len = 3 + data bytes, 0x82 = "write variable".
#pragma once
#include "esphome.h"
#include <cmath>
#include <string>
#include <vector>

namespace dwin {

using esphome::uart::UARTComponent;

// ---------- Address map (must match the DGUS project) ----------
// VP = value addresses (what widgets show)
static const uint16_t VP_MAIN_TEXT = 0x5000;  // text widget, 16 bytes: the time as text (replaced by the big digits below)
// The big time, "午後09時07分", 12-hour the Japanese way (午前0時-午前11時, 午後0時-午後11時): four one-digit Artistic
// Variables drawing PixelMplus digits (x24, 144 x 288 px) from icon library 52 (icons 0-9 = digits, 10 '-', 11 '.');
// 時 and 分 are drawn into page 0's background picture.
static const uint16_t VP_TIME_DIGITS = 0x5040;  // 4 words: hour tens, hour ones, minute tens, minute ones
static const uint16_t VP_AMPM = 0x5046;         // Variable Icon: 0 午前 (icon 12), 1 午後 (icon 13)
static const uint16_t VP_TEMP_X10 = 0x5010;   // data variable, 1 decimal (28.5 -> 285); optional, not on the page now
static const uint16_t VP_HUMIDITY = 0x5011;   // data variable, integer %; optional, not on the page now
static const uint16_t VP_RAIN_ICON = 0x5013;  // Variable Icon, the weather: 0 晴れ (icon 21), 1 雨 (icon 22), 2 曇り (icon 23)
static const uint16_t VP_WEEKDAY = 0x5015;    // Variable Icon: 0-6 Sunday-Saturday (icons 14-20: X曜日 stacked + element)
static const uint16_t VP_CAT_FRAME = 0x5014;  // Variable Icon, 256 x 256 at (1624, 16): 0-71 = icons 24-95, mood * 9 + frame
static const uint16_t VP_SS_TIME = 0x5020;    // text widget on the screensaver pages, 16 bytes
// The date column (left edge): the month and day numbers, ASCII at 48 x 96; 月 and 日 are in page 0's background picture
static const uint16_t VP_MONTH_TEXT = 0x5070;    // 8 bytes: "12"
static const uint16_t VP_DAYNUM_TEXT = 0x5074;   // 8 bytes: "18"
// The weather row (under the cat): GB2312 text widgets at 60 px, Font0 = the ASCII library (30 x 60), Font1 = the mini font
// (slot 15)
static const uint16_t VP_WEATHER_TEXT = 0x5050;  // 8 bytes: 晴れ, 雨 or 曇り
static const uint16_t VP_TEMP_TEXT = 0x5058;     // 16 bytes: "29.3℃"
static const uint16_t VP_HUM_TEXT = 0x5060;      // 8 bytes: "80%"

// SP = description pointer of the main text widget (set this SP in DGUS).
static const uint16_t SP_MAIN = 0x6000;
// Offset of the colour word inside a text widget's SP block (DWIN T5L DGUS II guide, Text Display; RGB565).
static const uint16_t SP_COLOR_OFFSET = 0x03;

// System registers
static const uint16_t REG_BRIGHTNESS = 0x0082;  // 2 bytes: on and standby brightness, 0x00-0x64
static const uint16_t REG_PAGE = 0x0084;
// System_Config (DGUS II guide 4.2): read 2 words -> D3 D2 D1 D0; D0 is the CFG file's byte 0x05, its bits 1-0 the
// display direction (00 0°, 01 90°, 10 180°, 11 270°). A write (5A 00 00 D0) lasts until the display loses power.
static const uint16_t REG_SYSTEM_CONFIG = 0x0080;

// Pages
static const uint16_t PAGE_MAIN = 0;
static const uint16_t PAGE_SS_FIRST = 1;   // straight after page 0, so 32.ICL has no gap in its picture numbers
static const uint16_t PAGE_SS_COUNT = 10;  // pages 1..10: the Japan screensaver pictures

// The cat: the virtual pet's 64 x 64 animations (web/public/pet/*.gif) x4, 9 frames each at 170 ms, in icon library 52
// from icon 24 on, one mood after another. The C6 steps through the frames (pixel-clock.yaml, cat_frame).
static const uint16_t CAT_IDLE = 0, CAT_SLEEPING = 1, CAT_RAIN = 2, CAT_HOT = 3, CAT_HAPPY = 4, CAT_SLEEPY = 5,
                      CAT_YAWN = 6, CAT_EAT = 7;  // idle, sleep, sad, sick, happy, sleepy, yawn, eat
static const uint16_t CAT_FRAMES = 9;

// Colours (RGB565). BG must equal the solid colour behind the main text.
static const uint16_t COLOR_FG = 0xFFFF;  // white
static const uint16_t COLOR_BG = 0x0000;  // black

// The weather row's Japanese characters come from a mini font with only these, in codes A1A1-A1A8 that only this
// clock uses (gen_dwin_fonts.py MINI; same order). Digits and % are plain ASCII from Font0.
static const char *MINI_MONTH = "\xA1\xA1";             // 月
static const char *MINI_DAY = "\xA1\xA2";               // 日
static const char *MINI_CELSIUS = "\xA1\xA3";           // ℃
static const char *MINI_FINE = "\xA1\xA4\xA1\xA5";      // 晴れ
static const char *MINI_RAIN = "\xA1\xA6";              // 雨
static const char *MINI_CLOUDY = "\xA1\xA7\xA1\xA8";    // 曇り

// ---------- Low-level writes ----------
inline void write_bytes(UARTComponent *u, uint16_t addr, const std::vector<uint8_t> &data) {
  std::vector<uint8_t> f = {0x5A, 0xA5, (uint8_t) (3 + data.size()), 0x82, (uint8_t) (addr >> 8),
                            (uint8_t) (addr & 0xFF)};
  f.insert(f.end(), data.begin(), data.end());
  u->write_array(f.data(), f.size());
}

inline void write_word(UARTComponent *u, uint16_t addr, uint16_t v) {
  write_bytes(u, addr, {(uint8_t) (v >> 8), (uint8_t) (v & 0xFF)});
}

// Text ends with FF FF so a shorter string clears the rest of the old one.
inline void write_text(UARTComponent *u, uint16_t addr, const std::string &s) {
  std::vector<uint8_t> d(s.begin(), s.end());
  d.push_back(0xFF);
  d.push_back(0xFF);
  write_bytes(u, addr, d);
}

// ---------- System ----------
inline void set_page(UARTComponent *u, uint16_t page) {
  write_bytes(u, REG_PAGE, {0x5A, 0x01, (uint8_t) (page >> 8), (uint8_t) (page & 0xFF)});
}

// Same value for "on" and "standby" brightness, so the display never dims itself.
// Keep >= 35: DWIN warns of flicker at 1-30 %.
// Ask for System_Config; the answer is read by read_system_config() a moment later.
inline void request_system_config(UARTComponent *u) {
  uint8_t rx;
  while (u->available()) u->read_byte(&rx);  // drop earlier ACKs (5A A5 03 82 4F 4B)
  const uint8_t f[] = {0x5A, 0xA5, 0x04, 0x83, (uint8_t) (REG_SYSTEM_CONFIG >> 8), (uint8_t) (REG_SYSTEM_CONFIG & 0xFF), 0x02};
  u->write_array(f, sizeof f);
}

// The answer to request_system_config(): D0, or -1 if none came back.
inline int read_system_config(UARTComponent *u) {
  std::vector<uint8_t> rx;
  uint8_t b;
  while (u->available() && u->read_byte(&b)) rx.push_back(b);
  for (size_t i = 0; i + 7 < rx.size(); i++)  // answer: 5A A5 08 83 00 80 02 D3 D2 D1 D0
    if (rx[i] == 0x83 && rx[i + 1] == (REG_SYSTEM_CONFIG >> 8) && rx[i + 2] == (REG_SYSTEM_CONFIG & 0xFF) && rx[i + 3] == 0x02)
      return rx[i + 7];
  ESP_LOGW("dwin", "System_Config not read (%u bytes back)", (unsigned) rx.size());
  return -1;
}

// Set the direction bits (0..3 = 0°, 90°, 180°, 270° of the native portrait panel) and keep the rest of D0
// (CRC, buzzer, upload, sound, backlight). An absolute value, not a toggle: the display keeps a write until it loses
// power, so a C6-only reboot reads back the already-turned value and must not turn it again.
inline void set_direction(UARTComponent *u, int d0, int direction) {
  if (d0 < 0 || direction < 0 || direction > 3 || (d0 & 0x03) == direction) return;
  uint8_t cfg = (uint8_t) ((d0 & ~0x03) | direction);
  ESP_LOGI("dwin", "System_Config D0 0x%02X -> 0x%02X", d0, cfg);
  write_bytes(u, REG_SYSTEM_CONFIG, {0x5A, 0x00, 0x00, cfg});
}

inline void set_brightness(UARTComponent *u, uint8_t pct) {
  uint8_t b = pct > 100 ? 100 : pct;
  write_bytes(u, REG_BRIGHTNESS, {b, b});
}

inline void set_main_color(UARTComponent *u, uint16_t rgb565) { write_word(u, SP_MAIN + SP_COLOR_OFFSET, rgb565); }

// All four digits in one frame, so the display never shows half an update ("21:09" -> "21:00" -> "21:10").
inline void write_time_digits(UARTComponent *u, const esphome::ESPTime &now) {
  if (!now.is_valid()) return;
  int h = now.hour % 12;  // 0-11
  std::vector<uint8_t> d;
  for (int v : {h / 10, h % 10, now.minute / 10, now.minute % 10}) {
    d.push_back(0);
    d.push_back((uint8_t) v);
  }
  write_bytes(u, VP_TIME_DIGITS, d);
  write_word(u, VP_AMPM, now.hour >= 12 ? 1 : 0);
}

// Backlight % for the room's light: 35 % at 5 lx or darker, 100 % from 500 lx, on a log scale in between
// (the eye judges light by ratios: 5 -> 50 lx is as big a step as 50 -> 500).
static const float LUX_DARK = 5, LUX_BRIGHT = 500;
static const uint8_t BRIGHTNESS_MIN = 35, BRIGHTNESS_MAX = 100;
inline uint8_t brightness_for_lux(float lux) {
  if (lux <= LUX_DARK) return BRIGHTNESS_MIN;
  if (lux >= LUX_BRIGHT) return BRIGHTNESS_MAX;
  float t = log10f(lux / LUX_DARK) / log10f(LUX_BRIGHT / LUX_DARK);
  return (uint8_t) lroundf(BRIGHTNESS_MIN + (BRIGHTNESS_MAX - BRIGHTNESS_MIN) * t);
}

// ---------- Colour and easing ----------
// t = 0 -> a, t = 1 -> b
inline uint16_t blend565(uint16_t a, uint16_t b, float t) {
  int ar = (a >> 11) & 0x1F, ag = (a >> 5) & 0x3F, ab = a & 0x1F;
  int br = (b >> 11) & 0x1F, bg = (b >> 5) & 0x3F, bb = b & 0x1F;
  int r = (int) lroundf(ar + (br - ar) * t);
  int g = (int) lroundf(ag + (bg - ag) * t);
  int bl = (int) lroundf(ab + (bb - ab) * t);
  return (uint16_t) ((r << 11) | (g << 5) | bl);
}

// Cosine ease-in-out, t in [0, 1]
inline float ease(float t) { return 0.5f - 0.5f * cosf(t * 3.14159265f); }

// ---------- Content ----------
// "21:07" (the big main text and the screensaver's corner clock)
inline std::string time_text(const esphome::ESPTime &now) {
  if (!now.is_valid()) return "--:--";
  char buf[8];
  snprintf(buf, sizeof(buf), "%02d:%02d", now.hour, now.minute);
  return buf;
}

// The date column's numbers: "12", "5" (no leading zero; the widgets centre them)
inline std::string month_text(const esphome::ESPTime &now) { return now.is_valid() ? std::to_string(now.month) : ""; }
inline std::string daynum_text(const esphome::ESPTime &now) { return now.is_valid() ? std::to_string(now.day_of_month) : ""; }

// 0-6, Sunday first, for VP_WEEKDAY
inline uint16_t weekday_index(const esphome::ESPTime &now) {
  return (now.is_valid() && now.day_of_week >= 1 && now.day_of_week <= 7) ? now.day_of_week - 1 : 0;
}

// The weather, the same rule as neko-home's 3D house (home/public/app.js, readWeather):
//   daylight: the solar inverter Producing/Starting = day, Standby = night; inverter offline: the rain sensor's light
//             cell's 20-minute average > 1500 = day; without that either, 07:00-19:00
//   cloud:    in daylight, (0.9 - avg_20min / max_today) / 0.5, clamped 0..1 (90 % of today's max = clear, 40 % = overcast);
//             rain makes it at least 0.75; at night only rain brings clouds
// The clock shows 雨 while it rains, 曇り from cloud 0.5, else 晴れ.
static const uint16_t WEATHER_FINE = 0, WEATHER_RAIN = 1, WEATHER_CLOUDY = 2;
inline bool is_daylight(bool solar_online, const std::string &solar_status, float avg, const esphome::ESPTime &now) {
  if (solar_online && (solar_status.rfind("Producing", 0) == 0 || solar_status.rfind("Starting", 0) == 0)) return true;
  if (solar_online && solar_status.rfind("Standby", 0) == 0) return false;
  if (!std::isnan(avg)) return avg > 1500;
  return now.is_valid() && now.hour >= 7 && now.hour < 19;
}
inline uint16_t weather_state(bool raining, bool daylight, float avg, float max) {
  if (raining) return WEATHER_RAIN;
  float cloud = 0;
  if (daylight && !std::isnan(avg) && !std::isnan(max) && max > 0) cloud = std::min(1.0f, std::max(0.0f, (0.9f - avg / max) / 0.5f));
  return cloud >= 0.5f ? WEATHER_CLOUDY : WEATHER_FINE;
}
inline std::string weather_text(uint16_t w) { return w == WEATHER_RAIN ? MINI_RAIN : w == WEATHER_CLOUDY ? MINI_CLOUDY : MINI_FINE; }

// "29.3℃" (one widget) and "80%" (its own widget: a CR LF line break in one widget didn't show the second line)
inline std::string temp_text(float temp) {
  if (std::isnan(temp)) return std::string("--") + MINI_CELSIUS;
  char buf[12];
  snprintf(buf, sizeof(buf), "%.1f", temp);
  return std::string(buf) + MINI_CELSIUS;
}
inline std::string hum_text(float hum) {
  if (std::isnan(hum)) return "--%";
  char buf[8];
  snprintf(buf, sizeof(buf), "%.0f%%", hum);
  return buf;
}

// Sleeping at night or when the room is empty, then umbrella when raining, hot from 30 °C, else idle.
// First match wins: asleep (room empty, or 23:00-07:00), happy (someone just came home), sad in the rain, hot from
// 30 °C, yawning on waking (07:00-07:14), sleepy before bed (22:00-22:59), eating at meal times
// (07:30-07:59, 12:00-12:29, 19:00-19:29), else idle.
inline uint16_t cat_mood(const esphome::ESPTime &now, bool occupied, bool raining, float temp, bool happy) {
  bool t = now.is_valid();
  int hm = t ? now.hour * 100 + now.minute : 1200;
  if (!occupied || (t && (now.hour >= 23 || now.hour < 7))) return CAT_SLEEPING;
  if (happy) return CAT_HAPPY;
  if (raining) return CAT_RAIN;
  if (!std::isnan(temp) && temp >= 30) return CAT_HOT;
  if (t && hm >= 700 && hm < 715) return CAT_YAWN;
  if (t && now.hour == 22) return CAT_SLEEPY;
  if (t && ((hm >= 730 && hm < 800) || (hm >= 1200 && hm < 1230) || (hm >= 1900 && hm < 1930))) return CAT_EAT;
  return CAT_IDLE;
}

}  // namespace dwin
