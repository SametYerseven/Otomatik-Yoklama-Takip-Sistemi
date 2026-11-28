// Playwright uctan uca testleri icin: web/ klasorunu yerelde sunan kucuk sunucu ve tarayici.
// - web/config.js OKUNMAZ: istek yakalanip Emulator icin sahte ayar verilir (gercek API anahtari yok).
// - Tarayicida localhost ve sayfanin CDN'leri (Firebase SDK, yazi tipi, ikon, SheetJS) disindaki
//   her istek ENGELLENIR; boylece test yanlislikla canli Firebase'e baglanamaz.

const http = require("http");
const fs = require("fs");
const path = require("path");
const { ROOT } = require("../lib/protocol_doc");

const WEB = path.join(ROOT, "web");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".png": "image/png" };
const CDN = ["www.gstatic.com", "fonts.googleapis.com", "fonts.gstatic.com", "cdnjs.cloudflare.com", "cdn.jsdelivr.net"];
// Sadece Emulator icin; gercek proje anahtari degil. databaseURL yalnizca ad alanini (ns) belirler.
const FAKE_CONFIG = `var firebaseConfig = {
  apiKey: "emulator-fake-api-key",
  authDomain: "localhost",
  databaseURL: "https://otomatik-yoklama-takip-sistemi-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "otomatik-yoklama-takip-sistemi",
  appId: "emulator"
};`;

let playwright = null;
try {
  playwright = require("playwright");
} catch { /* paket kurulu degil */ }

/** web/ klasorunu 127.0.0.1'de bos bir portta sunar. */
function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://x");
      if (url.pathname === "/config.js") {
        res.writeHead(200, { "Content-Type": TYPES[".js"] });
        return res.end(FAKE_CONFIG);
      }
      const file = path.normalize(path.join(WEB, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname)));
      if (!file.startsWith(WEB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404);
        return res.end("yok");
      }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://localhost:${server.address().port}` }));
  });
}

/** Chromium acar; dis istekleri engeller ve kaydeder. Tarayici yoksa null. */
async function openBrowser() {
  if (!playwright) return { skip: "playwright kurulu degil: cd tests; npm install" };
  let browser;
  try {
    browser = await playwright.chromium.launch({ headless: true });
  } catch (e) {
    return { skip: `Chromium acilamadi (npx playwright install chromium gerekebilir): ${e.message.split("\n")[0]}` };
  }
  const context = await browser.newContext({ locale: "tr-TR", viewport: { width: 1400, height: 900 } });
  const blocked = [];
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    const local = ["localhost", "127.0.0.1"].includes(u.hostname);
    if (local || CDN.includes(u.hostname)) return route.continue();
    blocked.push(u.href);
    return route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return { browser, context, page, blocked, errors };
}

/** Aktif yoklama ekranindaki istatistik kartlari: { "Sınıfta": 13, ... } */
async function sessionStats(page) {
  return page.$$eval("#session-stats .stat-card", (cards) =>
    Object.fromEntries(cards.map((c) => [c.querySelector(".label").textContent.trim(), c.querySelector(".value").textContent.trim()])));
}

/** Ogrenci kartlarinin durumu: { "232801011": "in" | "left" | "absent" } */
async function cardStates(page) {
  return page.$$eval("#student-grid .student-card", (cards) =>
    Object.fromEntries(cards.map((c) => [c.dataset.student, [...c.classList].find((x) => x.startsWith("st-")).slice(3)])));
}

/** Derslerim -> ders kartina tikla -> derslik sec -> Yoklamayi Baslat */
async function startLesson(page, courseCode, room) {
  await page.click('.sidebar-nav a[data-view="courses"]');
  await page.click(`#course-grid [data-course^="${courseCode}"]`);
  await page.waitForSelector("#modal-room-select:not(.hidden)");
  if (room) await page.selectOption("#select-room", String(room));
  await page.click("#btn-confirm-start");
  await page.waitForSelector("#view-attendance:not(.hidden)");
  await page.waitForSelector("#session-stats .stat-card");
}

module.exports = { startServer, openBrowser, sessionStats, cardStates, startLesson, FAKE_CONFIG };
