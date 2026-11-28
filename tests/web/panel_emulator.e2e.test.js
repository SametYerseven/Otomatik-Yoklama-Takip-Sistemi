// WEB PANELI UCTAN UCA - EMULATOR (asama 4): sunucu + panel zinciri gercek tarayicida.
//   functions/test/emulator_demo.js (3 sahte telefon, 30 sn'de bir checkIn) alt surec olarak calisir,
//   panel /?emulator=1 ile Emulator'a baglanir, ogretmen girisi yapilir, derslik 203'te yoklama baslar.
// Canli Firebase'e DOKUNMAZ: web/config.js okunmaz (sahte ayar), dis istekler tarayicida engellenir.
// Sure: ~1,5 dk. Calistirma (proje kokunde, Java gerekir):
//   firebase emulators:exec --only auth,database,functions "node --test tests/web/panel_emulator.e2e.test.js"

const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { spawn } = require("child_process");
const h = require("./panel_helpers");
const emu = require("../lib/emulator");
const { ROOT } = require("../lib/protocol_doc");

const STUDENTS = ["232800001", "232800002", "232800003"];
let srv;
let b;
let demo;
let demoOut = "";
let creds;
let skip = false;

function waitFor(predicate, ms, what) {
  const until = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const v = await predicate();
        if (v) return resolve(v);
      } catch { /* tekrar dene */ }
      if (Date.now() > until) return reject(new Error(`Zaman asimi: ${what}`));
      setTimeout(tick, 500);
    };
    tick();
  });
}

test.before(async () => {
  const r = await emu.running();
  if (!r.auth || !r.database || !r.functions) { skip = "Emulator calismiyor"; return; }
  srv = await h.startServer();
  b = await h.openBrowser();
  if (b.skip) { skip = b.skip; return; }
  await b.context.clock.install();   // saat normal akar; 150 sn testi icin sonra ileri alinir

  // Onceki calismalardan kalan Presence/System temizlensin
  await emu.dbPatch("", { "Presence/203": null, "System/203": null });
  demo = spawn(process.execPath, [path.join(ROOT, "functions", "test", "emulator_demo.js")], { cwd: ROOT });
  demo.stdout.on("data", (d) => { demoOut += d; });
  demo.stderr.on("data", (d) => { demoOut += d; });
  await waitFor(() => /Emulator hazir/.test(demoOut), 30000, "emulator_demo.js hazir");
  const m = demoOut.match(/Ogretmen girisi: (\S+) \/ (\S+)/);
  creds = { email: m[1], password: m[2] };
});

test.after(async () => {
  if (demo) demo.kill();
  if (b && b.browser) await b.browser.close();
  if (srv) srv.server.close();
});
const t = (name, fn) => test(name, async (ctx) => { if (skip) return ctx.skip(skip); await fn(ctx); });

t("panel ?emulator=1 ile acilir ve kirmizi EMULATOR etiketi gorunur", async () => {
  await b.page.goto(`${srv.base}/?emulator=1`, { waitUntil: "load", timeout: 30000 });
  await b.page.waitForSelector("text=EMULATOR: canlı veritabanı değil");
  assert.match(await b.page.title(), /^\[EMULATOR\]/);
});

t("yanlis sifreyle giris reddedilir, dogru ogretmen girisi paneli acar", async () => {
  await b.page.fill("#login-email", creds.email);
  await b.page.fill("#login-password", "yanlis-sifre");
  await b.page.click('#form-login button[type="submit"]');
  await b.page.waitForSelector("text=E-posta veya şifre hatalı!", { timeout: 15000 });
  assert.ok(await b.page.isVisible("#screen-login"));
  await b.page.fill("#login-password", creds.password);
  await b.page.click('#form-login button[type="submit"]');
  await b.page.waitForSelector("#screen-main:not(.hidden)", { timeout: 15000 });
});

t("yoklama baslar: 3 sahte telefon checkIn ile 'Sinifta' gorunur (en fazla ~40 sn)", async () => {
  await h.startLesson(b.page, "SE 3114", 203);
  assert.strictEqual((await emu.dbGet("System/203")).status, "ACTIVE");
  await waitFor(async () => {
    const s = await h.cardStates(b.page);
    return STUDENTS.every((no) => s[no] === "in");
  }, 45000, "3 ogrenci Sinifta");
  const presence = await emu.dbGet("Presence/203");
  for (const no of STUDENTS) {
    assert.strictEqual(presence[no].status, "IN_CLASS");
    assert.strictEqual(typeof presence[no].lastSeen, "number");
    assert.strictEqual(typeof presence[no].lastSlot, "number");
    assert.ok(presence[no].rssi <= -60 && presence[no].rssi >= -75);
  }
});

t("150 sn kurali: tarayici saati 200 sn ileri -> 3'u de 'Ayrildi'; geri alinca tekrar 'Sinifta'", async () => {
  // "Ayrildi" = once sinifta orneklenmis (checkedIn) ama artik sinifta degil. Panel 20 sn'de bir
  // ornekler; ilk ornekleme gecmeden saat ileri alinirsa ogrenci "Gelmedi" sayilir (beklenen davranis).
  await waitFor(() => b.page.evaluate((nos) => nos.every((no) => state.checkedIn[no]), STUDENTS), 30000, "ilk ornekleme");
  // Panel Store.serverNow() = Date.now() + sunucu farki kullanir; tarayici saatini ileri almak
  // "son sinyalden bu yana 200+ sn gecti" durumunu taklit eder (telefonlar gercek saatle yazmaya devam eder).
  await b.context.clock.setSystemTime(Date.now() + 200000);
  await waitFor(async () => {
    const s = await h.cardStates(b.page);
    return STUDENTS.every((no) => s[no] === "left");
  }, 35000, "3 ogrenci Ayrildi");
  await b.context.clock.setSystemTime(Date.now());
  await waitFor(async () => {
    const s = await h.cardStates(b.page);
    return STUDENTS.every((no) => s[no] === "in");
  }, 35000, "3 ogrenci tekrar Sinifta");
});

t("ders bitince Presence/203 ve System/203 silinir; sonraki checkIn no-session alir", async () => {
  b.page.once("dialog", (d) => d.accept());
  await b.page.click("#btn-take-exit");
  await b.page.waitForFunction(() => state.lessonStatus === "CHECKOUT_OPEN");
  b.page.once("dialog", (d) => d.accept());
  await b.page.click("#btn-end-class");
  await b.page.waitForFunction(() => state.lessonStatus === "IDLE");
  await waitFor(async () => (await emu.dbGet("System/203")) === null, 10000, "System silindi");
  assert.strictEqual(await emu.dbGet("Presence/203"), null);
  const before = demoOut.length;
  await waitFor(() => /no-session/.test(demoOut.slice(before)), 40000, "telefonlar no-session aliyor");
});

t("tarayicida JS hatasi yok, canli Firebase'e istek yapilmadi", async () => {
  // Yanlis sifre denemesinin kendi konsol hatasi beklenir; digerleri olmamali
  const unexpected = b.errors.filter((e) => !/Giris hatasi|INVALID_LOGIN_CREDENTIALS|auth\/|400/.test(e));
  assert.deepStrictEqual(unexpected, []);
  assert.deepStrictEqual(b.blocked.filter((u) => /firebaseio|firebasedatabase|identitytoolkit|securetoken/.test(u)), []);
});
