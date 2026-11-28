// SAHTE Wire.h: DS3231'in 19 baytlik register dosyasini bellekte taklit eder (I2C adresi 0x68).
// Ilk yazilan bayt register adresi, sonrakiler o adresten itibaren yazilir (gercek DS3231 gibi).
#pragma once
#include <cstdint>

struct FakeWire {
  uint8_t reg[0x13] = {0};
  uint8_t ptr = 0;
  bool pointerSet = false;
  bool present = true;      // false: modul bagli degil gibi davran
  void begin(int, int) {}
  void beginTransmission(uint8_t) { pointerSet = false; }
  void write(uint8_t v) {
    if (!pointerSet) { ptr = v; pointerSet = true; return; }
    reg[ptr % 0x13] = v;
    ptr++;
  }
  uint8_t endTransmission() { return present ? 0 : 2; }
  uint8_t requestFrom(uint8_t, uint8_t n) { return present ? n : 0; }
  uint8_t read() { return reg[(ptr++) % 0x13]; }
};
extern FakeWire Wire;
