// VERITABANI KURALLARI (asama 3): firebase/database.rules.json, @firebase/rules-unit-testing ile.
// Roller: girissiz, ogrenci (Ali), baska ogrenci (Bob), ogretmen, girisli ama kaydi olmayan (yabanci).
// Sadece Database Emulator'da calisir (ayri ad alani: demo-yoklama-rules), canli kurallara DOKUNMAZ.
// Calistirma (proje kokunde):
//   firebase emulators:exec --only database "node --test tests/rules/database_rules.test.js"

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { ROOT } = require("../lib/protocol_doc");

let rut;
try {
  rut = require("@firebase/rules-unit-testing");
  // Beklenen her red "FIREBASE WARNING: permission_denied" yazdirmasin
  require("firebase/app").setLogLevel("silent");
} catch {
  rut = null;
}

const PROJECT = "demo-yoklama-rules";
const HOST = (process.env.FIREBASE_DATABASE_EMULATOR_HOST || "127.0.0.1:9000").split(":");
const RULES = fs.readFileSync(path.join(ROOT, "firebase", "database.rules.json"), "utf8");

const ALI = { uid: "uid-ali", no: "232804009" };
const BOB = { uid: "uid-bob", no: "232804010" };
const TEACHER = { uid: "uid-teacher", username: "osman_altay" };
const STRANGER = { uid: "uid-stranger" };
const KEY44 = Buffer.alloc(32, 7).toString("base64");

let env = null;
let skip = false;

test.before(async () => {
  if (!rut) { skip = "tests/node_modules yok: cd tests; npm install"; return; }
  try {
    await fetch(`http://${HOST.join(":")}/.json?ns=${PROJECT}-default-rtdb`, { signal: AbortSignal.timeout(1500) });
  } catch {
    skip = "Database Emulator calismiyor";
    return;
  }
  env = await rut.initializeTestEnvironment({
    projectId: PROJECT,
    database: { rules: RULES, host: HOST[0], port: Number(HOST[1]) },
  });
});
test.after(async () => { if (env) await env.cleanup(); });

/** Her testten once ayni baslangic verisi (kurallar kapaliyken yazilir). */
async function seed(extra = {}) {
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.database().ref().set({
      TeacherAccounts: { [TEACHER.uid]: TEACHER.username },
      Teachers: { [TEACHER.username]: { name: "Osman Altay", courses: ["SE 3114 - Profesyonel Yazilim"] } },
      Classrooms: ["203", "204"],
      Students: { [ALI.no]: "Ali Deneme", [BOB.no]: "Bob Deneme" },
      Presence: { 203: { [ALI.no]: { status: "IN_CLASS", lastSeen: 1, lastSlot: 1 } } },
      System: { 203: { status: "ACTIVE", course: "SE 3114" } },
      MLPrediction: { 203: { [ALI.no]: { in_class: true, time: "10:00" } } },
      RFIDCards: { abc: ALI.no },
      MLKomut: { x: 1 },
      MLSonuclar: { x: 1 },
      RoomSecrets: { 203: { key: KEY44, createdAt: 1 } },
      CheckInFailures: { [ALI.uid]: { "2026-11-29": 3 } },
      StudentAccounts: {
        [ALI.uid]: { studentNo: ALI.no, name: "Ali", email: "ali@x.y", createdAt: 1, keyCreatedAt: 1 },
        [BOB.uid]: { studentNo: BOB.no, name: "Bob", email: "bob@x.y", createdAt: 1 },
      },
      StudentNumbers: { [ALI.no]: ALI.uid, [BOB.no]: BOB.uid },
      StudentSecrets: { [ALI.uid]: { key: KEY44, createdAt: 1 } },
      Ogrenciler: { [ALI.no]: "eski turkce dugum" },
      ...extra,
    });
  });
}

