// ESP32 ana-bilgisayar test duzenegi. esp32_host.test.js:
//   1) beacon.ino'dan saf hesap bolumunu (AYARLAR .. selfTest) beacon_extract.inc'e kopyalar,
//   2) bu dosyayi sahte Arduino/Wire/mbedtls ile g++'ta derler,
//   3) stdin'den komut gonderip ciktiyi functions/codes.js ile karsilastirir.
// Komutlar (her satir bir komut):
//   C <anahtarHex> <major> <T>   -> "C <kod>"           (beacon.ino classCode)
//   SELFTEST                     -> "SELFTEST <0|1>"    (beacon.ino selfTest, protokol vektorleri)
//   PACKET <major> <minor>       -> "PACKET <60 hex>"   (beacon.ino buildIBeaconPacket)
//   RTC <unix>                   -> "RTC <yazildi 0|1> <okunan> <osf>" (ds3231.h writeUnix + readUnix)
//   FMT <unix>                   -> "FMT YYYY-MM-DD HH:MM:SS" (ds3231.h formatTime)
//   NORTC <unix>                 -> "NORTC <yazildi 0|1> <okundu 0|1>" (modul bagli degilken)
#include "Arduino.h"
#include "Wire.h"
#include "mbedtls/md.h"
#include "ds3231.h"

#include <iostream>
#include <sstream>
#include <string>
#include <vector>

FakeSerial Serial;
FakeWire Wire;

#include "beacon_extract.inc"

static bool parseHex(const std::string &hex, std::vector<uint8_t> &out) {
  if (hex.size() % 2) return false;
  out.clear();
  for (size_t i = 0; i < hex.size(); i += 2) out.push_back((uint8_t)std::stoul(hex.substr(i, 2), nullptr, 16));
  return true;
}

int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    std::istringstream in(line);
    std::string cmd;
    in >> cmd;
    if (cmd == "C") {
      std::string keyHex;
      unsigned long major;
      unsigned long long slot;
      in >> keyHex >> major >> slot;
      std::vector<uint8_t> key;
      uint16_t code = 0;
      bool ok = parseHex(keyHex, key) && key.size() == 32 && classCode(key.data(), (uint16_t)major, (uint64_t)slot, code);
      std::printf(ok ? "C %u\n" : "C ERR\n", (unsigned)code);
    } else if (cmd == "SELFTEST") {
      std::printf("SELFTEST %d\n", selfTest() ? 1 : 0);
    } else if (cmd == "PACKET") {
      unsigned long major, minor;
      in >> major >> minor;
      buildIBeaconPacket((uint16_t)major, (uint16_t)minor);
      std::printf("PACKET ");
      for (size_t i = 0; i < sizeof(advertisingPacket); i++) std::printf("%02x", advertisingPacket[i]);
      std::printf("\n");
    } else if (cmd == "RTC") {
      unsigned long unix;
      in >> unix;
      Wire.present = true;
      Wire.reg[0x0F] = 0x80;   // OSF: saat hic ayarlanmamis
      bool w = rtc::writeUnix((uint32_t)unix);
      uint32_t back = 0;
      bool r = rtc::readUnix(back);
      std::printf("RTC %d %lu %d\n", w && r ? 1 : 0, (unsigned long)back, rtc::oscillatorStopped() ? 1 : 0);
    } else if (cmd == "NORTC") {
      unsigned long unix;
      in >> unix;
      Wire.present = false;
      bool w = rtc::writeUnix((uint32_t)unix);
      uint32_t back = 0;
      bool r = rtc::readUnix(back);
      bool begun = rtc::begin();
      std::printf("NORTC %d %d %d %d\n", w ? 1 : 0, r ? 1 : 0, begun ? 1 : 0, rtc::oscillatorStopped() ? 1 : 0);
      Wire.present = true;
    } else if (cmd == "FMT") {
      unsigned long unix;
      in >> unix;
      char buf[24];
      rtc::formatTime((uint32_t)unix, buf, sizeof(buf));
      std::printf("FMT %s\n", buf);
    } else if (!cmd.empty()) {
      std::printf("UNKNOWN %s\n", cmd.c_str());
    }
    std::fflush(stdout);
  }
  return 0;
}
