// checkIn SALDIRI testleri, GERCEK fonksiyon + veritabani + giris ile (Firebase Emulator).
// Birim testleri (functions/test/checkin_edge.test.js) mantigi sinar; burada HTTP katmani ve
// index.js'in hata cevirisi denenir. Canli Firebase'e DOKUNMAZ.
// Calistirma (proje kokunde, Java gerekir):
//   firebase emulators:exec --only auth,database,functions "node --test tests/server/checkin_emulator.test.js"

const test = require("node:test");
const assert = require("node:assert");
const codes = require("../../functions/codes");
const emu = require("../lib/emulator");

const ROOM_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const keyOf = (i) => Buffer.from(Array.from({ length: 32 }, (_, j) => (0x20 + i * 7 + j) % 256));
const ROOM = 203;

let skip = false;
let ali;
let bob;

test.before(async () => {
  const r = await emu.running();
  if (!r.auth || !r.database || !r.functions) {
    skip = `Emulator calismiyor (auth ${r.auth}, database ${r.database}, functions ${r.functions})`;
    return;
  }
  const make = async (name, no, i) => {
    const acc = await emu.account(`${name}@checkin-attack.test`);
    return { uid: acc.localId, idToken: acc.idToken, no, key: keyOf(i) };
  };
  ali = await make("ali", "232899001", 1);
  bob = await make("bob", "232899002", 2);
  await emu.dbPatch("", {
    [`StudentAccounts/${ali.uid}`]: { studentNo: ali.no, name: "Ali", email: "ali@checkin-attack.test", createdAt: 1 },
    [`StudentAccounts/${bob.uid}`]: { studentNo: bob.no, name: "Bob", email: "bob@checkin-attack.test", createdAt: 1 },
    [`StudentNumbers/${ali.no}`]: ali.uid,
    [`StudentNumbers/${bob.no}`]: bob.uid,
    [`StudentSecrets/${ali.uid}`]: { key: ali.key.toString("base64"), createdAt: 1 },
    [`StudentSecrets/${bob.uid}`]: { key: bob.key.toString("base64"), createdAt: 1 },
    [`RoomSecrets/${ROOM}`]: { key: ROOM_KEY.toString("base64"), createdAt: 1 },
    [`System/${ROOM}`]: { status: "ACTIVE", course: "SE 3114" },
    [`Presence/${ROOM}`]: null,
    [`CheckInFailures/${ali.uid}`]: null,
    [`CheckInFailures/${bob.uid}`]: null,
  });
});

const nowC = (offset = 0) => codes.classCode(ROOM_KEY, ROOM, codes.slotOf(Date.now() / 1000) + offset);
const body = (s, c = nowC()) => ({ room: ROOM, classCode: c, studentCode: codes.studentCode(s.key, ROOM, c).toString("base64"), rssi: -60 });
const t = (name, fn) => test(name, async (ctx) => { if (skip) return ctx.skip(skip); await fn(ctx); });

t("dogru istek ok, ayni dilim duplicate (gercek fonksiyon)", async () => {
  const c = nowC();
  assert.deepStrictEqual(await emu.callCheckIn(ali.idToken, body(ali, c)), { result: "ok", http: 200 });
  const again = await emu.callCheckIn(ali.idToken, body(ali, c));
  assert.strictEqual(again.result, "duplicate");
});

t("oturum yok: Authorization basligi yok -> UNAUTHENTICATED", async () => {
  const r = await emu.callCheckIn(null, body(ali));
  assert.strictEqual(r.error, "UNAUTHENTICATED:unauthenticated");
});

t("gecersiz token -> 401, fonksiyon calismaz (Presence yazilmaz)", async () => {
  const r = await emu.callCheckIn("bu-bir-token-degil", body(bob));
  assert.ok(r.http === 401 || String(r.error).startsWith("UNAUTHENTICATED"), JSON.stringify(r));
  assert.strictEqual(await emu.dbGet(`Presence/${ROOM}/${bob.no}`), null);
});