const db = (who) => (who ? env.authenticatedContext(who.uid).database() : env.unauthenticatedContext().database());
const can = (p) => rut.assertSucceeds(p);
const cannot = (p) => rut.assertFails(p);
const read = (who, p) => db(who).ref(p).once("value");
const set = (who, p, v) => db(who).ref(p).set(v);
const t = (name, fn) => test(name, async (ctx) => {
  if (skip) return ctx.skip(skip);
  await seed();
  await fn(ctx);
});

const ALL = { girissiz: null, ali: ALI, bob: BOB, ogretmen: TEACHER, yabanci: STRANGER };

// ---------------------------------------------------------------------------
// Ogretmen panelinin dugumleri
// ---------------------------------------------------------------------------

t("Students, Presence, System: sadece ogretmen okur ve yazar", async () => {
  for (const node of ["Students", "Presence", "System"]) {
    await can(read(TEACHER, node));
    await can(set(TEACHER, `${node}/test`, node === "Students" ? "Yeni Ogrenci" : { status: "IN_CLASS" }));
    for (const [name, who] of Object.entries(ALL)) {
      if (who === TEACHER) continue;
      await cannot(read(who, node)).catch((e) => { throw new Error(`${name} ${node} okuyabildi: ${e.message}`); });
      await cannot(set(who, `${node}/x`, "y")).catch((e) => { throw new Error(`${name} ${node} yazabildi: ${e.message}`); });
    }
  }
});

t("CourseStudents (ders listeleri): sadece ogretmen okur ve yazar; deger true, anahtar ogrenci numarasi olmali", async () => {
  const course = "CourseStudents/SE 3114";
  await can(read(TEACHER, "CourseStudents"));
  await can(set(TEACHER, `${course}/${ALI.no}`, true));
  await can(db(TEACHER).ref().update({ [`${course}/${BOB.no}`]: true, [`CourseStudents/SE 4101/${ALI.no}`]: true }));
  await can(set(TEACHER, `${course}/${BOB.no}`, null));                      // listeden cikarma
  // Ogrenci silme: Students + ders listeleri tek guncellemede (panelin deleteStudent'i)
  await can(db(TEACHER).ref().update({ [`Students/${ALI.no}`]: null, [`${course}/${ALI.no}`]: null }));
  // Bozuk veri
  await cannot(set(TEACHER, `${course}/${BOB.no}`, "evet"));
  await cannot(set(TEACHER, `${course}/${BOB.no}`, 1));
  await cannot(set(TEACHER, `${course}/abc`, true));
  await cannot(set(TEACHER, `${course}/12345`, true));
  await cannot(set(TEACHER, course, "liste"));
  // Ogrenci kendini derse ekleyemez / listeyi okuyamaz; girissiz ve yabanci da
  for (const [name, who] of Object.entries(ALL)) {
    if (who === TEACHER) continue;
    await cannot(read(who, "CourseStudents")).catch(() => { throw new Error(`${name} CourseStudents okuyabildi`); });
    await cannot(set(who, `${course}/${ALI.no}`, true)).catch(() => { throw new Error(`${name} derse ogrenci ekleyebildi`); });
  }
});

t("ogrenci kendi Presence kaydini bile yazamaz (yazma sadece checkIn fonksiyonundan)", async () => {
  await cannot(set(ALI, `Presence/203/${ALI.no}`, { status: "IN_CLASS", manual: true }));
  await cannot(read(ALI, `Presence/203/${ALI.no}`));
});

t("Teachers, Classrooms, MLPrediction, RFIDCards: ogretmen okur, kimse yazamaz", async () => {
  for (const node of ["Teachers", "Classrooms", "MLPrediction", "RFIDCards"]) {
    await can(read(TEACHER, node));
    await cannot(set(TEACHER, `${node}/x`, "y"));
    for (const who of [null, ALI, STRANGER]) {
      await cannot(read(who, node));
      await cannot(set(who, `${node}/x`, "y"));
    }
  }
});

