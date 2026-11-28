// SOZLESME TESTI (asama 1): docs/protocol.md bolum 11'deki test vektorleri uc tarafta ayni mi?
//   - Sunucu (functions/codes.js): degerleri gercekten hesaplar.
//   - ESP32 (beacon.ino) ve Kotlin (AttendanceCodeTest.kt): kaynak kodlarindaki oz-test /
//     birim testi sabitleri belgeyle ayni mi (biri degisip digeri unutulursa yakalar).
//     ESP32'nin hesabi ayrica esp32_host.test.js'te bilgisayarda derlenerek, gercek kartta
//     esp32_serial_check.ps1 ile denenir. Kotlin hesabi Talha'nin bilgisayarinda JUnit ile.
//   - cross_vectors.txt: codes.js'in urettigi rastgele vektorler; Kotlin ProtocolContractTest
//     ayni dosyayi okur. Dosya codes.js ile guncel olmali.
// Calistirma (proje kokunde): node --test tests/contract/protocol_contract.test.js

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const codes = require("../../functions/codes");
const { ROOT, vectors } = require("../lib/protocol_doc");
const cross = require("./cross_vectors");

const v = vectors();
const roomKey = Buffer.from(v.roomKeyBase64, "base64");
const studentKey = Buffer.from(v.studentKeyBase64, "base64");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

test("belgedeki anahtarlar 00..1f ve 20..3f", () => {
  assert.deepStrictEqual([...roomKey], Array.from({ length: 32 }, (_, i) => i));
  assert.deepStrictEqual([...studentKey], Array.from({ length: 32 }, (_, i) => 0x20 + i));
});

test("JS: T, msg_c, HMAC, C (T-1, T, T+1) belgeyle ayni", () => {
  assert.strictEqual(codes.slotOf(v.unix), v.T);
  assert.strictEqual(codes.classMessage(v.major, v.T).toString("hex"), v.msgCHex);
  const crypto = require("crypto");
  const h = crypto.createHmac("sha256", roomKey).update(codes.classMessage(v.major, v.T)).digest("hex");
  assert.strictEqual(h, v.hmacCHex);
  assert.strictEqual(codes.classCode(roomKey, v.major, v.T), v.C);
  assert.strictEqual(codes.classCode(roomKey, v.major, v.T - 1), v.cPrev);
  assert.strictEqual(codes.classCode(roomKey, v.major, v.T + 1), v.cNext);
  assert.strictEqual(v.C, parseInt(v.hmacCHex.slice(0, 4), 16), "C = HMAC'in ilk 2 bayti");
});

test("JS: msg_s ve S belgeyle ayni", () => {
  assert.strictEqual(codes.studentMessage(v.major, v.C).toString("hex"), v.msgSHex);
  const s = codes.studentCode(studentKey, v.major, v.C);
  assert.strictEqual(s.toString("hex"), v.sHex);
  assert.strictEqual(s.toString("base64"), v.sBase64);
  assert.strictEqual(v.sBase64.length, 44, "S base64 44 karakter");
});

test("ESP32 kaynagi: beacon.ino oz-testi belgedeki degerleri kullaniyor", () => {
  const ino = read("esp32", "beacon", "beacon.ino");
  const from = ino.indexOf("bool selfTest()");
  const selfTest = ino.slice(from, ino.indexOf("void startAdvertising()", from));
  assert.match(selfTest, new RegExp(`${v.unix}ULL`), "unix_saniye");
  assert.match(selfTest, new RegExp(`T == ${v.T}ULL`), "T");
  assert.match(selfTest, new RegExp(`c0 == ${v.C}\\b`), "C");
  assert.match(selfTest, new RegExp(`cPrev == ${v.cPrev}\\b`), "C(T-1)");
  assert.match(selfTest, new RegExp(`cNext == ${v.cNext}\\b`), "C(T+1)");
  assert.match(selfTest, new RegExp(`classCode\\(TEST_KEY, ${v.major},`), "major");
  // TEST_KEY dizisi 00..1f
  const keyBlock = ino.slice(ino.indexOf("TEST_KEY[32] = {"), ino.indexOf("};", ino.indexOf("TEST_KEY[32] = {")));
  const bytes = [...keyBlock.matchAll(/0x([0-9a-fA-F]{2})/g)].map((m) => parseInt(m[1], 16));
  assert.deepStrictEqual(bytes, [...roomKey]);
});

test("ESP32 kaynagi: config_example.h ve emulator_demo.js ayni test anahtarini kullaniyor", () => {
  const cfg = read("esp32", "beacon", "config_example.h");
  const block = cfg.slice(cfg.indexOf("ROOM_KEY[32] = {"));
  const bytes = [...block.slice(0, block.indexOf("};")).matchAll(/0x([0-9a-fA-F]{2})/g)].map((m) => parseInt(m[1], 16));
  assert.deepStrictEqual(bytes, [...roomKey]);
});

test("Kotlin kaynagi: AttendanceCodeTest.kt belgedeki msg_s ve S'yi bekliyor", () => {
  const kt = read("mobile", "android", "app", "src", "test", "kotlin", "com", "example", "attendance_system", "AttendanceCodeTest.kt");
  assert.ok(kt.includes(`"${v.msgSHex}"`), "msg_s hex");
  assert.ok(kt.includes(`"${v.sHex}"`), "S hex");
  assert.match(kt, new RegExp(`studentMessage\\(${v.major}, ${v.C}\\)`));
});

test("Sabitler: UUID her yerde ayni (ESP32, Kotlin, DEVELOPMENT.md)", () => {
  const uuid = "6f1d3b2a-8c4e-4a7f-9b21-5d3e8a9c0f47";
  const ino = read("esp32", "beacon", "beacon.ino");
  const block = ino.slice(ino.indexOf("BEACON_UUID[16] = {"), ino.indexOf("};", ino.indexOf("BEACON_UUID[16] = {")));
  const hex = [...block.matchAll(/0x([0-9a-fA-F]{2})/g)].map((m) => m[1].toLowerCase()).join("");
  assert.strictEqual(hex, uuid.replace(/-/g, ""));
  const beaconApp = read("mobile", "android", "app", "src", "main", "kotlin", "com", "example", "attendance_system", "BeaconApp.kt");
  assert.ok(beaconApp.toLowerCase().includes(uuid), "BeaconApp.kt UUID");
  assert.ok(read("DEVELOPMENT.md").includes(uuid));
});

test("Sabitler: 30 sn dilim ve 150 sn panel siniri", () => {
  assert.strictEqual(codes.SLOT_SECONDS, 30);
  assert.match(read("esp32", "beacon", "beacon.ino"), /SLOT_SECONDS\s*=\s*30;/);
  assert.match(read("web", "app.js"), /LAST_SEEN_LIMIT_MS = 150 \* 1000/);
});

test("cross_vectors.txt codes.js ile guncel (Kotlin ProtocolContractTest bu dosyayi okur)", () => {
  const onDisk = fs.readFileSync(cross.FILE, "utf8").replace(/\r\n/g, "\n");
  assert.strictEqual(onDisk, cross.generate(),
    "Dosya eski. Yeniden uretmek icin: node tests/contract/cross_vectors.js --write");
});
