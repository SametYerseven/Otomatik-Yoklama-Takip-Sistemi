// GERCEK ESP32 (asama 1): beacon.ino'nun Serial ciktisindaki T ve C degerlerini
// functions/codes.js ile karsilastirir. Ciktiyi esp32_serial_check.ps1 yakalar; bu dosya
// sadece okuyup karar verir (boylece kart olmadan da esp32_serial.test.js ile test edilir).
//
// Yakalama dosyasi: her satir "<bilgisayar zamani ms>\t<Serial satiri>"
// Cikis kodu: 0 = gecti, 1 = kaldi, 77 = atlandi (anlamli cikti yok)
//
// C sadece config.h'ta protokolun TEST anahtari varsa karsilastirilabilir (kart acilista
// "UYARI: config.h'ta TEST anahtari var" yazar). Gercek anahtar varsa config.h okunmaz;
// o zaman T'nin saatle uyumu, C'nin her dilimde degismesi ve kartin oz-testi kontrol edilir.

const fs = require("fs");
const codes = require("../../functions/codes");

const TEST_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const SLOT_LINE = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) UTC \| derslik (\d+) \| dilim T=(\d+) \| sinif kodu C=(\d+)/;

function parseCapture(text) {
  return text.split(/\r?\n/).filter(Boolean).map((l) => {
    const tab = l.indexOf("\t");
    return tab < 0 ? { pcMs: null, text: l.trim() } : { pcMs: Number(l.slice(0, tab)), text: l.slice(tab + 1).trim() };
  });
}

/** Satirlari degerlendirir: { status: "pass"|"fail"|"skip", checks: [{ ok, name, detail }], notes: [] } */
function evaluate(lines) {
  const checks = [];
  const notes = [];
  const check = (ok, name, detail = "") => checks.push({ ok, name, detail });

  const has = (s) => lines.some((l) => l.text.includes(s));
  const testKey = has("UYARI: config.h'ta TEST anahtari var");
  const slots = lines.map((l) => ({ ...l, m: l.text.match(SLOT_LINE) })).filter((l) => l.m).map((l) => ({
    pcMs: l.pcMs,
    timeText: l.m[1],
    major: Number(l.m[2]),
    T: Number(l.m[3]),
    C: Number(l.m[4]),
  }));

  if (has("Sinif kodu testi: HATA")) check(false, "kart oz-testi", "ESP32 protokol vektorlerini uretemiyor");
  else if (has("Sinif kodu testi (protokol test vektorleri): TAMAM")) check(true, "kart oz-testi (protokol vektorleri, gercek mbedtls)");
  else notes.push("Acilis oz-testi satiri gorulmedi (kart yeniden baslamamis olabilir).");

  if (has("HATA: DS3231 bulunamadi")) check(false, "DS3231 bagli", "Kablolar: VCC->3V3, GND->GND, SDA->D21, SCL->D22");
  if (has("HATA: Saat okunamadi ya da ayarli degil")) {
    check(false, "saat ayarli", "powershell -ExecutionPolicy Bypass -File esp32\\rtc_test\\set_time.ps1 -Port COM4");
  }

  if (slots.length === 0) {
    if (checks.length === 0) return { status: "skip", checks, notes: [...notes, "beacon.ino ciktisi bulunamadi (kartta baska program olabilir)."], testKey };
    return { status: "fail", checks, notes: [...notes, "Hic dilim satiri yok: kart yayin yapmiyor."], testKey };
  }

  for (const s of slots) {
    const unix = Date.parse(`${s.timeText.replace(" ", "T")}Z`) / 1000;
    check(codes.slotOf(unix) === s.T, `T=${s.T} kartin kendi saatiyle tutarli`, `${s.timeText} -> ${codes.slotOf(unix)}`);
    if (s.pcMs) {
      const diffSlots = s.T - codes.slotOf(s.pcMs / 1000);
      const diffSec = Math.round(unix - s.pcMs / 1000);
      check(Math.abs(diffSlots) <= 1, `T=${s.T} bilgisayar saatine +-1 dilim icinde (fark ${diffSec} sn)`,
        "Kartin saati kaymis: set_time.ps1 ile ayarla (sunucu sadece +-1 dilim kabul eder)");
      if (Math.abs(diffSec) > 5) notes.push(`Kart saati bilgisayardan ${diffSec} sn farkli (bilgisayar saati de kontrol edilmeli).`);
    }
    if (testKey) {
      const expected = codes.classCode(TEST_KEY, s.major, s.T);
      check(s.C === expected, `T=${s.T}: kartin C=${s.C} = codes.js C=${expected}`);
    }
  }
  if (!testKey) notes.push("config.h'ta gercek anahtar var: C degerleri codes.js ile karsilastirilamadi (config.h okunmaz).");

  for (let i = 1; i < slots.length; i++) {
    const a = slots[i - 1];
    const b = slots[i];
    check(b.T === a.T + 1, `dilim T=${a.T} -> ${b.T} sirayla ilerliyor`);
    check(b.C !== a.C || b.T === a.T, `C dilim degisince degisiyor (${a.C} -> ${b.C})`);
    // Ilk satir acilista dilimin ortasinda basilir; sonrakiler dilim basinda (beacon.ino 200 ms'de bir bakar)
    const sec = Number(b.timeText.slice(-2)) % 30;
    check(sec <= 1, `T=${b.T} dilim basinda yayinlandi (${b.timeText})`);
    if (i >= 2 && b.pcMs && a.pcMs) {
      const gap = (b.pcMs - a.pcMs) / 1000;
      check(gap > 28 && gap < 32, `dilim satirlari arasi ~30 sn (${gap.toFixed(1)} sn)`);
    }
  }
  const majors = new Set(slots.map((s) => s.major));
  check(majors.size === 1, `tek derslik numarasi (${[...majors].join(", ")})`);
  if (slots.length < 2) notes.push("Sadece 1 dilim satiri yakalandi; sure kisa olabilir.");

  return { status: checks.every((c) => c.ok) ? "pass" : "fail", checks, notes, testKey, slots };
}

function report(result) {
  for (const c of result.checks) console.log(`${c.ok ? "TAMAM" : "HATA "}  ${c.name}${c.ok || !c.detail ? "" : `  -> ${c.detail}`}`);
  for (const n of result.notes) console.log(`NOT    ${n}`);
  const word = { pass: "GECTI", fail: "KALDI", skip: "ATLANDI" }[result.status];
  console.log(`\nESP32 Serial kontrolu: ${word}`);
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file || !fs.existsSync(file)) {
    console.log("Kullanim: node tests/contract/esp32_serial.js <yakalama dosyasi>");
    process.exit(77);
  }
  const result = evaluate(parseCapture(fs.readFileSync(file, "utf8")));
  report(result);
  process.exit({ pass: 0, fail: 1, skip: 77 }[result.status]);
}

module.exports = { parseCapture, evaluate, SLOT_LINE };
