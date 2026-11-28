// REGRESYON (asama 8): DEVELOPMENT.md'de kayitli gecmis hatalar ve mimari kurallar, tekrar olmasin diye.
// Cogu kaynak/ayar dosyasi kontrolu; Flutter/Android SDK gerekmez.
// Calistirma (proje kokunde): node --test tests/regression/guide_regressions.test.js

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execFileSync } = require("child_process");
const { ROOT } = require("../lib/protocol_doc");

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
const KOTLIN_MAIN = path.join(ROOT, "mobile", "android", "app", "src", "main", "kotlin", "com", "example", "attendance_system");
const KOTLIN_TEST = path.join(ROOT, "mobile", "android", "app", "src", "test", "kotlin", "com", "example", "attendance_system");
const ktFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".kt")).map((f) => path.join(dir, f)) : []);

/** Dize ve satir yorumlarini atarak Kotlin'deki "/*" ve "*\/" sayilarini sayar (Kotlin blok yorumlari ic ice gecer). */
function blockCommentBalance(src) {
  let opens = 0;
  let closes = 0;
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const two = src.slice(i, i + 2);
    if (depth === 0 && src.startsWith('"""', i)) { i = src.indexOf('"""', i + 3) + 2; continue; }
    if (depth === 0 && src[i] === '"') {
      i++;
      while (i < src.length && src[i] !== '"') { if (src[i] === "\\") i++; i++; }
      continue;
    }
    if (depth === 0 && two === "//") { i = src.indexOf("\n", i); if (i < 0) break; continue; }
    if (two === "/*") { opens++; depth++; i++; continue; }
    if (two === "*/" && depth > 0) { closes++; depth--; i++; continue; }
  }
  return { opens, closes, depth };
}

test("2026-11-28 (b77f823): Kotlin blok yorumlari kapali (yorum icinde '/*' derlemeyi bozuyordu)", () => {
  const files = [...ktFiles(KOTLIN_MAIN), ...ktFiles(KOTLIN_TEST)];
  assert.ok(files.length >= 6);
  for (const f of files) {
    const b = blockCommentBalance(fs.readFileSync(f, "utf8"));
    assert.strictEqual(b.depth, 0, `${path.basename(f)}: kapanmamis blok yorum (${b.opens} acilis, ${b.closes} kapanis)`);
  }
});

test("blok yorum sayaci gercekten yakaliyor (b77f823'teki hatanin ornegi)", () => {
  const bad = "/**\n * Dosyalar: rssi/*.csv\n */\nobject X";
  assert.notStrictEqual(blockCommentBalance(bad).depth, 0);
  assert.strictEqual(blockCommentBalance('val s = "/*"\n// /* satir\n/** ok */').depth, 0);
});

test("uygulama simgeleri git'te ve .gitignore disinda (eski '*.png' kurali 'ic_launcher not found' yaptiriyordu)", () => {
  const tracked = git("ls-files", "mobile/android/app/src/main/res").split("\n");
  for (const d of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) {
    assert.ok(tracked.includes(`mobile/android/app/src/main/res/mipmap-${d}/ic_launcher.png`), `${d} simgesi git'te yok`);
  }
  assert.ok(git("ls-files", "mobile/assets/images/cbu_logo.png").trim(), "cbu_logo.png git'te yok");
  assert.ok(!/^\*\.png\s*$/m.test(read(".gitignore")), ".gitignore'da genel *.png kurali var");
});

test("gizli dosyalar asla git'te degil (repo public)", () => {
  const all = git("ls-files").split("\n");
  for (const name of ["config.h", "config.js", "google-services.json", "firebase_credentials.json", "firebase_kimlik.json", "GoogleService-Info.plist"]) {
    assert.deepStrictEqual(all.filter((f) => path.basename(f) === name), [], `${name} git'te`);
  }
  for (const pattern of ["config.h", "config.js", "google-services.json", "firebase_credentials.json", "tests/node_modules/"]) {
    assert.ok(read(".gitignore").includes(pattern), `.gitignore'da ${pattern} yok`);
  }
});

test("commit mesajlarinda ortak yazar ya da imza satiri yok (ekip karari 2026-11-28)", () => {
  const log = git("log", "HEAD", "--format=%B");
  assert.ok(!/Co-Authored-By:/i.test(log), "Co-Authored-By satiri var");
  assert.ok(!/Generated with/i.test(log), "Generated with satiri var");
});

test("permission_handler 12.0.1'e sabit (13.x compileSdk 37 istiyor, AGP 9.1 desteklemiyor)", () => {
  assert.match(read("mobile", "pubspec.yaml"), /^\s*permission_handler:\s*12\.0\.1\s*$/m);
});

test("gradle.properties: kotlin.incremental=false (D:/C: surucu 'incremental caches' hatasi)", () => {
  assert.match(read("mobile", "android", "gradle.properties"), /^kotlin\.incremental=false\s*$/m);
});

test("Android 14+: BeaconService foregroundServiceType=location + tools:replace", () => {
  const m = read("mobile", "android", "app", "src", "main", "AndroidManifest.xml");
  assert.match(m, /android:foregroundServiceType="location"/);
  assert.match(m, /tools:replace="android:foregroundServiceType"/);
});

test("Firebase BoM 35.2.0 (FlutterFire ile ayni olmali) ve JUnit testlerinde Android sinifi yok", () => {
  assert.ok(read("mobile", "android", "app", "build.gradle.kts").includes('platform("com.google.firebase:firebase-bom:35.2.0")'));
  for (const f of ktFiles(KOTLIN_TEST)) {
    assert.ok(!/^import android\./m.test(fs.readFileSync(f, "utf8")), `${path.basename(f)} android.* kullaniyor (JUnit'te calismaz)`);
  }
});

