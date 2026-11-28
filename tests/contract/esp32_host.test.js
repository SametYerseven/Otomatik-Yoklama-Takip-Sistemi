// ESP32 KODU BILGISAYARDA (asama 1): beacon.ino'nun gercek classCode / selfTest /
// buildIBeaconPacket fonksiyonlari ve ds3231.h'in tarih hesabi g++ ile derlenip
// functions/codes.js ile karsilastirilir. Kart gerekmez. g++ yoksa test ATLANIR.
// (mbedtls yerine tests/contract/esp32_host/include/mbedtls/md.h kullanilir; kartta gercek
// mbedtls ile ayni hesap esp32_serial_check.ps1 ve kartin acilis oz-testiyle denenir.)
// Calistirma (proje kokunde): node --test tests/contract/esp32_host.test.js

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const codes = require("../../functions/codes");
const { ROOT, vectors } = require("../lib/protocol_doc");
const cross = require("./cross_vectors");

const HOST = path.join(__dirname, "esp32_host");
const TMP = path.join(ROOT, "tests", ".tmp", "esp32_host");
const EXE = path.join(TMP, process.platform === "win32" ? "harness.exe" : "harness");

const hasGpp = spawnSync("g++", ["--version"], { encoding: "utf8" }).status === 0;
const skip = hasGpp ? false : "g++ bulunamadi (MinGW/gcc kurulu degil)";

/** beacon.ino'dan '#include "ds3231.h"' ile 'void startAdvertising()' arasini alir. */
function extractBeacon() {
  const ino = fs.readFileSync(path.join(ROOT, "esp32", "beacon", "beacon.ino"), "utf8");
  const a = ino.indexOf('#include "ds3231.h"');
  const b = ino.indexOf("void startAdvertising()");
  if (a < 0 || b < 0) throw new Error("beacon.ino yapisi degismis: ayirma noktalari bulunamadi");
  return ino.slice(ino.indexOf("\n", a) + 1, b);
}

let built = null;
function build() {
  if (built) return built;
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, "beacon_extract.inc"), extractBeacon());
  // ds3231.h'i kopyala: -I esp32/beacon verilirse orada duran gizli config.h de gorunur olurdu
  fs.copyFileSync(path.join(ROOT, "esp32", "beacon", "ds3231.h"), path.join(TMP, "ds3231.h"));
  const r = spawnSync("g++", ["-std=c++11", "-O1", "-Wall", "-I", path.join(HOST, "include"), "-I", TMP,
    path.join(HOST, "harness.cpp"), "-o", EXE], { encoding: "utf8" });
  built = { ok: r.status === 0, log: (r.stdout || "") + (r.stderr || "") };
  return built;
}

/** Komutlari tek seferde gonderir, cikti satirlarini dondurur. */
function run(commands) {
  const r = spawnSync(EXE, [], { input: commands.join("\n") + "\n", encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.split(/\r?\n/).filter(Boolean);
}

test("beacon.ino + ds3231.h bilgisayarda derleniyor", { skip }, () => {
  const b = build();
  assert.ok(b.ok, `derleme hatasi:\n${b.log}`);
});

test("ESP32 selfTest() protokol vektorleriyle TAMAM diyor", { skip }, () => {
  assert.ok(build().ok);
  const out = run(["SELFTEST"]);
  assert.ok(out.includes("SELFTEST 1"), out.join("\n"));
  assert.ok(out.some((l) => l.startsWith("SERIAL") && l.includes("TAMAM")), out.join("\n"));
});

test("ESP32 classCode() = codes.js classCode (belge vektoru + 24 capraz vektor)", { skip }, () => {
  assert.ok(build().ok);
  const v = vectors();
  const testKeyHex = Buffer.from(v.roomKeyBase64, "base64").toString("hex");
  const cases = [
    { keyHex: testKeyHex, major: v.major, slot: v.T, code: v.C },
    { keyHex: testKeyHex, major: v.major, slot: v.T - 1, code: v.cPrev },
    { keyHex: testKeyHex, major: v.major, slot: v.T + 1, code: v.cNext },
    ...cross.parse(fs.readFileSync(cross.FILE, "utf8")).filter((c) => c.kind === "C"),
  ];
  const out = run(cases.map((c) => `C ${c.keyHex} ${c.major} ${c.slot}`));
  assert.strictEqual(out.length, cases.length);
  cases.forEach((c, i) => {
    const js = codes.classCode(Buffer.from(c.keyHex, "hex"), c.major, c.slot);
    assert.strictEqual(js, c.code, "cross_vectors.txt eski");
    assert.strictEqual(out[i], `C ${c.code}`, `major=${c.major} T=${c.slot}`);
  });
});

test("ESP32 yayin paketi: 30 bayt, iBeacon basligi, UUID, major/minor big-endian, txPower -59", { skip }, () => {
  assert.ok(build().ok);
  const uuid = "6f1d3b2a8c4e4a7f9b215d3e8a9c0f47";
  const cases = [[203, 10803], [0, 0], [65535, 65535], [256, 1]];
  const out = run(cases.map(([ma, mi]) => `PACKET ${ma} ${mi}`));
  cases.forEach(([ma, mi], i) => {
    const be = (n) => n.toString(16).padStart(4, "0");
    const expected = `0201061aff4c000215${uuid}${be(ma)}${be(mi)}c5`;
    assert.strictEqual(out[i], `PACKET ${expected}`);
    assert.strictEqual(expected.length, 60);
  });
});

test("DS3231: writeUnix -> readUnix ayni zamani veriyor, OSF temizleniyor (2026-2099)", { skip }, () => {
  assert.ok(build().ok);
  const times = [
    1767225600,                 // 2026-01-01 00:00:00
    1795528800,                 // protokol vektoru
    Date.UTC(2028, 1, 29, 23, 59, 59) / 1000,   // artik gun
    Date.UTC(2026, 11, 31, 23, 59, 59) / 1000,  // yil sonu
    Date.UTC(2099, 11, 31, 23, 59, 59) / 1000,  // DS3231'in son yili
  ];
  for (let i = 0; i < 40; i++) times.push(1767225600 + Math.floor(((i * 2654435761) % 1000003) / 1000003 * (4102444799 - 1767225600)));
  const out = run(times.map((t) => `RTC ${t}`));
  times.forEach((t, i) => assert.strictEqual(out[i], `RTC 1 ${t} 0`, new Date(t * 1000).toISOString()));
});

test("DS3231: 2000 oncesi / 2099 sonrasi reddediliyor, modul yoksa okuma basarisiz", { skip }, () => {
  assert.ok(build().ok);
  const out = run([`RTC ${Date.UTC(1999, 11, 31) / 1000}`, `RTC ${Date.UTC(2100, 0, 1) / 1000}`, "NORTC 1795528800"]);
  assert.match(out[0], /^RTC 0 /);
  assert.match(out[1], /^RTC 0 /);
  // modul yok: yazma 0, okuma 0, begin 0, oscillatorStopped 1 (beacon.ino bu durumda yayin yapmaz)
  assert.strictEqual(out[2], "NORTC 0 0 0 1");
});

test("DS3231: formatTime UTC metni JS ile ayni", { skip }, () => {
  assert.ok(build().ok);
  const times = [0, 1795528800, Date.UTC(2028, 1, 29, 7, 5, 9) / 1000, 4102444799];
  const out = run(times.map((t) => `FMT ${t}`));
  times.forEach((t, i) => {
    const iso = new Date(t * 1000).toISOString();
    assert.strictEqual(out[i], `FMT ${iso.slice(0, 10)} ${iso.slice(11, 19)}`);
  });
});
