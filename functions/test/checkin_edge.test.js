// checkIn: SINIR DEGER ve SALDIRI testleri (asama 2). Temel akis checkin.test.js'te.
// Bellekteki sahte veritabaniyla calisir (Firebase gerekmez). Anahtarlar protokol TEST anahtarlari.
// Calistirma (proje kokunde): node --test functions/test/checkin_edge.test.js

const test = require("node:test");
const assert = require("node:assert");
const codes = require("../codes");
const { checkIn, MAX_FAILURES_PER_DAY, dayKey, isValidRequest } = require("../checkin");

const ROOM_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const ALI = { uid: "uid-ali", no: "232804009", key: Buffer.from(Array.from({ length: 32 }, (_, i) => 0x20 + i)) };
const BOB = { uid: "uid-bob", no: "232804010", key: Buffer.from(Array.from({ length: 32 }, (_, i) => 0x60 + i)) };
const NOW_MS = 1795528800 * 1000;   // T = 59850960, C = 10803 (protokol vektoru)
const T = 59850960;
const TODAY = dayKey(NOW_MS);

/** Yol tabanli sahte veritabani; her islemi kaydeder (yazma oldu mu, kac kez sayac artti). */
function fakeDb(initial) {
  const root = structuredClone(initial);
  const log = [];
  const keys = (p) => p.split("/");
  const read = (p) => keys(p).reduce((n, k) => (n == null ? null : n[k] ?? null), root);
  const write = (p, v) => {
    const ks = keys(p);
    let n = root;
    for (const k of ks.slice(0, -1)) n = n[k] ??= {};
    n[ks.at(-1)] = v;
  };
  return {
    root,
    log,
    get: async (p) => { log.push(["get", p]); return structuredClone(read(p)); },
    update: async (p, obj) => { log.push(["update", p]); for (const [k, v] of Object.entries(obj)) write(`${p}/${k}`, v); },
    transaction: async (p, fn) => { log.push(["transaction", p]); write(p, fn(read(p))); },
    writes: () => log.filter(([op]) => op !== "get"),
  };
}

function baseData() {
  const student = (s) => ({ [s.uid]: { studentNo: s.no, name: s.uid, email: `${s.uid}@x.y` } });
  return {
    StudentAccounts: { ...student(ALI), ...student(BOB) },
    StudentNumbers: { [ALI.no]: ALI.uid, [BOB.no]: BOB.uid },
    StudentSecrets: {
      [ALI.uid]: { key: ALI.key.toString("base64"), createdAt: 1 },
      [BOB.uid]: { key: BOB.key.toString("base64"), createdAt: 1 },
    },
    RoomSecrets: {
      203: { key: ROOM_KEY.toString("base64"), createdAt: 1 },
      // 204 bilerek AYNI anahtarla: major formulde oldugu icin kodlar yine farkli olmali
      204: { key: ROOM_KEY.toString("base64"), createdAt: 1 },
    },
    System: { 203: { status: "ACTIVE", course: "SE 3114" }, 204: { status: "ACTIVE", course: "SE 3242" } },
  };
}

const cAt = (slot, room = 203) => codes.classCode(ROOM_KEY, room, slot);
function req(student, { room = 203, slot = T, classCode, rssi = -67, ...extra } = {}) {
  const c = classCode ?? cAt(slot, room);
  return { room, classCode: c, studentCode: codes.studentCode(student.key, room, c).toString("base64"), rssi, ...extra };
}
const call = (db, uid, data, nowMs = NOW_MS) => checkIn({ uid, data, nowMs, db });
const rejects = (p, code, reason) => assert.rejects(p, (e) => {
  assert.strictEqual(e.code, code);
  assert.strictEqual(e.reason, reason);
  assert.strictEqual(e.message, reason, "neden hata mesajinda (telefon no-key'i buradan tanir)");
  return true;
});
const failures = (db, uid = ALI.uid, day = TODAY) => db.root.CheckInFailures?.[uid]?.[day] ?? 0;

// ---------------------------------------------------------------------------
// Zaman dilimi sinirlari (+-1 dilim)
// ---------------------------------------------------------------------------

test("+1 dilim (ESP32 saati ileride) kabul, lastSlot = T+1", async () => {
  const db = fakeDb(baseData());
  assert.deepStrictEqual(await call(db, ALI.uid, req(ALI, { slot: T + 1 })), { result: "ok" });
  assert.strictEqual(db.root.Presence[203][ALI.no].lastSlot, T + 1);
});

