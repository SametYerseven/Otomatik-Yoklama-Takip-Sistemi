// RSSI CSV SOZLESMESI: telefonun yazdigi CSV (Android RssiLogger.kt, iOS AppDelegate.swift) ile
// train.py'nin okudugu sutunlar ve Flutter ekranindaki konum adlari uyumlu mu? Kaynak duzeyinde
// (Flutter/Android SDK gerekmez). Calistirma (proje kokunde): node --test tests/contract/rssi_csv_format.test.js

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { ROOT } = require("../lib/protocol_doc");

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const KT = read("mobile", "android", "app", "src", "main", "kotlin", "com", "example", "attendance_system", "RssiLogger.kt");
const SWIFT = read("mobile", "ios", "Runner", "AppDelegate.swift");
const TRAIN = read("ml", "ml_pipeline", "ml_pipeline", "train.py");
const DART = read("mobile", "lib", "screens", "data_collection_screen.dart");

const trainColumns = () => TRAIN.match(/COLUMNS = \[([^\]]+)\]/)[1].split(",").map((s) => s.trim().replace(/"/g, ""));

test("Android basligi = iOS basligi = train.py COLUMNS", () => {
  const kt = KT.match(/HEADER = "([^"]+)"/)[1].split(",");
  const swift = SWIFT.match(/static let header = "([^"]+)"/)[1].split(",");
  assert.deepStrictEqual(kt, trainColumns());
  assert.deepStrictEqual(swift, trainColumns());
});

test("Android satir sablonu basliktaki sirayla 8 alan yaziyor", () => {
  const row = KT.match(/w\.write\("(\$time,[^"]+)"\)/)[1].split(",");
  assert.deepStrictEqual(row, ["$time", "android", "$phoneModel", "${b.id2.toInt()}", "${b.rssi}", "$label", "$location", "$carry"]);
});

test("Android zaman bicimi ISO 8601 UTC (train.py parse_time okuyabilir)", () => {
  assert.ok(KT.includes(`SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)`));
  assert.ok(KT.includes(`TimeZone.getTimeZone("UTC")`));
});

test("Flutter konum/tasima adlari Kotlin SAFE_TEXT kuralina uyuyor (kapi ekleriyle birlikte)", () => {
  const safe = new RegExp(KT.match(/SAFE_TEXT = Regex\("([^"]+)"\)/)[1].replace(/\\\\/g, "\\"));
  const places = [...DART.matchAll(/_Place\('([^']+)', '[^']+', ([01])\)/g)].map((m) => ({ id: m[1], label: Number(m[2]) }));
  const carries = [...DART.match(/const _carries = \{([^}]+)\}/)[1].matchAll(/'([a-z_]+)':/g)].map((m) => m[1]);
  const doors = [...DART.match(/const _doors = \{([^}]+)\}/)[1].matchAll(/'([a-z_]*)':/g)].map((m) => m[1]);
  assert.ok(places.length >= 10 && carries.length === 4 && doors.length === 3, JSON.stringify({ places, carries, doors }));
  for (const p of places) for (const d of doors) {
    const loc = d ? `${p.id}_${d}` : p.id;
    assert.ok(safe.test(loc), `location reddedilirdi: ${loc}`);
  }
  for (const c of carries) assert.ok(safe.test(c), `carry reddedilirdi: ${c}`);
  // DEVELOPMENT.md olcum planindaki sinir konumlari var mi?
  assert.ok(places.some((p) => p.id === "door_inside" && p.label === 1));
  assert.ok(places.some((p) => p.id === "door_outside" && p.label === 0));
});
