// SAHTE Arduino.h: beacon.ino ve ds3231.h'in saf hesap kisimlarini bilgisayarda (g++) derlemek icin.
// Sadece testte kullanilir; ESP32'ye yuklenmez.
#pragma once
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

struct FakeSerial {
  std::string last;   // son yazilan satir (oz-test mesajini kontrol etmek icin)
  void println(const char *s) { last = s; std::printf("SERIAL %s\n", s); }
};
extern FakeSerial Serial;