test("+2 ve -2 dilim reddedilir (bad-code), sayac artar", async () => {
  const db = fakeDb(baseData());
  await rejects(call(db, ALI.uid, req(ALI, { slot: T + 2 })), "permission-denied", "bad-code");
  await rejects(call(db, ALI.uid, req(ALI, { slot: T - 2 })), "permission-denied", "bad-code");
  assert.strictEqual(failures(db), 2);
  assert.strictEqual(db.root.Presence, undefined);
});

test("dilim sinirinda: T'nin son ms'sinde T+1 kabul, T+2 red; T+1'in ilk ms'sinde T ve T+2 kabul, T-1 red", async () => {
  const lastOfT = (T + 1) * 30000 - 1;
  const firstOfT1 = (T + 1) * 30000;
  const db = fakeDb(baseData());
  assert.deepStrictEqual(await call(db, ALI.uid, req(ALI, { slot: T + 1 }), lastOfT), { result: "ok" });
  const db2 = fakeDb(baseData());
  await rejects(call(db2, ALI.uid, req(ALI, { slot: T + 2 }), lastOfT), "permission-denied", "bad-code");
  const db3 = fakeDb(baseData());
  assert.deepStrictEqual(await call(db3, ALI.uid, req(ALI, { slot: T + 2 }), firstOfT1), { result: "ok" });
  const db4 = fakeDb(baseData());
  assert.deepStrictEqual(await call(db4, ALI.uid, req(ALI, { slot: T }), firstOfT1), { result: "ok" }, "T, T+1 aninda T-1 sayilir");
  const db5 = fakeDb(baseData());
  await rejects(call(db5, ALI.uid, req(ALI, { slot: T - 1 }), firstOfT1), "permission-denied", "bad-code");
});

test("T+1 kabul edildikten sonra T kodu (eski dilim) duplicate, yazma yok", async () => {
  const db = fakeDb(baseData());
  await call(db, ALI.uid, req(ALI, { slot: T + 1 }));
  const before = db.writes().length;
  assert.deepStrictEqual(await call(db, ALI.uid, req(ALI, { slot: T })), { result: "duplicate" });
  assert.deepStrictEqual(await call(db, ALI.uid, req(ALI, { slot: T - 1 })), { result: "duplicate" });
  assert.strictEqual(db.writes().length, before);
});

// ---------------------------------------------------------------------------
// Gunluk 10 hatali deneme siniri
// ---------------------------------------------------------------------------

test("9 hatadan sonra dogru kod kabul edilir ve sayac artmaz", async () => {
  const db = fakeDb(baseData());
  for (let i = 0; i < MAX_FAILURES_PER_DAY - 1; i++) {
    await rejects(call(db, ALI.uid, req(ALI, { classCode: (cAt(T) + 1000 + i) % 65536 })), "permission-denied", "bad-code");
  }
  assert.strictEqual(failures(db), 9);
  assert.deepStrictEqual(await call(db, ALI.uid, req(ALI)), { result: "ok" });
  assert.strictEqual(failures(db), 9);
});

test("10. hatali deneme yine bad-code doner (sayac 10 olur); 11. istek dogru olsa da too-many-failures", async () => {
  const db = fakeDb(baseData());
  for (let i = 0; i < MAX_FAILURES_PER_DAY; i++) {
    await rejects(call(db, ALI.uid, req(ALI, { classCode: (cAt(T) + 1000 + i) % 65536 })), "permission-denied", "bad-code");
  }
  assert.strictEqual(failures(db), 10);
  await rejects(call(db, ALI.uid, req(ALI)), "resource-exhausted", "too-many-failures");
  await rejects(call(db, ALI.uid, req(ALI, { classCode: 1 })), "resource-exhausted", "too-many-failures");
  assert.strictEqual(failures(db), 10, "engellenen istekler sayaci artirmaz");
  assert.strictEqual(db.root.Presence, undefined);
});

test("engellenen istekte kod hesabi yapilmaz (kota/CPU tuketilmez)", async (t) => {
  const data = baseData();
  data.CheckInFailures = { [ALI.uid]: { [TODAY]: MAX_FAILURES_PER_DAY } };
  const db = fakeDb(data);
  const m = t.mock.method(codes, "matchClassCode");
  const v = t.mock.method(codes, "verifyStudentCode");
  await rejects(call(db, ALI.uid, req(ALI)), "resource-exhausted", "too-many-failures");
  assert.strictEqual(m.mock.callCount(), 0);
  assert.strictEqual(v.mock.callCount(), 0);
});

