// YUK TESTI (asama 5): Emulator'da N sahte telefon (varsayilan 50) AYNI ANDA checkIn yapar.
// Hatalari ve sureleri raporlar; rapor tests/.tmp/load_report.json'a da yazilir.
// Canli Firebase'e DOKUNMAZ. Emulator tek bilgisayarda calistigi icin sureler gercek sunucuyu
// temsil etmez; amac ayni anda gelen isteklerde hata/yaris durumu olup olmadigini gormek.
// Calistirma (proje kokunde, Java gerekir):
//   firebase emulators:exec --only auth,database,functions "node tests/load/load_checkin.js"
//   node tests/load/load_checkin.js --phones 100     (Emulator zaten aciksa)
// Cikis kodu: 0 = beklenmeyen hata yok, 1 = hata var, 77 = Emulator yok

const fs = require("fs");
const path = require("path");
const codes = require("../../functions/codes");
const emu = require("../lib/emulator");
const { ROOT } = require("../lib/protocol_doc");

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const PHONES = arg("phones", 50);
const ROOM = 203;
const ROOM_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i));

function stats(ms) {
  const s = [...ms].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, min: s[0], median: q(0.5), p95: q(0.95), max: s.at(-1), avg: Math.round(s.reduce((a, b) => a + b, 0) / s.length) };
}

/** Tum telefonlar ayni anda: [{ ms, result | error }] */
async function burst(phones, makeBody) {
  return Promise.all(phones.map(async (p, i) => {
    const t0 = performance.now();
    const slotStart = codes.slotOf(Date.now() / 1000);
    const r = await emu.callCheckIn(p.idToken, makeBody(p, i)).catch((e) => ({ error: `istek hatasi: ${e.message}` }));
    return { ms: Math.round(performance.now() - t0), ...r, no: p.no, slotStart, slotEnd: codes.slotOf(Date.now() / 1000) };
  }));
}

function summarize(name, rows, expected) {
  const counts = {};
  for (const r of rows) {
    const k = r.result || r.error;
    counts[k] = (counts[k] || 0) + 1;
  }
  const unexpected = rows.filter((r) => !expected(r));
  return { name, counts, times: stats(rows.map((r) => r.ms)), unexpected: unexpected.map((r) => ({ no: r.no, got: r.result || r.error })) };
}