t("TeacherAccounts: herkes sadece kendi kaydini okur, kimse yazamaz", async () => {
  await can(read(TEACHER, `TeacherAccounts/${TEACHER.uid}`));
  await can(read(STRANGER, `TeacherAccounts/${STRANGER.uid}`));   // panel girisi "ogretmen miyim?" diye bakar (bos)
  await cannot(read(STRANGER, `TeacherAccounts/${TEACHER.uid}`));
  await cannot(read(TEACHER, "TeacherAccounts"));
  await cannot(read(null, `TeacherAccounts/${TEACHER.uid}`));
  // Kendini ogretmen yapma girisimi
  await cannot(set(STRANGER, `TeacherAccounts/${STRANGER.uid}`, "osman_altay"));
  await cannot(set(ALI, `TeacherAccounts/${ALI.uid}`, "osman_altay"));
  await cannot(set(TEACHER, `TeacherAccounts/${TEACHER.uid}`, "baska"));
});

t("gizli/kapali dugumler: RoomSecrets, CheckInFailures, MLKomut, MLSonuclar, eski Turkce dugumler, kok", async () => {
  for (const node of ["RoomSecrets", "CheckInFailures", "MLKomut", "MLSonuclar", "Ogrenciler", "Varlik", "BilinmeyenDugum", ""]) {
    for (const [name, who] of Object.entries(ALL)) {
      await cannot(read(who, node || "/")).catch(() => { throw new Error(`${name} '${node}' okuyabildi`); });
      await cannot(set(who, `${node ? node + "/" : ""}x`, 1)).catch(() => { throw new Error(`${name} '${node}' yazabildi`); });
    }
  }
  // Ogrenci kendi hatali deneme sayacini sifirlayamaz
  await cannot(set(ALI, `CheckInFailures/${ALI.uid}/2026-11-29`, null));
});

// ---------------------------------------------------------------------------
// Ogrenci kaydi (Asama 2)
// ---------------------------------------------------------------------------

t("StudentAccounts: sadece sahibi okur; ogretmen ve baska ogrenci okuyamaz", async () => {
  await can(read(ALI, `StudentAccounts/${ALI.uid}`));
  for (const who of [BOB, TEACHER, STRANGER, null]) await cannot(read(who, `StudentAccounts/${ALI.uid}`));
  await cannot(read(ALI, "StudentAccounts"));
});

t("StudentAccounts: gecerli profil yazilir; eksik alan, fazla alan, uzun ad, bos ad reddedilir", async () => {
  const ok = { studentNo: ALI.no, name: "Ali", email: "ali@x.y", createdAt: 2 };
  await can(set(ALI, `StudentAccounts/${ALI.uid}`, ok));
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}`, { studentNo: ALI.no, name: "Ali" }));      // email yok
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}`, { ...ok, isTeacher: true }));               // fazla alan
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}`, { ...ok, name: "x".repeat(101) }));
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}`, { ...ok, name: "" }));
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}`, { ...ok, email: "e".repeat(201) }));
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}`, { ...ok, createdAt: "dun" }));
  await cannot(set(BOB, `StudentAccounts/${ALI.uid}`, ok));                                        // baskasinin profili
});

t("StudentAccounts: baskasinin numarasi profile yazilamaz", async () => {
  await cannot(set(BOB, `StudentAccounts/${BOB.uid}/studentNo`, ALI.no));
  await cannot(set(BOB, `StudentAccounts/${BOB.uid}`, { studentNo: ALI.no, name: "Bob", email: "b@x.y" }));
});