test("sinir ogrenci bazinda: Ali engelliyken Bob etkilenmez", async () => {
  const data = baseData();
  data.CheckInFailures = { [ALI.uid]: { [TODAY]: MAX_FAILURES_PER_DAY } };
  const db = fakeDb(data);
  assert.deepStrictEqual(await call(db, BOB.uid, req(BOB)), { result: "ok" });
});

test("gun UTC'ye gore: 23:59:59.999'daki hata o gune, 00:00'daki ertesi gune yazilir", async () => {
  const midnight = Date.UTC(2026, 10, 30);      // 2026-11-30 00:00 UTC
  const db = fakeDb(baseData());
  const before = midnight - 1;
  await rejects(call(db, ALI.uid, req(ALI, { classCode: 1 }), before), "permission-denied", "bad-code");
  await rejects(call(db, ALI.uid, req(ALI, { classCode: 1 }), midnight), "permission-denied", "bad-code");
  assert.strictEqual(failures(db, ALI.uid, "2026-11-29"), 1);
  assert.strictEqual(failures(db, ALI.uid, "2026-11-30"), 1);
});

test("hatali deneme SAYILMAYAN durumlar: invalid-argument, not-student, no-key, unknown-room, no-session", async () => {
  const data = baseData();
  data.System[203].status = "IDLE";
  const db = fakeDb(data);
  await rejects(call(db, ALI.uid, { room: "203" }), "invalid-argument", "invalid-argument");
  await rejects(call(db, "uid-teacher", req(ALI)), "permission-denied", "not-student");
  await rejects(call(db, ALI.uid, req(ALI, { room: 205 })), "failed-precondition", "unknown-room");
  assert.deepStrictEqual(await call(db, ALI.uid, req(ALI)), { result: "no-session" });
  const noKey = baseData();
  delete noKey.StudentSecrets[ALI.uid];
  const db2 = fakeDb(noKey);
  await rejects(call(db2, ALI.uid, req(ALI)), "failed-precondition", "no-key");
  assert.strictEqual(db.root.CheckInFailures, undefined);
  assert.strictEqual(db2.root.CheckInFailures, undefined);
});

// ---------------------------------------------------------------------------
// Alan dogrulama (rssi, room, classCode, studentCode, bozuk istek)
// ---------------------------------------------------------------------------

test("rssi sinirlari: -127 ve 20 kabul; -128, 21, ondalik, metin, NaN, Infinity, null red", async () => {
  for (const rssi of [-127, 20, 0, -1]) {
    assert.ok(isValidRequest(req(ALI, { rssi })), `rssi=${rssi} gecerli olmali`);
  }
  for (const rssi of [-128, 21, -67.5, "-67", NaN, Infinity, -Infinity, null, undefined, true, [-67]]) {
    assert.ok(!isValidRequest({ ...req(ALI), rssi }), `rssi=${String(rssi)} gecersiz olmali`);
  }
  const db = fakeDb(baseData());
  assert.deepStrictEqual(await call(db, ALI.uid, req(ALI, { rssi: -127 })), { result: "ok" });
  assert.strictEqual(db.root.Presence[203][ALI.no].rssi, -127);
});

test("room ve classCode: 0 ve 65535 tur olarak gecerli; -1, 65536, ondalik, metin red", () => {
  for (const room of [0, 65535]) assert.ok(isValidRequest(req(ALI, { room, classCode: 7 })));
  for (const classCode of [0, 65535]) assert.ok(isValidRequest(req(ALI, { classCode })));
  for (const bad of [-1, 65536, 203.5, "203", null, NaN, 2 ** 53]) {
    assert.ok(!isValidRequest({ ...req(ALI), room: bad }), `room=${bad}`);
    assert.ok(!isValidRequest({ ...req(ALI), classCode: bad }), `classCode=${bad}`);
  }
});

test("studentCode: 44 karakter standart base64 zorunlu", () => {
  const good = req(ALI).studentCode;
  assert.strictEqual(good.length, 44);
  const bads = [
    good.slice(0, 43),                 // 43
    good + "A",                        // 45
    good.slice(0, 42) + "==",          // 31 bayt
    good.replace(/[+/]/g, "-") .replace(/^./, "-"),   // URL-safe alfabe
    " " + good.slice(1),               // bosluk
    good.slice(0, 43) + "A",           // = yok
    "",
    null,
    12345,
    [good],
    { toString: () => good },
  ];
  for (const studentCode of bads) {
    assert.ok(!isValidRequest({ ...req(ALI), studentCode }), `studentCode=${JSON.stringify(studentCode)}`);
  }
});

