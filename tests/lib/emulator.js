// Firebase Emulator yardimcilari (sadece REST + fetch; ek paket yok). CANLI Firebase'e DOKUNMAZ:
// adresler hep 127.0.0.1. Emulator calismiyorsa testler "atlandi" der.

const PROJECT = "otomatik-yoklama-takip-sistemi";
const NS = `${PROJECT}-default-rtdb`;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const DB_HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9000";
const AUTH = `http://${AUTH_HOST}`;
const DB = `http://${DB_HOST}`;
const FN = `http://127.0.0.1:5001/${PROJECT}/europe-west1/checkIn`;

// Guvenlik: bu dosya yanlislikla canli adrese yonlendirilmesin
for (const h of [AUTH_HOST, DB_HOST]) {
  if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(h)) throw new Error(`Emulator adresi yerel degil: ${h}`);
}

const dbUrl = (path) => `${DB}/${path}.json?ns=${NS}`;
const OWNER = { Authorization: "Bearer owner", "Content-Type": "application/json" };

async function up(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}

/** { auth, database, functions } hangileri calisiyor */
async function running() {
  const [auth, database, functions] = await Promise.all([
    up(`${AUTH}/`),
    up(dbUrl(".settings/rules")),
    up(`http://127.0.0.1:5001/`),
  ]);
  return { auth, database, functions };
}

async function post(url, body, headers = { "Content-Type": "application/json" }) {
  const res = await fetch(url, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* metin */ }
  return { status: res.status, body: json, text };
}

/** Auth emulatorunde hesap acar (varsa giris yapar): { idToken, localId } */
async function account(email, password = "emulator-test") {
  const body = { email, password, returnSecureToken: true };
  const created = await post(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator`, body);
  if (created.body && created.body.idToken) return created.body;
  const signed = await post(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`, body);
  if (!signed.body || !signed.body.idToken) throw new Error(`Emulator hesabi acilamadi: ${signed.text}`);
  return signed.body;
}

async function clearAuth() {
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
}

/** Kurallari atlayan yonetici yazmasi/okumasi (sadece Emulator'da "Bearer owner" gecerli) */
async function dbSet(path, value) {
  const res = await fetch(dbUrl(path), { method: "PUT", headers: OWNER, body: JSON.stringify(value) });
  if (!res.ok) throw new Error(`dbSet ${path}: HTTP ${res.status}`);
}
async function dbPatch(path, value) {
  const res = await fetch(dbUrl(path), { method: "PATCH", headers: OWNER, body: JSON.stringify(value) });
  if (!res.ok) throw new Error(`dbPatch ${path}: HTTP ${res.status}`);
}
async function dbGet(path) {
  return (await fetch(dbUrl(path), { headers: OWNER })).json();
}

/** Callable checkIn. Donus: { result } ya da { error: "STATUS:mesaj", http } */
async function callCheckIn(idToken, data, { raw } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const r = await post(FN, raw !== undefined ? raw : { data }, headers);
  if (r.body && r.body.result) return { result: r.body.result.result ?? r.body.result, http: r.status };
  if (r.body && r.body.error) return { error: `${r.body.error.status}:${r.body.error.message}`, http: r.status };
  return { error: `HTTP ${r.status}: ${r.text.slice(0, 200)}`, http: r.status };
}

module.exports = { PROJECT, NS, AUTH, DB, FN, dbUrl, running, post, account, clearAuth, dbSet, dbPatch, dbGet, callCheckIn };
