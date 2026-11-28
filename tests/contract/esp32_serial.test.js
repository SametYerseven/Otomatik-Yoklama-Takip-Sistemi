// esp32_serial.js'in karar mantigi, ornek Serial ciktilariyla (kart gerekmez).
// Calistirma (proje kokunde): node --test tests/contract/esp32_serial.test.js

const test = require("node:test");
const assert = require("node:assert");
const codes = require("../../functions/codes");
const { evaluate } = require("./esp32_serial");

const TEST_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const BOOT = [
  "=== ESP32 iBeacon - donen sinif kodu ===",
  "Major: 203  (derslik)",
  "Sinif kodu testi (protokol test vektorleri): TAMAM",
  "UYARI: config.h'ta TEST anahtari var. Gelistirme icin uygun, gercek derslikte kullanma.",
  "DS3231 bulundu.",
  "Yayin basladi.",
];

function fmt(unix) {
  const iso = new Date(unix * 1000).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

/** Karttan gelmis gibi satirlar: 3 dilim, istenirse saat kaymasi ya da bozuk C. */
function capture({ startUnix = 1795528800, slots = 3, clockOffsetS = 0, boot = BOOT, corruptC = false } = {}) {
  const lines = boot.map((text) => ({ pcMs: startUnix * 1000, text }));
  for (let i = 0; i < slots; i++) {
    const kartUnix = startUnix + i * 30;
    const T = codes.slotOf(kartUnix);
    let C = codes.classCode(TEST_KEY, 203, T);
    if (corruptC && i === 1) C = (C + 1) % 65536;
    lines.push({ pcMs: (kartUnix - clockOffsetS) * 1000 + 150, text: `${fmt(kartUnix)} UTC | derslik 203 | dilim T=${T} | sinif kodu C=${C}` });
  }
  return lines;
}

test("dogru cikti GECTI (test anahtariyla C karsilastirilir)", () => {
  const r = evaluate(capture());
  assert.strictEqual(r.status, "pass", JSON.stringify(r.checks.filter((c) => !c.ok)));
  assert.ok(r.checks.some((c) => c.name.includes("= codes.js C=")));
});

test("C codes.js'ten farkliysa KALDI", () => {
  assert.strictEqual(evaluate(capture({ corruptC: true })).status, "fail");
});

test("kart saati 1 dilimden fazla kaymissa KALDI, birkac saniye kayma GECTI", () => {
  assert.strictEqual(evaluate(capture({ clockOffsetS: 95 })).status, "fail");
  assert.strictEqual(evaluate(capture({ clockOffsetS: 3 })).status, "pass");
});

test("gercek anahtarla: C karsilastirilmaz ama diger kontroller yapilir", () => {
  const boot = BOOT.filter((l) => !l.startsWith("UYARI"));
  const r = evaluate(capture({ boot }));
  assert.strictEqual(r.status, "pass");
  assert.ok(!r.checks.some((c) => c.name.includes("= codes.js C=")));
  assert.ok(r.notes.some((n) => n.includes("karsilastirilamadi")));
});

test("oz-test HATA ve saat ayarsiz KALDI", () => {
  const bad = evaluate([{ pcMs: 1, text: "Sinif kodu testi: HATA - ESP32 sunucuyla ayni kodu uretmiyor, yayin yapilmayacak" }]);
  assert.strictEqual(bad.status, "fail");
  const noClock = evaluate([...BOOT.map((text) => ({ pcMs: 1, text })),
    { pcMs: 2, text: "HATA: Saat okunamadi ya da ayarli degil; yayin yapilmiyor. set_time.ps1 ile ayarla." }]);
  assert.strictEqual(noClock.status, "fail");
});

test("tanidik cikti yoksa ATLANDI (kartta baska program)", () => {
  assert.strictEqual(evaluate([{ pcMs: 1, text: "rst:0x1 (POWERON_RESET)" }]).status, "skip");
  assert.strictEqual(evaluate([]).status, "skip");
});