test("bozuk istekler invalid-argument ile reddedilir, cokmez, veritabanina dokunmaz", async () => {
  const db = fakeDb(baseData());
  const bads = [undefined, null, 0, "", "metin", [], [req(ALI)], true, { room: 203 }, { ...req(ALI), rssi: undefined }];
  for (const data of bads) {
    await rejects(call(db, ALI.uid, data), "invalid-argument", "invalid-argument");
  }
  assert.strictEqual(db.log.length, 0, "dogrulamadan once veritabani okunmamali");
});

// ---------------------------------------------------------------------------
// Saldirilar
// ---------------------------------------------------------------------------

test("baskasinin kodu: Bob, Ali'nin gecerli S'sini kendi girisiyle gonderir -> bad-code, Ali yazilmaz", async () => {
  const db = fakeDb(baseData());
  const stolen = req(ALI);                       // Ali'nin telefonundan ele gecirilen istek
  await rejects(call(db, BOB.uid, stolen), "permission-denied", "bad-code");
  assert.strictEqual(db.root.Presence, undefined);
  assert.strictEqual(failures(db, BOB.uid), 1, "deneme Bob'un hesabina sayilir");
  assert.strictEqual(failures(db, ALI.uid), 0);
});

test("baskasi adina yazdirma: istekteki fazladan uid/studentNo alanlari yok sayilir", async () => {
  const db = fakeDb(baseData());
  const data = req(BOB, { uid: ALI.uid, studentNo: ALI.no, status: "IN_CLASS", manual: true, lastSlot: 0 });
  assert.deepStrictEqual(await call(db, BOB.uid, data), { result: "ok" });
  assert.ok(db.root.Presence[203][BOB.no], "Bob kendi numarasiyla yazilir");
  assert.strictEqual(db.root.Presence[203][ALI.no], undefined, "Ali yazilmaz");
  assert.strictEqual(db.root.Presence[203][BOB.no].manual, undefined, "istekten manual alani gecmez");
  assert.deepStrictEqual(Object.keys(db.root.Presence[203][BOB.no]).sort(),
    ["checkInTime", "lastSeen", "lastSlot", "rssi", "status"]);
});

test("tekrar gonderim (replay): ayni istek duplicate; 2 dilim sonra ayni istek bad-code", async () => {
  const db = fakeDb(baseData());
  const captured = req(ALI);
  assert.deepStrictEqual(await call(db, ALI.uid, captured), { result: "ok" });
  assert.deepStrictEqual(await call(db, ALI.uid, captured, NOW_MS + 29000), { result: "duplicate" });
  await rejects(call(db, ALI.uid, captured, NOW_MS + 61000), "permission-denied", "bad-code");
  // Bob, Ali'nin yakalanmis istegini tekrar oynatamaz
  await rejects(call(db, BOB.uid, captured), "permission-denied", "bad-code");
});

test("derslik degistirme: 203'un kodu 204'e (ayni sinif anahtariyla bile) gonderilemez", async () => {
  const db = fakeDb(baseData());
  const c203 = cAt(T, 203);
  assert.notStrictEqual(c203, cAt(T, 204), "major formulde: ayni anahtarla bile kodlar farkli");
  // Ogrenci 203'te duydugu C ile 204 icin S uretir
  const data = { room: 204, classCode: c203, studentCode: codes.studentCode(ALI.key, 204, c203).toString("base64"), rssi: -60 };
  await rejects(call(db, ALI.uid, data), "permission-denied", "bad-code");
  // 203 icin uretilmis S'yi 204 istegine koymak da ise yaramaz
  await rejects(call(db, ALI.uid, { ...req(ALI), room: 204 }), "permission-denied", "bad-code");
  assert.strictEqual(db.root.Presence, undefined);
});

test("oturum yokken (uid yok / bos / null) her zaman unauthenticated, veritabani okunmaz", async () => {
  for (const uid of [undefined, null, "", 0, false]) {
    const db = fakeDb(baseData());
    await rejects(call(db, uid, req(ALI)), "unauthenticated", "unauthenticated");
    assert.strictEqual(db.log.length, 0);
  }
});