t("keyCreatedAt: sunucuda anahtar varken bir kez yazilir; ogretmen sadece silebilir", async () => {
  // Bob'un StudentSecrets'i yok: keyCreatedAt yazamaz
  await cannot(set(BOB, `StudentAccounts/${BOB.uid}/keyCreatedAt`, 5));
  // Ali'nin var ama keyCreatedAt zaten yazili: ustune yazamaz
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}/keyCreatedAt`, 5));
  // Ogretmen silebilir, deger yazamaz, okuyamaz
  await can(set(TEACHER, `StudentAccounts/${ALI.uid}/keyCreatedAt`, null));
  await cannot(set(TEACHER, `StudentAccounts/${BOB.uid}/keyCreatedAt`, 5));
  await cannot(read(TEACHER, `StudentAccounts/${ALI.uid}/keyCreatedAt`));
  // Silindikten sonra Ali tekrar yazabilir (StudentSecrets hala var)
  await can(set(ALI, `StudentAccounts/${ALI.uid}/keyCreatedAt`, 6));
});

t("StudentNumbers: girisli herkes okur, girissiz okuyamaz", async () => {
  await can(read(BOB, `StudentNumbers/${ALI.no}`));
  await can(read(TEACHER, `StudentNumbers/${ALI.no}`));
  await cannot(read(null, `StudentNumbers/${ALI.no}`));
});

t("StudentNumbers: bos numara kendi uid'iyle alinir; alinmis numara / baskasi adina / gecersiz numara reddedilir", async () => {
  const NEW = { uid: "uid-new" };
  await can(set(NEW, "StudentNumbers/232804011", NEW.uid));
  await cannot(set(NEW, `StudentNumbers/${ALI.no}`, NEW.uid));                // alinmis
  await cannot(set(NEW, "StudentNumbers/232804012", ALI.uid));               // baskasi adina
  await cannot(set(null, "StudentNumbers/232804013", "x"));                  // girissiz
  for (const bad of ["12345", "1234567890123", "abc123456", "23280400a"]) {
    await cannot(set(NEW, `StudentNumbers/${bad}`, NEW.uid)).catch(() => { throw new Error(`gecersiz numara kabul edildi: ${bad}`); });
  }
});

t("StudentNumbers: sahibi kendi numarasini birakabilir, baskasininkini silemez", async () => {
  await cannot(set(BOB, `StudentNumbers/${ALI.no}`, null));
  await cannot(set(TEACHER, `StudentNumbers/${ALI.no}`, null));
  await can(set(ALI, `StudentNumbers/${ALI.no}`, null));
});

// ---------------------------------------------------------------------------
// StudentSecrets (gizli anahtar) ve "Cihazi sifirla"
// ---------------------------------------------------------------------------

t("StudentSecrets: kimse okuyamaz (sahibi ve ogretmen dahil)", async () => {
  for (const who of Object.values(ALL)) await cannot(read(who, `StudentSecrets/${ALI.uid}`));
  await cannot(read(TEACHER, "StudentSecrets"));
});

t("StudentSecrets: profil zinciri tamamsa bir kez yazilir; ikinci yazma, silme, bozuk anahtar reddedilir", async () => {
  await can(set(BOB, `StudentSecrets/${BOB.uid}`, { key: KEY44, createdAt: 1 }));
  await cannot(set(BOB, `StudentSecrets/${BOB.uid}`, { key: KEY44, createdAt: 2 }));     // ustune yazma
  await cannot(set(BOB, `StudentSecrets/${BOB.uid}`, null));                             // kendi silemez
  await cannot(set(ALI, `StudentSecrets/${BOB.uid}`, null));
  await seed();
  await cannot(set(BOB, `StudentSecrets/${BOB.uid}`, { key: "kisa", createdAt: 1 }));
  await cannot(set(BOB, `StudentSecrets/${BOB.uid}`, { key: KEY44 }));
  await cannot(set(BOB, `StudentSecrets/${BOB.uid}`, { key: KEY44, createdAt: 1, extra: 1 }));
  await cannot(set(ALI, `StudentSecrets/${BOB.uid}`, { key: KEY44, createdAt: 1 }));     // baskasi adina
});

t("StudentSecrets: yarim hesap (numarasi alinmamis profil) anahtar yazamaz", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.database().ref(`StudentNumbers/${BOB.no}`).remove();
  });
  await cannot(set(BOB, `StudentSecrets/${BOB.uid}`, { key: KEY44, createdAt: 1 }));
  await cannot(set(STRANGER, `StudentSecrets/${STRANGER.uid}`, { key: KEY44, createdAt: 1 }));   // profili yok
});

t("Cihazi sifirla: ogretmen tek guncellemede StudentSecrets + keyCreatedAt siler; ogrenci yapamaz", async () => {
  const reset = { [`StudentSecrets/${ALI.uid}`]: null, [`StudentAccounts/${ALI.uid}/keyCreatedAt`]: null };
  await cannot(db(BOB).ref().update(reset));
  await cannot(db(ALI).ref().update(reset));
  await can(db(TEACHER).ref().update(reset));
  // Sifirlamadan sonra Ali yeni anahtar yazabilir (yeni telefon)
  await can(set(ALI, `StudentSecrets/${ALI.uid}`, { key: KEY44, createdAt: 9 }));
  await can(set(ALI, `StudentAccounts/${ALI.uid}/keyCreatedAt`, 9));
  // Ogretmen silme yetkisini yazmaya cevirip anahtari degistiremez
  await cannot(set(TEACHER, `StudentSecrets/${ALI.uid}`, { key: KEY44, createdAt: 10 }));
});

// ---------------------------------------------------------------------------
// GUVENLIK: bir hesap birden fazla numara alip baskasi adina yoklamaya girebilir mi?
// (checkin.js ogrenciyi StudentAccounts.studentNo -> StudentNumbers zinciriyle tanir.)
// ---------------------------------------------------------------------------

t("GUVENLIK: numarasi olan ogrenci ikinci (kayitsiz arkadasinin) numarasini alamamali", async () => {
  const FRIEND_NO = "232804099";   // derse kayitli ama uygulamaya hic girmemis arkadas
  await cannot(set(ALI, `StudentNumbers/${FRIEND_NO}`, ALI.uid));
});

t("GUVENLIK: ogrenci profilini silip baska numarayla yeniden olusturamamali", async () => {
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}`, null));
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}/studentNo`, null));
});

t("duzeltme sonrasi mobil kayit akisi calisiyor (student_service.dart register + prepareDevice sirasi)", async () => {
  const NEW = { uid: "uid-yeni", no: "232804050" };
  // 1) numarayi al  2) profil  3) anahtar  4) keyCreatedAt
  await can(set(NEW, `StudentNumbers/${NEW.no}`, NEW.uid));
  await can(set(NEW, `StudentAccounts/${NEW.uid}`, { studentNo: NEW.no, name: "Yeni", email: "y@x.y", createdAt: 1 }));
  await can(set(NEW, `StudentSecrets/${NEW.uid}`, { key: KEY44, createdAt: 1 }));
  await can(set(NEW, `StudentAccounts/${NEW.uid}/keyCreatedAt`, 2));
  // Ayni numarayla profil tekrar yazilabilir (degismedigi surece), ad guncellenebilir
  await can(set(NEW, `StudentAccounts/${NEW.uid}/name`, "Yeni Ad"));
  await can(set(NEW, `StudentAccounts/${NEW.uid}/studentNo`, NEW.no));
  // Kayit hatasinda temizlik: numarayi birakabilir
  await can(set(NEW, `StudentNumbers/${NEW.no}`, null));
});

t("duzeltme sonrasi ogretmenin 'Cihazi sifirla'si ve ogrencinin keyCreatedAt yenilemesi calisiyor", async () => {
  await can(db(TEACHER).ref().update({ [`StudentSecrets/${ALI.uid}`]: null, [`StudentAccounts/${ALI.uid}/keyCreatedAt`]: null }));
  await can(set(ALI, `StudentSecrets/${ALI.uid}`, { key: KEY44, createdAt: 3 }));
  await can(set(ALI, `StudentAccounts/${ALI.uid}/keyCreatedAt`, 3));
});

t("GUVENLIK: kayit tamamlandiktan sonra profildeki studentNo degistirilememeli", async () => {
  const FRIEND_NO = "232804099";
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.database().ref(`StudentNumbers/${FRIEND_NO}`).set(ALI.uid);   // bir onceki adim basarili olsaydi
  });
  await cannot(set(ALI, `StudentAccounts/${ALI.uid}/studentNo`, FRIEND_NO));
});
