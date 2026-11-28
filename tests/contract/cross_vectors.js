// codes.js ile tekrarlanabilir "rastgele" vektorler uretir: tests/contract/cross_vectors.txt
// ESP32 ana-bilgisayar testi (C) ve Kotlin ProtocolContractTest (S) ayni dosyayi kullanir.
// Satir bicimi (bosluklu, JSON degil: JUnit'te org.json yok):
//   C <anahtarHex> <major> <T> <C>
//   S <anahtarHex> <major> <C> <msgSHex> <sBase64>
// Yeniden uretmek (codes.js degisirse): node tests/contract/cross_vectors.js --write

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const codes = require("../../functions/codes");

const FILE = path.join(__dirname, "cross_vectors.txt");

/** Tohumlu sahte rastgele bayt uretici (her calistirmada ayni dosya cikar). */
function bytes(seed, n) {
  const out = Buffer.alloc(n);
  let off = 0;
  let counter = 0;
  while (off < n) {
    const block = crypto.createHash("sha256").update(`${seed}:${counter++}`).digest();
    off += block.copy(out, off);
  }
  return out;
}

function generate() {
  const lines = [
    "# codes.js'ten uretildi: node tests/contract/cross_vectors.js --write (elle duzenleme)",
  ];
  // Sinir degerleri + rastgele durumlar
  const majors = [0, 1, 203, 255, 256, 65535];
  const slots = [0, 1, 59850960, 2 ** 32 - 1, 2 ** 32, 2 ** 40 + 7];
  for (let i = 0; i < 24; i++) {
    const key = bytes(`room${i}`, 32);
    const major = i < majors.length ? majors[i] : bytes(`major${i}`, 2).readUInt16BE(0);
    const slot = i < slots.length ? slots[i] : 59850960 + bytes(`slot${i}`, 4).readUInt32BE(0) % 4000000;
    lines.push(`C ${key.toString("hex")} ${major} ${slot} ${codes.classCode(key, major, slot)}`);
  }
  const cs = [0, 1, 255, 256, 10803, 65535];
  for (let i = 0; i < 24; i++) {
    const key = bytes(`student${i}`, 32);
    const major = i < majors.length ? majors[i] : bytes(`smajor${i}`, 2).readUInt16BE(0);
    const c = i < cs.length ? cs[i] : bytes(`c${i}`, 2).readUInt16BE(0);
    const msg = codes.studentMessage(major, c).toString("hex");
    const s = codes.studentCode(key, major, c).toString("base64");
    lines.push(`S ${key.toString("hex")} ${major} ${c} ${msg} ${s}`);
  }
  return lines.join("\n") + "\n";
}

/** Dosyayi satirlara ayirir: [{ kind, ... }] */
function parse(text) {
  return text.split(/\r?\n/).filter((l) => l && !l.startsWith("#")).map((l) => {
    const p = l.split(" ");
    if (p[0] === "C") return { kind: "C", keyHex: p[1], major: +p[2], slot: +p[3], code: +p[4] };
    return { kind: "S", keyHex: p[1], major: +p[2], code: +p[3], msgHex: p[4], sBase64: p[5] };
  });
}

if (require.main === module) {
  if (process.argv.includes("--write")) {
    fs.writeFileSync(FILE, generate());
    console.log(`Yazildi: ${FILE}`);
  } else {
    process.stdout.write(generate());
  }
}

module.exports = { FILE, generate, parse };