test("ogretmen hesabi ya da yarim kayit (StudentNumbers baska uid) not-student", async () => {
  const data = baseData();
  data.TeacherAccounts = { "uid-teacher": "osman_altay" };
  await rejects(call(fakeDb(data), "uid-teacher", req(ALI)), "permission-denied", "not-student");
  // Bob, profilinde Ali'nin numarasini yazmis (kurallar engeller ama sunucu da guvenmez)
  const stolen = baseData();
  stolen.StudentAccounts[BOB.uid].studentNo = ALI.no;
  await rejects(call(fakeDb(stolen), BOB.uid, req(BOB)), "permission-denied", "not-student");
  // studentNo metin degilse
  const weird = baseData();
  weird.StudentAccounts[ALI.uid].studentNo = 232804009;
  await rejects(call(fakeDb(weird), ALI.uid, req(ALI)), "permission-denied", "not-student");
});

test("kaba kuvvet: rastgele 10 kod denendikten sonra dogru kod bile gecmez", async () => {
  const db = fakeDb(baseData());
  const right = cAt(T);
  let tried = 0;
  for (let c = 0; tried < MAX_FAILURES_PER_DAY; c++) {
    if ([cAt(T - 1), right, cAt(T + 1)].includes(c)) continue;
    await rejects(call(db, ALI.uid, req(ALI, { classCode: c })), "permission-denied", "bad-code");
    tried++;
  }
  await rejects(call(db, ALI.uid, req(ALI)), "resource-exhausted", "too-many-failures");
});

test("yanlis C ve yanlis S icin ikisi de hesaplanir (zamanlama farki olmasin)", async (t) => {
  const m = t.mock.method(codes, "matchClassCode");
  const v = t.mock.method(codes, "verifyStudentCode");
  const db = fakeDb(baseData());
  await rejects(call(db, ALI.uid, req(ALI, { classCode: 1 })), "permission-denied", "bad-code");   // C yanlis
  assert.strictEqual(m.mock.callCount(), 1);
  assert.strictEqual(v.mock.callCount(), 1, "C yanlis olsa da S dogrulanir");
  await rejects(call(db, ALI.uid, { ...req(ALI), studentCode: req(BOB).studentCode }), "permission-denied", "bad-code");  // S yanlis
  assert.strictEqual(m.mock.callCount(), 2);
  assert.strictEqual(v.mock.callCount(), 2);
});

test("ders durumu: sadece ACTIVE ve EXIT yazar; IDLE, kucuk harf, eksik -> no-session", async () => {
  for (const status of ["IDLE", "active", "", null, 1]) {
    const data = baseData();
    data.System[203].status = status;
    const db = fakeDb(data);
    assert.deepStrictEqual(await call(db, ALI.uid, req(ALI)), { result: "no-session" }, `status=${status}`);
    assert.strictEqual(db.root.Presence, undefined);
  }
});

test("yazma sadece kendi Presence dugumune; diger ogrenciler ve diger derslik etkilenmez", async () => {
  const data = baseData();
  data.Presence = { 203: { "111111": { status: "IN_CLASS", manual: true } }, 204: { [ALI.no]: { status: "IN_CLASS", lastSlot: 5 } } };
  const db = fakeDb(data);
  await call(db, ALI.uid, req(ALI));
  assert.deepStrictEqual(db.writes(), [["update", `Presence/203/${ALI.no}`]]);
  assert.deepStrictEqual(db.root.Presence[203]["111111"], { status: "IN_CLASS", manual: true });
  assert.deepStrictEqual(db.root.Presence[204][ALI.no], { status: "IN_CLASS", lastSlot: 5 });
});

test("eski durumdan (or. LEFT) tekrar IN_CLASS olur, checkInTime korunur", async () => {
  const data = baseData();
  data.Presence = { 203: { [ALI.no]: { status: "LEFT", checkInTime: 42, lastSlot: T - 5 } } };
  const db = fakeDb(data);
  assert.deepStrictEqual(await call(db, ALI.uid, req(ALI)), { result: "ok" });
  assert.strictEqual(db.root.Presence[203][ALI.no].status, "IN_CLASS");
  assert.strictEqual(db.root.Presence[203][ALI.no].checkInTime, 42);
});

test("veritabani hatasi yutulmaz (index.js bunu 'internal' yapar)", async () => {
  const db = fakeDb(baseData());
  db.get = async () => { throw new Error("db down"); };
  await assert.rejects(call(db, ALI.uid, req(ALI)), /db down/);
});