async function main() {
  const r = await emu.running();
  if (!r.auth || !r.database || !r.functions) {
    console.log("ATLANDI: Emulator calismiyor. firebase emulators:exec ile calistirin.");
    process.exit(77);
  }

  console.log(`Hazirlik: ${PHONES} ogrenci hesabi (Auth Emulator)...`);
  const phones = [];
  for (let i = 0; i < PHONES; i++) {
    const acc = await emu.account(`load${i}@load.test`);
    phones.push({ uid: acc.localId, idToken: acc.idToken, no: String(232870000 + i), key: Buffer.alloc(32, (i * 37 + 11) % 256) });
  }
  const seed = {
    [`RoomSecrets/${ROOM}`]: { key: ROOM_KEY.toString("base64"), createdAt: 1 },
    [`System/${ROOM}`]: { status: "ACTIVE", course: "YUK TESTI" },
    [`Presence/${ROOM}`]: null,
  };
  for (const p of phones) {
    seed[`StudentAccounts/${p.uid}`] = { studentNo: p.no, name: `Yuk ${p.no}`, email: `${p.no}@load.test`, createdAt: 1 };
    seed[`StudentNumbers/${p.no}`] = p.uid;
    seed[`StudentSecrets/${p.uid}`] = { key: p.key.toString("base64"), createdAt: 1 };
    seed[`CheckInFailures/${p.uid}`] = null;
  }
  await emu.dbPatch("", seed);

  // Dilim sinirina denk gelmesin: dilimin ilk 20 sn'sinde basla
  const into = (Date.now() / 1000) % 30;
  if (into > 20) await new Promise((res) => setTimeout(res, (31 - into) * 1000));

  // Isinma: fonksiyonun ilk (soguk) calismasi sureleri bozmasin
  await emu.callCheckIn(phones[0].idToken, { room: ROOM, classCode: 0, studentCode: "A".repeat(43) + "=", rssi: -60 });
  await emu.dbPatch("", { [`CheckInFailures/${phones[0].uid}`]: null });

  const s1 = codes.slotOf(Date.now() / 1000);   // 1. ve 2. turun kodu bu dilimin kodu
  const c = codes.classCode(ROOM_KEY, ROOM, s1);
  const good = (p) => ({ room: ROOM, classCode: c, studentCode: codes.studentCode(p.key, ROOM, c).toString("base64"), rssi: -60 - (p.no % 20) });
  const report = [];

  console.log(`1) ${PHONES} telefon ayni anda, dogru kod`);
  report.push(summarize("dogru kod (soguk)", await burst(phones, good), (x) => x.result === "ok"));

  // Beklenen sonuclar protokolden, istegin gonderildigi ANDAKI dilime gore hesaplanir: 1. tur
  // (soguk baslangic) bazen bir dilimden uzun surer; o zaman ayni istegin tekrari artik "duplicate"
  // degil, suresi gecmis kod oldugu icin "bad-code" almalidir (sunucu sadece +-1 dilim kabul eder).
  const expiredAt = (x) => x.slotStart - s1 > 1 && x.slotEnd - s1 > 1;
  const validAt = (x) => x.slotStart - s1 <= 1 && x.slotEnd - s1 <= 1;

  console.log(`2) ${PHONES} telefon ayni anda, ayni istek tekrar (replay)`);
  const replay = await burst(phones, good);
  report.push(summarize("ayni istek tekrar", replay, (x) =>
    (validAt(x) && x.result === "duplicate") || (expiredAt(x) && x.error === "PERMISSION_DENIED:bad-code") ||
    (!validAt(x) && !expiredAt(x) && (x.result === "duplicate" || x.error === "PERMISSION_DENIED:bad-code"))));

  console.log(`3) ${PHONES} telefon ayni anda, guncel kod, her 5. telefon yanlis kod`);
  const before3 = (await emu.dbGet(`Presence/${ROOM}`)) || {};
  const s3 = codes.slotOf(Date.now() / 1000);
  const c3 = codes.classCode(ROOM_KEY, ROOM, s3);
  const good3 = (p) => ({ ...good(p), classCode: c3, studentCode: codes.studentCode(p.key, ROOM, c3).toString("base64") });
  const mixed = await burst(phones, (p, i) => (i % 5 === 0 ? { ...good3(p), classCode: (c3 + 1) % 65536 } : good3(p)));
  report.push(summarize("karisik (her 5. yanlis)", mixed, (x) => {
    if (Number(x.no) % 5 === 0) return x.error === "PERMISSION_DENIED:bad-code";
    const last = before3[x.no] ? before3[x.no].lastSlot : -1;
    return x.result === (s3 > last ? "ok" : "duplicate");
  }));
  // Yanlis kod gonderenlerin beklenen hatali deneme sayaci: 3. tur + 2. turda bad-code aldiysa 1
  const expectedFailures = new Map(phones.filter((_, i) => i % 5 === 0).map((p) => {
    const r2 = replay.find((x) => x.no === p.no);
    return [p.no, 1 + (r2 && r2.error === "PERMISSION_DENIED:bad-code" ? 1 : 0)];
  }));

  // 1. turun sureleri Emulator'in her eszamanli istek icin yeni fonksiyon isci sureci baslatmasini
  // (soguk baslangic) icerir. Isciler isinmisken yazma suresini olcmek icin bir sonraki dilimde tekrar.
  const nextSlot = (codes.slotOf(Date.now() / 1000) + 1) * 30000;
  console.log(`4) sonraki dilim bekleniyor (${Math.ceil((nextSlot - Date.now()) / 1000)} sn), ${PHONES} telefon ayni anda, isinmis`);
  await new Promise((res) => setTimeout(res, nextSlot - Date.now() + 1000));
  const c2 = codes.classCode(ROOM_KEY, ROOM, codes.slotOf(Date.now() / 1000));
  const good2 = (p) => ({ ...good(p), classCode: c2, studentCode: codes.studentCode(p.key, ROOM, c2).toString("base64") });
  report.push(summarize("dogru kod, isinmis", await burst(phones, good2), (x) => x.result === "ok"));

  // Veritabani tutarliligi: her ogrenci tam bir kez, dogru alanlarla
  const presence = (await emu.dbGet(`Presence/${ROOM}`)) || {};
  const missing = phones.filter((p) => !presence[p.no] || presence[p.no].status !== "IN_CLASS");
  const today = new Date().toISOString().slice(0, 10);
  const badPhones = phones.filter((_, i) => i % 5 === 0);
  const failures = await Promise.all(badPhones.map((p) => emu.dbGet(`CheckInFailures/${p.uid}/${today}`)));
  const wrongCounters = badPhones.filter((p, i) => failures[i] !== expectedFailures.get(p.no))
    .map((p) => `${p.no}: ${failures[badPhones.indexOf(p)]} (beklenen ${expectedFailures.get(p.no)})`);
  const consistency = {
    presenceRecords: Object.keys(presence).length,
    missing: missing.map((p) => p.no),
    failureCounters: failures,
  };

  console.log("");
  console.log("Senaryo                    ok/dup/hata                        min  medyan  p95   max  (ms)");
  for (const s of report) {
    const counts = Object.entries(s.counts).map(([k, v]) => `${k}:${v}`).join(" ");
    const tm = s.times;
    console.log(`${s.name.padEnd(26)} ${counts.padEnd(34)} ${String(tm.min).padStart(4)} ${String(tm.median).padStart(6)} ${String(tm.p95).padStart(5)} ${String(tm.max).padStart(5)}`);
  }
  console.log(`\nPresence kaydi: ${consistency.presenceRecords}/${PHONES}, eksik: ${consistency.missing.length}, ` +
    `yanlis kod gonderenlerin sayaci: ${[...new Set(failures)].join(",")} (beklenmeyen: ${wrongCounters.length})`);

  const problems = [
    ...report.flatMap((s) => s.unexpected.map((u) => `${s.name}: ${u.no} -> ${u.got}`)),
    ...(consistency.missing.length ? [`Presence eksik: ${consistency.missing.join(",")}`] : []),
    ...(consistency.presenceRecords !== PHONES ? [`Presence kayit sayisi ${consistency.presenceRecords}`] : []),
    ...wrongCounters.map((w) => `hatali deneme sayaci ${w}`),
  ];
  const out = { phones: PHONES, at: new Date().toISOString(), report, consistency, problems };
  fs.mkdirSync(path.join(ROOT, "tests", ".tmp"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "tests", ".tmp", "load_report.json"), JSON.stringify(out, null, 2));
  console.log(problems.length ? `\nYUK TESTI: ${problems.length} SORUN\n  ${problems.slice(0, 20).join("\n  ")}` : "\nYUK TESTI: beklenmeyen hata yok");
  console.log("Rapor: tests/.tmp/load_report.json");
  process.exit(problems.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