t("baskasinin kodu: Bob, Ali'nin S'siyle -> PERMISSION_DENIED:bad-code, sayac Bob'a", async () => {
  const r = await emu.callCheckIn(bob.idToken, body(ali));
  assert.strictEqual(r.error, "PERMISSION_DENIED:bad-code");
  assert.strictEqual(await emu.dbGet(`Presence/${ROOM}/${bob.no}`), null);
  const today = new Date().toISOString().slice(0, 10);
  assert.strictEqual(await emu.dbGet(`CheckInFailures/${bob.uid}/${today}`), 1);
});

t("bozuk istekler: JSON degil / data yok / yanlis turler -> 400 ya da INVALID_ARGUMENT, asla INTERNAL degil", async () => {
  const cases = [
    { raw: "bu json degil" },
    { raw: "{}" },
    { raw: JSON.stringify({ data: null }) },
    { raw: JSON.stringify({ data: "metin" }) },
    { raw: JSON.stringify({ data: { room: "203", classCode: 1, studentCode: "x", rssi: 1 } }) },
    { raw: JSON.stringify({ data: { ...body(ali), rssi: -500 } }) },
    { raw: JSON.stringify({ data: { ...body(ali), studentCode: "A".repeat(5000) } }) },
  ];
  for (const c of cases) {
    const r = await emu.callCheckIn(ali.idToken, undefined, c);
    assert.ok(r.http === 400 || r.error === "INVALID_ARGUMENT:invalid-argument", `${c.raw.slice(0, 60)} -> ${JSON.stringify(r)}`);
    assert.ok(!String(r.error).startsWith("INTERNAL"), `${c.raw.slice(0, 60)} -> INTERNAL`);
  }
});

t("tekrar gonderim: 2 dilim onceki kod -> bad-code", async () => {
  const r = await emu.callCheckIn(ali.idToken, body(ali, nowC(-2)));
  assert.strictEqual(r.error, "PERMISSION_DENIED:bad-code");
});

t("GUVENLIK: tek hesap, kayitsiz arkadasinin numarasini alip onu da yoklamaya yazdiramamali", async () => {
  // Ali kendi token'iyla (kurallar uygulanir) REST uzerinden: bos numarayi al, profilini o numaraya cevir
  const FRIEND_NO = "232899099";
  const asAli = (p, v) => fetch(`${emu.dbUrl(p)}&auth=${ali.idToken}`, { method: "PUT", body: JSON.stringify(v) });
  const claimed = (await asAli(`StudentNumbers/${FRIEND_NO}`, ali.uid)).ok;
  const switched = claimed && (await asAli(`StudentAccounts/${ali.uid}/studentNo`, FRIEND_NO)).ok;
  const r = switched ? await emu.callCheckIn(ali.idToken, body(ali)) : null;
  const friendPresence = await emu.dbGet(`Presence/${ROOM}/${FRIEND_NO}`);
  // Temizlik: Ali'yi eski haline getir (sonraki testler etkilenmesin)
  await emu.dbPatch("", { [`StudentAccounts/${ali.uid}/studentNo`]: ali.no, [`StudentNumbers/${FRIEND_NO}`]: null, [`Presence/${ROOM}/${FRIEND_NO}`]: null });
  assert.strictEqual(friendPresence, null,
    `Ali arkadasini yoklamaya yazdi (numara alindi: ${claimed}, profil degisti: ${switched}, checkIn: ${JSON.stringify(r)})`);
});

t("ogrenci, istemciden Presence'a / CheckInFailures'a / RoomSecrets'a yazamaz ve okuyamaz", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const asAli = (path, method = "GET", value) =>
    fetch(`${emu.dbUrl(path)}&auth=${ali.idToken}`, { method, body: value === undefined ? undefined : JSON.stringify(value) });
  for (const [path, value] of [
    [`Presence/${ROOM}/${ali.no}`, { status: "IN_CLASS", manual: true }],
    [`CheckInFailures/${ali.uid}/${today}`, null],
    [`RoomSecrets/${ROOM}`, null],
  ]) {
    assert.ok([401, 403].includes((await asAli(path)).status), `${path} okunabildi`);
    assert.ok([401, 403].includes((await asAli(path, "PUT", value)).status), `${path} yazilabildi`);
  }
});
