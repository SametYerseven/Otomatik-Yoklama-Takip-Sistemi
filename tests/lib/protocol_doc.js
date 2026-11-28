// docs/protocol.md bolum 11'deki test vektorlerini belgeden okur.
// Testler degerleri koda yazmak yerine buradan alir: belge degisip kod degismezse (ya da tersi)
// sozlesme testi kirilir.

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..");
const PROTOCOL = path.join(ROOT, "docs", "protocol.md");

/** "| Girdi | Deger |" tablolarindaki satirlari { ad: deger } olarak dondurur (bold/backtick temizlenir). */
function tableRows(markdown) {
  const rows = {};
  for (const line of markdown.split(/\r?\n/)) {
    const m = line.match(/^\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*$/);
    if (!m) continue;
    const clean = (s) => s.replace(/\*\*/g, "").trim();
    rows[clean(m[1])] = clean(m[2]);
  }
  return rows;
}

/** Bolum 11'deki test vektorleri. */
function vectors() {
  const md = fs.readFileSync(PROTOCOL, "utf8");
  const start = md.indexOf("## 11. Test vekt");
  if (start < 0) throw new Error("protocol.md: '## 11. Test vektorleri' bolumu bulunamadi");
  const end = md.indexOf("\n## ", start + 5);
  const rows = tableRows(md.slice(start, end < 0 ? undefined : end));
  const tick = (s) => {
    const m = String(s).match(/`([^`]+)`/);
    if (!m) throw new Error(`protocol.md: backtick icinde deger bekleniyordu: ${s}`);
    return m[1];
  };
  const b64 = (s) => {
    const m = String(s).match(/base64:\s*`([^`]+)`/);
    if (!m) throw new Error(`protocol.md: 'base64: \`...\`' bekleniyordu: ${s}`);
    return m[1];
  };
  const num = (s) => Number(String(s).match(/-?\d+/)[0]);
  const need = (k) => {
    if (!(k in rows)) throw new Error(`protocol.md bolum 11: '${k}' satiri yok`);
    return rows[k];
  };
  return {
    roomKeyBase64: b64(need("Sınıf anahtarı")),
    studentKeyBase64: b64(need("Öğrenci anahtarı")),
    major: num(need("major")),
    unix: num(need("unix_saniye")),
    T: num(need("T")),
    msgCHex: tick(need("msg_c (hex)")),
    hmacCHex: tick(need("HMAC (hex)")),
    C: num(need("C")),
    cPrev: num(need("C, T-1 için")),
    cNext: num(need("C, T+1 için")),
    msgSHex: tick(need("msg_s (hex)")),
    sHex: tick(need("S (hex)")),
    sBase64: tick(need("S (base64)")),
  };
}

module.exports = { ROOT, PROTOCOL, vectors, tableRows };