test("Flutter giris akisi: authChanges bir kez olusturulan alan (getter degil); StreamBuilder dista", () => {
  const svc = read("mobile", "lib", "student_service.dart");
  assert.match(svc, /late final Stream<User\?> authChanges = _auth\.authStateChanges\(\);/);
  assert.ok(!/get authChanges/.test(svc), "authChanges getter olmus: her cagrida yeni akis, kayit formu kapanir");
  const gate = read("mobile", "lib", "auth_gate.dart");
  const sb = gate.indexOf("StreamBuilder<User?>(");
  const vlb = gate.indexOf("ValueListenableBuilder<bool>(");
  assert.ok(sb > 0 && vlb > sb, "AuthGate'te StreamBuilder dista, ValueListenableBuilder icte olmali");
});

test("platform kanalindan gelen listeler kopyalaniyor (sabit uzunluk hatasi)", () => {
  assert.ok(read("mobile", "lib", "beacon_controller.dart").includes("history = List<String>.from(list);"));
  assert.ok(read("mobile", "lib", "screens", "data_collection_screen.dart").includes("list.map((e) => Map<String, dynamic>.from(e as Map)).toList()"));
});

test("iBeacon parser duzeni DEVELOPMENT.md ile ayni", () => {
  const app = read("mobile", "android", "app", "src", "main", "kotlin", "com", "example", "attendance_system", "BeaconApp.kt");
  const guide = read("DEVELOPMENT.md");
  const layout = app.match(/IBEACON_LAYOUT = "([^"]+)"/)[1];
  assert.strictEqual(layout, "m:2-3=0215,i:4-19,i:20-21,i:22-23,p:24-24");
  assert.ok(guide.includes(layout));
});

test("ESP32 mimarisi: baglantisiz yayin (NONCONN), paket elle kurulur, GATT/Wi-Fi/Firebase yok", () => {
  const ino = read("esp32", "beacon", "beacon.ino");
  assert.match(ino, /ADV_TYPE_NONCONN_IND/);
  assert.match(ino, /esp_ble_gap_config_adv_data_raw/);
  for (const banned of ["BLEServer", "createServer", "WiFi.begin", "Firebase.", "#include <WiFi.h>"]) {
    assert.ok(!ino.includes(banned), `beacon.ino '${banned}' iceriyor`);
  }
});

test("Cloud Functions maliyet kurali 1: sadece callable, veritabani tetikleyicisi yok; maxInstances ve bolge", () => {
  const idx = read("functions", "index.js");
  assert.match(idx, /onCall\(/);
  assert.ok(!/onValue(Written|Created|Updated|Deleted)|database\/|onWrite\(|onCreate\(/.test(idx.replace(/\/\/.*$/gm, "")), "tetikleyici fonksiyon var");
  assert.match(idx, /region: "europe-west1", maxInstances: 10/);
});

test("protokol degisikligi 2026-11-26: eski class-code/student-code nedenleri sunucuda yok", () => {
  const js = read("functions", "checkin.js").replace(/\/\/.*$/gm, "");
  assert.ok(!/"class-code"|"student-code"/.test(js));
  assert.ok(js.includes('"bad-code"'));
  assert.ok(!/\bmac\b/.test(js), "checkIn MAC adresi yazmamali (mimari karar 2)");
});

test("firebase.json: hosting config_example.js'i yayinlamaz, fonksiyonlara testler yuklenmez", () => {
  const fb = JSON.parse(read("firebase.json"));
  assert.ok(fb.hosting.ignore.includes("config_example.js"));
  assert.ok(fb.functions.ignore.includes("test"));
  assert.strictEqual(fb.database.rules, "firebase/database.rules.json");
  assert.ok(JSON.stringify(fb.hosting.headers).includes("no-cache"));
});

test("anonim giris hicbir yerde kullanilmiyor (2026-11-18'de kapatildi, tekrar acilmamali)", () => {
  for (const f of ["web/app.js", "mobile/lib/student_service.dart", "functions/index.js"]) {
    assert.ok(!/signInAnonymously|signUp\([^)]*""\s*,\s*""/.test(read(f)), `${f} anonim giris iceriyor`);
  }
});

test("panelin ?emulator=1 modu sadece localhost'ta (yayindaki sitede yok sayilir)", () => {
  const app = read("web", "app.js");
  const expr = app.match(/const EMULATOR = ([\s\S]+?);\r?\n/)[1];
  const evalFor = (hostname, search, demo = false) =>
    vm.runInNewContext(expr, { DEMO: demo, location: { hostname, search }, URLSearchParams });
  assert.strictEqual(evalFor("localhost", "?emulator=1"), true);
  assert.strictEqual(evalFor("127.0.0.1", "?emulator=1"), true);
  assert.strictEqual(evalFor("otomatik-yoklama-takip-sistemi.web.app", "?emulator=1"), false);
  assert.strictEqual(evalFor("localhost.evil.com", "?emulator=1"), false);
  assert.strictEqual(evalFor("localhost", ""), false);
  assert.strictEqual(evalFor("localhost", "?emulator=1", true), false, "demo modunda emulator kapali");
});

test("kurallar dosyasi gecerli JSON ve Asama 3 dugumleri kapali", () => {
  const rules = JSON.parse(read("firebase", "database.rules.json")).rules;
  for (const n of ["RoomSecrets", "CheckInFailures", "MLKomut", "MLSonuclar"]) {
    assert.deepStrictEqual(rules[n], { ".read": false, ".write": false }, n);
  }
  assert.strictEqual(rules.StudentSecrets.$uid[".read"], false);
});
