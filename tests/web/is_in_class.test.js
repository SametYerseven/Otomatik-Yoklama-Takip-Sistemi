// WEB PANELI BIRIM TESTI (asama 4): web/app.js'teki GERCEK isInClass / lastSeenSeconds fonksiyonlari
// ve 150 sn kurali (docs/protocol.md bolum 7). app.js tarayici dosyasi oldugu icin degistirilmeden,
// fonksiyonlarin metni dosyadan kesilip Node'un vm modulunde sahte state/Store ile calistirilir.
// Calistirma (proje kokunde): node --test tests/web/is_in_class.test.js

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { ROOT } = require("../lib/protocol_doc");

const APP = fs.readFileSync(path.join(ROOT, "web", "app.js"), "utf8");

/** "function ad(" ile baslayan fonksiyonun tamamini (suslu parantezleri sayarak) keser. */
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`app.js'te ${name} bulunamadi`);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`${name} kapanmiyor`);
}
function extractConst(source, name) {
  const m = source.match(new RegExp(`const ${name} = [^;]+;`));
  if (!m) throw new Error(`app.js'te ${name} bulunamadi`);
  return m[0];
}

/** Panelin hesap fonksiyonlari, verilen sunucu saati ve presence ile. */
function panel({ serverNow, presence }) {
  const ctx = { state: { presence }, Store: { serverNow: () => serverNow } };
  vm.createContext(ctx);
  vm.runInContext([
    extractConst(APP, "LAST_SEEN_LIMIT_MS"),
    extractFunction(APP, "isInClass"),
    extractFunction(APP, "lastSeenSeconds"),
    "this.isInClass = isInClass; this.lastSeenSeconds = lastSeenSeconds; this.LIMIT = LAST_SEEN_LIMIT_MS;",
  ].join("\n"), ctx);
  return ctx;
}

const NOW = 1795528800000;

test("siniri 150 sn: tam 150 000 ms sinifta, 150 001 ms degil", () => {
  const p = panel({ serverNow: NOW, presence: {
    a: { status: "IN_CLASS", lastSeen: NOW - 150000 },
    b: { status: "IN_CLASS", lastSeen: NOW - 150001 },
    c: { status: "IN_CLASS", lastSeen: NOW },
    d: { status: "IN_CLASS", lastSeen: NOW - 60000 },   // telefon 60 sn'de bir gonderir
  } });
  assert.strictEqual(p.LIMIT, 150000);
  assert.strictEqual(p.isInClass("a"), true);
  assert.strictEqual(p.isInClass("b"), false);
  assert.strictEqual(p.isInClass("c"), true);
  assert.strictEqual(p.isInClass("d"), true);
});

test("iki gonderim kacirilsa bile (2 x 60 sn) ogrenci dusmez; ucuncude duser", () => {
  const p = panel({ serverNow: NOW, presence: {
    twoMissed: { status: "IN_CLASS", lastSeen: NOW - 120000 - 5000 },
    threeMissed: { status: "IN_CLASS", lastSeen: NOW - 180000 },
  } });
  assert.strictEqual(p.isInClass("twoMissed"), true);
  assert.strictEqual(p.isInClass("threeMissed"), false);
});

test("sure Firebase SUNUCU saatiyle olculur (bilgisayar saati kaymis olsa da)", () => {
  // Bilgisayar saati 1 saat geride olsa bile Store.serverNow dogru: sonuc ona gore
  const p = panel({ serverNow: NOW, presence: { a: { status: "IN_CLASS", lastSeen: NOW - 10000 } } });
  assert.strictEqual(p.isInClass("a"), true);
  assert.strictEqual(p.lastSeenSeconds("a"), 10);
  assert.ok(extractFunction(APP, "isInClass").includes("Store.serverNow()"), "isInClass Date.now() degil serverNow kullanmali");
});

test("elle eklenen (manual) kayit sure dolmasindan etkilenmez; lastSeen'i olmasa da sinifta", () => {
  const p = panel({ serverNow: NOW, presence: {
    m1: { status: "IN_CLASS", manual: true },
    m2: { status: "IN_CLASS", manual: true, lastSeen: NOW - 3600000 },
  } });
  assert.strictEqual(p.isInClass("m1"), true);
  assert.strictEqual(p.isInClass("m2"), true);
  assert.strictEqual(p.lastSeenSeconds("m1"), null);
});

test("lastSeen'i olmayan, sayi olmayan ya da status IN_CLASS olmayan kayit sinifta degil", () => {
  const p = panel({ serverNow: NOW, presence: {
    noLast: { status: "IN_CLASS" },
    strLast: { status: "IN_CLASS", lastSeen: String(NOW) },
    left: { status: "LEFT", lastSeen: NOW },
    lower: { status: "in_class", lastSeen: NOW },
    legacy: { status: "IN_CLASS", mac: "AA:BB", leaveTime: 1 },   // eski GATT sistemi kaydi
    manualButNotIn: { status: "LEFT", manual: true },
  } });
  for (const no of ["noLast", "strLast", "left", "lower", "legacy", "manualButNotIn", "yok"]) {
    assert.strictEqual(p.isInClass(no), false, no);
  }
});

test("lastSeen gelecekte (telefon/sunucu farki) ise sinifta sayilir ve sure 0 gosterilir", () => {
  const p = panel({ serverNow: NOW, presence: { f: { status: "IN_CLASS", lastSeen: NOW + 5000 } } });
  assert.strictEqual(p.isInClass("f"), true);
  assert.strictEqual(p.lastSeenSeconds("f"), 0);
});

test("REGRESYON: demo modu 'phoneOff' ogrencisi 4 dk once susmus -> sinifta degil", () => {
  // web/app.js demo verisi: phoneOff ogrencinin lastSeen'i Date.now() - 4 * 60000
  assert.match(APP, /phoneOff \? Date\.now\(\) - 4 \* 60000/);
  const p = panel({ serverNow: NOW, presence: { off: { status: "IN_CLASS", lastSeen: NOW - 4 * 60000 } } });
  assert.strictEqual(p.isInClass("off"), false);
});
