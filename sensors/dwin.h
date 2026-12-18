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
static const uint16_t VP_MAIN_TEXT = 0x5000;  // text widget, 16 bytes: rotating time / temperature / humidity
static const uint16_t VP_TEMP_X10 = 0x5010;   // data variable, 1 decimal (28.5 -> 285)
static const uint16_t VP_HUMIDITY = 0x5011;   // data variable, integer %
static const uint16_t VP_RAIN_ICON = 0x5013;  // variable/animation icon: 0 dry, 1 raining
static const uint16_t VP_CAT_MOOD = 0x5014;   // variable/animation icon: see CAT_* below
static const uint16_t VP_SS_TIME = 0x5020;    // text widget on the screensaver pages, 16 bytes

// SP = description pointer of the main text widget (set this SP in DGUS).
static const uint16_t SP_MAIN = 0x6000;
// Offset of the colour word inside a text widget's SP block.
// VERIFY against the "Text display" chapter of the T5L DGUS II Application Development Guide: fades depend on it.
static const uint16_t SP_COLOR_OFFSET = 0x03;

// System registers
static const uint16_t REG_BRIGHTNESS = 0x0082;  // VERIFY the data layout for this model
static const uint16_t REG_PAGE = 0x0084;

// Pages
static const uint16_t PAGE_MAIN = 0;
static const uint16_t PAGE_SS_FIRST = 1;   // straight after page 0, so 32.ICL has no gap in its picture numbers
static const uint16_t PAGE_SS_COUNT = 10;  // pages 1..10: the Japan screensaver pictures

// Cat moods (icon index at VP_CAT_MOOD)
static const uint16_t CAT_IDLE = 0, CAT_SLEEPING = 1, CAT_UMBRELLA = 2, CAT_HOT = 3, CAT_HAPPY = 4;

// Colours (RGB565). BG must equal the solid colour behind the main text.
static const uint16_t COLOR_FG = 0xFFFF;  // white
static const uint16_t COLOR_BG = 0x0000;  // black

// Text widgets use GBK: the degree sign is A1 E3. The font must include it.
static const char *DEG = "\xA1\xE3";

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
inline void set_brightness(UARTComponent *u, uint8_t pct) {
  uint8_t b = pct > 100 ? 100 : pct;
  write_bytes(u, REG_BRIGHTNESS, {b, b});
}

inline void set_main_color(UARTComponent *u, uint16_t rgb565) { write_word(u, SP_MAIN + SP_COLOR_OFFSET, rgb565); }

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
// slot 0 = time, 1 = temperature, 2 = humidity
inline std::string main_text(int slot, const esphome::ESPTime &now, float temp, float hum) {
  char buf[24];
  switch (slot) {
    case 0:
      if (!now.is_valid()) return "--:--";
      snprintf(buf, sizeof(buf), "%02d:%02d", now.hour, now.minute);
      return buf;
    case 1:
      if (std::isnan(temp)) return std::string("--") + DEG;
      snprintf(buf, sizeof(buf), "%.1f%s", temp, DEG);
      return buf;
    default:
      if (std::isnan(hum)) return "--%";
      snprintf(buf, sizeof(buf), "%.0f%%", hum);
      return buf;
  }
}

// Sleeping at night or when the room is empty, then umbrella when raining, hot from 30 °C, else idle.
inline uint16_t cat_mood(const esphome::ESPTime &now, bool occupied, bool raining, float temp) {
  if (!occupied || (now.is_valid() && (now.hour >= 23 || now.hour < 7))) return CAT_SLEEPING;
  if (raining) return CAT_UMBRELLA;
  if (!std::isnan(temp) && temp >= 30) return CAT_HOT;
  return CAT_IDLE;
}

}  // namespace dwin
