// WEB PANELI UCTAN UCA - DEMO MODU (asama 4): gercek tarayicida (Playwright Chromium) /?demo=1.
// Demo modu Firebase'e baglanmaz; panelin ekranlarini, sayaclari ve 150 sn kuralini gosterir.
// Calistirma (proje kokunde): node --test tests/web/panel_demo.e2e.test.js

const test = require("node:test");
const assert = require("node:assert");
const h = require("./panel_helpers");

let srv;
let b;
let skip = false;

test.before(async () => {
  srv = await h.startServer();
  b = await h.openBrowser();
  if (b.skip) { skip = b.skip; return; }
  try {
    await b.page.goto(`${srv.base}/?demo=1`, { waitUntil: "load", timeout: 30000 });
    await b.page.waitForSelector("#screen-main:not(.hidden)", { timeout: 15000 });
  } catch (e) {
    skip = `Panel acilamadi (CDN'lere internet gerekli olabilir): ${e.message.split("\n")[0]}`;
  }
});
test.after(async () => {
  if (b && b.browser) await b.browser.close();
  if (srv) srv.server.close();
});
const t = (name, fn) => test(name, async (ctx) => { if (skip) return ctx.skip(skip); await fn(ctx); });

t("demo modu girissiz acilir, ogretmen adi ve 'Genel Bakis' gorunur", async () => {
  assert.strictEqual(await b.page.textContent("#page-title"), "Genel Bakış");
  assert.match(await b.page.textContent("#teacher-name-display"), /Osman Altay/);
  assert.ok(await b.page.isHidden("#screen-login"));
});

t("Derslerim: 5 ders karti, Yoklama baslat -> SE 3114 icin derslik 203 secili gelir", async () => {
  await b.page.click('.sidebar-nav a[data-view="courses"]');
  assert.strictEqual(await b.page.locator("#course-grid [data-course]").count(), 5);
  await b.page.click('#course-grid [data-course^="SE 3114"]');
  await b.page.waitForSelector("#modal-room-select:not(.hidden)");
  assert.strictEqual(await b.page.inputValue("#select-room"), "203");
  await b.page.click("#btn-cancel-room");
});

t("aktif yoklama: 13 Sinifta, 3 Ayrildi, 2 Gelmedi (demo senaryosu)", async () => {
  await h.startLesson(b.page, "SE 3114", 203);
  const stats = await h.sessionStats(b.page);
  assert.deepStrictEqual({ in: stats["Sınıfta"], left: stats["Ayrıldı"], absent: stats["Gelmedi"] }, { in: "13", left: "3", absent: "2" });
  const states = await h.cardStates(b.page);
  assert.strictEqual(Object.keys(states).length, 18);
});

t("150 sn kurali tarayicida: telefonu 4 dk once susan ogrenci (232801039) 'Ayrildi'", async () => {
  const states = await h.cardStates(b.page);
  assert.strictEqual(states["232801039"], "left");
  // Kaydi hala IN_CLASS: sadece lastSeen yuzunden dusuyor
  const p = await b.page.evaluate(() => ({ ...state.presence["232801039"], now: Store.serverNow() }));
  assert.strictEqual(p.status, "IN_CLASS");
  assert.ok(p.now - p.lastSeen > 150000);
  await b.page.click('#student-grid [data-student="232801039"]');
  await b.page.waitForSelector("#modal-student-detail:not(.hidden)");
  assert.match(await b.page.textContent("#student-detail-body"), /son sinyal 4 dk önce/);
  await b.page.click("#btn-close-detail");
});

t("tarayicidaki gercek isInClass: lastSeen 149 sn -> Sinifta, 151 sn -> Ayrildi", async () => {
  const r = await b.page.evaluate(() => {
    const no = "232801011";
    const saved = state.presence[no];
    const now = Store.serverNow();
    state.presence[no] = { status: "IN_CLASS", lastSeen: now - 149000 };
    const a = isInClass(no);
    state.presence[no] = { status: "IN_CLASS", lastSeen: now - 151000 };
    const c = isInClass(no);
    state.presence[no] = saved;
    return { a, c };
  });
  assert.deepStrictEqual(r, { a: true, c: false });
});

t("elle ekleme (Store.addManual): Gelmedi ogrenci (232801074) Sinifta + Manuel olur", async () => {
  await b.page.evaluate(() => Store.addManual(state.room, "232801074"));
  await b.page.waitForFunction(() => document.querySelector('#student-grid [data-student="232801074"]')?.classList.contains("st-in"));
  assert.match(await b.page.textContent('#student-grid [data-student="232801074"]'), /Manuel/);
});

t("cikis yoklamasi: Nihai VAR karti gorunur ve ders bitirilebilir", async () => {
  b.page.once("dialog", (d) => d.accept());
  await b.page.click("#btn-take-exit");
  await b.page.waitForFunction(() => state.lessonStatus === "CHECKOUT_OPEN");
  const stats = await h.sessionStats(b.page);
  assert.ok("Nihai VAR" in stats, JSON.stringify(stats));
  // ML "disarida" dedigi 232801067 cikista dusurulur
  assert.notStrictEqual((await h.cardStates(b.page))["232801067"], "in");
  b.page.once("dialog", (d) => d.accept());
  await b.page.click("#btn-end-class");
  await b.page.waitForFunction(() => state.lessonStatus === "IDLE");
});

t("sayfada JavaScript hatasi yok ve Firebase'e (canli) istek yapilmadi", async () => {
  assert.deepStrictEqual(b.errors, []);
  assert.deepStrictEqual(b.blocked.filter((u) => /firebase|googleapis\.com\/identitytoolkit|securetoken/.test(u)), []);
});
