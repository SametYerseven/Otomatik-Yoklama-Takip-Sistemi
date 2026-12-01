// Emulator gerektiren testleri TEK Emulator oturumunda sirayla calistirir (run_all_tests.ps1 cagirir).
// Her adimin sonucu tests/.tmp/emulator_results.json'a yazilir.
//   firebase emulators:exec --only auth,database,functions "node tests/run_emulator_suite.js"
// --skip-load: yuk testini atla  --skip-browser: Playwright testini atla

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const node = process.execPath;
const args = process.argv.slice(2);
// --phones N: yuk testindeki telefon sayisi (varsayilan 50; yavas bilgisayarda 20)
const phones = args.includes("--phones") ? String(Number(args[args.indexOf("--phones") + 1]) || 50) : "50";

const steps = [
  { name: "Emulator: emulator_smoke.js (mevcut uctan uca)", cmd: [node, "functions/test/emulator_smoke.js"] },
  { name: "Emulator: checkIn saldiri testleri", cmd: [node, "--test", "tests/server/checkin_emulator.test.js"] },
  { name: "Emulator: veritabani kurallari", cmd: [node, "--test", "tests/rules/database_rules.test.js"] },
  { name: "Emulator: panel ?emulator=1 (Playwright)", cmd: [node, "--test", "tests/web/panel_emulator.e2e.test.js"], skip: args.includes("--skip-browser") },
  { name: "Emulator: yuk testi (50 telefon)", cmd: [node, "tests/load/load_checkin.js", "--phones", phones], skip: args.includes("--skip-load") },
];

/**
 * node --test ozetinden pass / fail / skipped sayilarini okur. Bicim bilgisayara gore degisiyor:
 * spec raporu "ℹ pass 8", TAP raporu "# pass 8"; Windows kod sayfasi "ℹ"yi bozabiliyor ("â„¹").
 * 2026-12-01 Talha'nin bilgisayarinda sadece "ℹ" aranip sayilar 0 okundu: tablo bos kaldi ve
 * hepsi atlanan adim GECTI gorundu. Satir basindaki en fazla 3 isaret ne olursa olsun kabul edilir.
 */
function counts(out) {
  const n = (k) => Number((out.match(new RegExp(`^\\S{0,3}\\s*${k} (\\d+)\\s*$`, "m")) || [])[1] || 0);
  return { pass: n("pass"), fail: n("fail"), skipped: n("skipped") };
}

const results = [];
for (const s of steps) {
  if (s.skip) {
    results.push({ name: s.name, status: "skip", note: "istenerek atlandi" });
    continue;
  }
  console.log(`\n===== ${s.name} =====`);
  const t0 = Date.now();
  const r = spawnSync(s.cmd[0], s.cmd.slice(1), { cwd: ROOT, encoding: "utf8", env: process.env, timeout: 15 * 60 * 1000 });
  const out = (r.stdout || "") + (r.stderr || "");
  process.stdout.write(out);
  const c = counts(out);
  let status = r.status === 0 ? "pass" : r.status === 77 ? "skip" : "fail";
  if (status === "pass" && c.pass === 0 && c.skipped > 0) status = "skip";
  // Kalan testlerin adi: spec "✖ ad (12ms)" ya da TAP "not ok 3 - ad"
  const failing = [...out.matchAll(/^(?:✖ (.+?) \(\d|not ok \d+ - (.+))/gm)]
    .map((m) => (m[1] || m[2]).trim()).filter((v, i, a) => a.indexOf(v) === i);
  let note;
  if (/emulator_smoke/.test(s.cmd.join(" "))) note = `${(out.match(/^TAMAM/gm) || []).length} kontrol TAMAM, ${(out.match(/^HATA/gm) || []).length} HATA`;
  if (/load_checkin/.test(s.cmd.join(" "))) {
    try {
      const rep = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", ".tmp", "load_report.json"), "utf8"));
      const warm = rep.report.find((x) => /isinmis/.test(x.name));
      note = `${rep.phones} telefon x ${rep.report.length} tur, sorun ${rep.problems.length}; isinmis medyan ${warm.times.median} ms, p95 ${warm.times.p95} ms`;
    } catch { /* rapor yok */ }
  }
  results.push({ name: s.name, status, seconds: Math.round((Date.now() - t0) / 1000), ...c, failing, note });
}

fs.mkdirSync(path.join(ROOT, "tests", ".tmp"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "tests", ".tmp", "emulator_results.json"), JSON.stringify(results, null, 2));
process.exit(results.some((r) => r.status === "fail") ? 1 : 0);
