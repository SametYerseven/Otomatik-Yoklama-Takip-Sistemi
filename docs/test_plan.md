# Test Planı — Otomatik Yoklama Takip Sistemi

Yazıldı: 2026-11-29 (Samet). Bu belge hangi testin neyi kanıtladığını, testlerin nasıl
çalıştırıldığını ve otomatikleştirilemeyen durumlar için elle yapılacak kabul testlerini anlatır.

**Temel kural:** Hiçbir test canlı Firebase'e dokunmaz. Sunucu, kural ve panel testleri **Firebase
Emulator**'da çalışır (adresler hep `127.0.0.1`). Tarayıcı testleri `web/config.js`'i okumaz (sahte
ayar verilir) ve canlı Firebase adreslerine giden her isteği engeller. Gizli dosyalar (`config.h`,
`config.js`, `google-services.json`, `firebase_credentials.json`) okunmaz.

## 1. Hızlı başlangıç

İlk kurulum (bir kez, proje kökünde):

```powershell
cd functions; npm install; cd ..
cd tests; npm install; cd ..
```

`tests/` klasörünün kendi `package.json`'ı var (`@firebase/rules-unit-testing`, `firebase`,
`playwright 1.64.1`, ~225 MB, git'te yok). `functions/package.json`'a test paketi eklenmez, çünkü
o klasör Cloud Functions'a yüklenir. Playwright'ın Chromium'u bu sürüm için bilgisayarda yoksa:
`cd tests; npx playwright install chromium`.

Hepsini çalıştırmak (~3–6 dk; sonunda GEÇTİ/KALDI/ATLANDI tablosu yazılır):

```powershell
powershell -ExecutionPolicy Bypass -File run_all_tests.ps1
```

Seçenekler: `-Quick` (Emulator, tarayıcı ve yük testi yok, ~30 sn), `-SkipEsp32`, `-SkipLoad`,
`-SkipBrowser`, `-Port COM9`. Bulunamayan araçların testleri **atlanır** (kalmaz): g++, ESP32 kartı,
Python, Java/Firebase CLI, Playwright, Flutter, Android SDK. Kayıtlar: `tests\.tmp\` (git'te yok).

## 2. Hangi test neyi kanıtlıyor?

Durum sütunu: 2026-11-29'da Samet'in bilgisayarında `run_all_tests.ps1` sonucu.

### Aşama 1 — Sözleşme (ESP32, Kotlin ve sunucu aynı kodu üretiyor mu?)

| Test | Kanıtladığı | Çalıştırma | Durum |
|---|---|---|---|
| `tests/contract/protocol_contract.test.js` (9) | `docs/protocol.md` §11 vektörleri **belgeden okunur**, `functions/codes.js` aynısını hesaplar; `beacon.ino` öz-testindeki sabitler, `config_example.h` test anahtarı, Kotlin testindeki msg_s/S, UUID, 30 sn ve 150 sn sabitleri belgeyle aynı; `cross_vectors.txt` güncel | `node --test tests/contract/protocol_contract.test.js` | ✅ 9/9 |
| `tests/contract/esp32_host.test.js` (7) | `beacon.ino`'nun **gerçek** `classCode`, `selfTest`, `buildIBeaconPacket` fonksiyonları ve `ds3231.h`'in tarih hesabı g++ ile derlenip çalıştırılır: 27 vektörde C = codes.js; paket 30 bayt, UUID ve major/minor big-endian; DS3231 2026–2099 yaz-oku aynı, OSF temizleniyor, modül yokken okuma başarısız | `node --test tests/contract/esp32_host.test.js` (g++ gerekir; yoksa atlanır) | ✅ 7/7 |
| `tests/contract/esp32_serial_check.ps1` | **Gerçek kart:** Serial'deki her dilimde T kartın saatiyle tutarlı, bilgisayar saatine ±1 dilim içinde, C codes.js ile aynı (config.h'ta test anahtarı varsa), C her dilimde değişiyor, satırlar dilim başında ve ~30 sn arayla; açılış öz-testi (gerçek mbedtls) TAMAM | `powershell -ExecutionPolicy Bypass -File tests\contract\esp32_serial_check.ps1 -Port COM4` (Serial Monitor kapalı; kart RTS ile yeniden başlatılır, yayın ~1 sn kesilir) | ✅ 3 dilim eşleşti |
| `tests/contract/esp32_serial.test.js` (6) | Yukarıdaki betiğin karar mantığı, örnek çıktılarla (kart yokken de) | `node --test tests/contract/esp32_serial.test.js` | ✅ 6/6 |
| `ProtocolContractTest.kt` (2) | Kotlin `AttendanceCode` 24 çapraz vektörde ve belgedeki vektörde sunucuyla aynı msg_s ve S'yi üretir | Talha: `cd mobile/android; .\gradlew.bat :app:testDebugUnitTest` | ⚠️ **Denenmedi** |

Gerçek anahtarlı bir kartta (`new_room_key.ps1` sonrası) C, codes.js ile karşılaştırılamaz (config.h
okunmaz). Betik o zaman sadece saat, sıra ve öz-test kontrollerini yapar ve bunu not olarak yazar.

### Aşama 2 — Sunucu (`checkIn`)

| Test | Kanıtladığı | Durum |
|---|---|---|
| `functions/test/codes.test.js`, `checkin.test.js` (19, önceden vardı) | Temel akış, ±1 dilim, 10 hata sınırı | ✅ |
| `functions/test/checkin_edge.test.js` (26) | **Sınır:** dilimin son/ilk milisaniyesi, T+1 sonra T → duplicate, 9 hata sonrası doğru kod kabul, 10. hata hâlâ `bad-code`, 11. istek `too-many-failures` (doğru kodla bile), engelliyken kod hesabı yapılmıyor, UTC gün değişimi, sayılmayan hatalar (invalid-argument, not-student, no-key, unknown-room, no-session), rssi −127/20 kabul, −128/21/ondalık/metin/NaN red, room/classCode 0/65535, studentCode 44 karakter standart base64. **Saldırı:** başkasının S'si (Bob ← Ali), istekte fazladan `uid`/`studentNo`/`manual`, tekrar gönderim, derslik değiştirme (aynı anahtarla bile), oturum yok (`undefined`/`null`/`""`), öğretmen hesabı, kaba kuvvet, C ve S'nin ikisinin de her zaman hesaplanması, sadece kendi `Presence` düğümüne yazma | ✅ 26/26 |
| `tests/server/checkin_emulator.test.js` (8) | Gerçek fonksiyon + DB + Auth (Emulator): giriş yok → UNAUTHENTICATED, geçersiz token → 401, başkasının kodu, bozuk HTTP gövdeleri hiçbir zaman INTERNAL vermiyor, replay, öğrenci istemciden `Presence`/`CheckInFailures`/`RoomSecrets`'e erişemiyor; **güvenlik zinciri testi** (bkz. §3) | ✅ 8/8 (kural düzeltmesinden sonra) |
| `functions/test/emulator_smoke.js` (önceden vardı) | Uçtan uca temel zincir | ✅ |

Çalıştırma: `node --test functions/test/codes.test.js functions/test/checkin.test.js functions/test/checkin_edge.test.js`
ve `firebase emulators:exec --only auth,database,functions "node --test tests/server/checkin_emulator.test.js"`.

### Aşama 3 — Veritabanı kuralları

| Test | Kanıtladığı | Durum |
|---|---|---|
| `tests/rules/database_rules.test.js` (21) | `@firebase/rules-unit-testing` ile, ayrı Emulator ad alanında (`demo-yoklama-rules`). Roller: girişsiz, öğrenci, başka öğrenci, öğretmen, kaydı olmayan girişli kullanıcı. Panel düğümleri sadece öğretmen; `Teachers`/`Classrooms`/`MLPrediction`/`RFIDCards` kimse yazamaz; `TeacherAccounts` sadece kendi kaydı, kimse kendini öğretmen yapamaz; `RoomSecrets`/`CheckInFailures`/`MLKomut`/`MLSonuclar`/eski Türkçe düğümler/kök tamamen kapalı; `StudentAccounts` doğrulamaları; `keyCreatedAt` kuralları; `StudentNumbers` alma/bırakma/geçersiz numara; `StudentSecrets` kimse okuyamaz, bir kez yazılır, yarım hesap yazamaz; "Cihazı sıfırla" tek güncellemede çalışır; **3 güvenlik testi** (ikinci numara alınamaz, `studentNo` değişmez, profil silinemez) ve düzeltmenin mobil kayıt akışını / sıfırlamayı bozmadığını gösteren testler | ✅ 21/21 (kural düzeltmesinden sonra) |

Çalıştırma: `firebase emulators:exec --only database "node --test tests/rules/database_rules.test.js"`

### Aşama 4 — Web paneli

| Test | Kanıtladığı | Durum |
|---|---|---|
| `tests/web/is_in_class.test.js` (7) | `web/app.js`'teki **gerçek** `isInClass`/`lastSeenSeconds` (dosyadan kesilip çalıştırılır, app.js değişmez): tam 150 000 ms sınıfta, 150 001 ms değil; 2 gönderim kaçırılsa düşmez, 3'te düşer; süre `Store.serverNow()` ile; `manual` süreden etkilenmez; `lastSeen`'siz/metin/LEFT/eski MAC kaydı sınıfta değil; demo `phoneOff` öğrencisi | ✅ 7/7 |
| `tests/web/panel_demo.e2e.test.js` (8) | Chromium'da `/?demo=1`: girişsiz açılır, 5 ders, SE 3114 → derslik 203, aktif yoklamada 13 Sınıfta / 3 Ayrıldı / 2 Gelmedi, telefonu susan öğrenci "Ayrıldı" ve "son sinyal 4 dk önce", tarayıcıdaki isInClass 149/151 sn, elle ekleme, çıkış yoklaması (ML "dışarıda" dediği düşer), ders bitirme; JS hatası yok | ✅ 8/8 |
| `tests/web/panel_emulator.e2e.test.js` (6) | `/?emulator=1` + `functions/test/emulator_demo.js` (3 sahte telefon): EMULATOR etiketi, yanlış şifre reddi, öğretmen girişi, 3 öğrenci gerçek `checkIn` ile "Sınıfta", tarayıcı saati 200 sn ileri → 3'ü "Ayrıldı", geri → "Sınıfta" (150 sn kuralı canlı zincirde), ders bitince `Presence`/`System` silinir ve telefonlar `no-session` alır; canlıya istek yok | ✅ 6/6 |

Çalıştırma: `node --test tests/web/is_in_class.test.js`, `node --test tests/web/panel_demo.e2e.test.js`
(sayfanın CDN'leri için internet gerekir), `firebase emulators:exec --only auth,database,functions "node --test tests/web/panel_emulator.e2e.test.js"`.

### Aşama 5 — Yük

`tests/load/load_checkin.js`: 50 sahte telefon **aynı anda** 4 tur (doğru kod / aynı isteğin tekrarı /
güncel kodla, her 5.'si yanlış / sonraki dilimde doğru kod). Beklenen her cevap, isteğin
gönderildiği andaki dilime göre protokolden hesaplanır: ilk tur bir dilimden uzun sürerse tekrar
isteği `duplicate` değil `bad-code` almalıdır. Sonunda `Presence` kayıt sayısı ve hatalı deneme
sayaçları kontrol edilir; rapor `tests\.tmp\load_report.json`. `--phones 100` ile artırılabilir.

2026-11-29 sonuçları: 200 istek, **beklenmeyen hata yok**, 50/50 kayıt, sayaçlar doğru. Isınmış
işçilerle medyan 90–130 ms, p95 96–145 ms. İlk tur (soğuk) 18–36 sn sürüyor, çünkü Emulator her
eşzamanlı istek için yeni bir Node işçisi başlatıyor. Bilgisayar yoğunken bir çalıştırmada bu tur
5 dakikaya uzadı ve 2 istek bağlantı zaman aşımına (`fetch failed`) düştü; test bunu doğru
şekilde KALDI saydı, tekrar çalıştırmalarda olmadı. Gerçek sunucunun hızını göstermez; Emulator
`maxInstances: 10` sınırını da uygulamaz.

### Aşama 6 — ML

`tests/ml/test_train_smoke.py` (7): sahte CSV'ler (RssiLogger biçiminde, 2 gün × 2 telefon, iPhone
`0` satırları) geçici klasörde `train.py`'ye verilir: `--split day`/`phone`, `--plot`, tek gün uyarısı,
boş klasör ve eksik sütun anlaşılır mesajla (Traceback olmadan) durur, `model_phone.pkl` doğru
anahtarlarla oluşur ve tahmin yapar. Gerçek `model.pkl`/`model_phone.pkl`'ın SHA-256 özeti test
öncesi/sonrası karşılaştırılır. ✅ 7/7

Çalıştırma: `python tests/ml/test_train_smoke.py` (`python -m unittest` kullanma: kurulu
`ultralytics` paketinin `tests` modülü ad çakışması yapıyor).

### Aşama 7 — Mobil (⚠️ Talha'nın bilgisayarında çalışacak, **denenmedi**)

| Test | Kanıtladığı |
|---|---|
| `ProtocolContractTest.kt` (2) | bkz. Aşama 1 |
| `CheckInClientContractTest.kt` (5) | `functions/checkin.js`'teki **her** `CheckInError` nedeni ve sonuç (`ok`/`duplicate`/`no-session`) dosyadan okunup `CheckInClient`'ta doğru sınıflanıyor (no-key → NoKey, resource-exhausted → Failed, diğerleri → Rejected); bozuk başarı yanıtları Failed |
| `RssiLoggerFormatTest.kt` (5) | RssiLogger başlığı = train.py COLUMNS, satır şablonu aynı sırada 8 alan, ham RSSI (ortalama değil), `SAFE_TEXT` CSV bozan karakterleri engelliyor, `/*` regresyonu |
| `AttendanceCodeTest.kt`, `CheckInClientTest.kt` (önceden vardı) | Test vektörü, yanıt yorumlama |
| `mobile/test/data_collection_screen_test.dart` (6) | Veri toplama ekranı sahte `attendance/rssi_logger` kanalıyla: seçimler doğru `label/location/carry` ile `start` çağırıyor, kayıt sürerken seçimler kilitli, Durdur, **tüm** konum×kapı birleşimleri Kotlin `SAFE_TEXT`'e uyuyor, Paylaş/Sil (onaylı), native yoksa ve hata varsa mesaj |
| `mobile/test/widgets_test.dart` (5) | RingChart/ProgressBar kırpma ve eşik çizgisi, StatusChip, renk eşikleri web paneliyle aynı (%70/%80), tema |
| `mobile/test/logic_test.dart` (11) | %70 kuralı web ile aynı, devamsızlık hakkı, demo program (`current`/`next`/`records`), TrDate, DemoSettings, BeaconController en güçlü beacon ve "sabit uzunluklu liste" regresyonu |

Çalıştırma (Talha): `cd mobile/android; .\gradlew.bat :app:testDebugUnitTest` ve `cd mobile; flutter test`.
İlk çalıştırmada derleme hatası çıkarsa testin yazımıdır (Samet'te derlenemedi); düzeltilip
sonucu bu tabloya yazılmalı. **RssiLogger'ın davranışı** (dosyaya gerçekten yazma) JUnit'te
çalışmaz (`Build.MODEL`, `Log` Android sınıfları); bunun için Robolectric gerekir, bu da
`build.gradle.kts` değişikliği demek (ekip kararı). Şimdilik kaynak düzeyinde kontrol var; ayrıca
`tests/contract/rssi_csv_format.test.js` (4) aynı sözleşmeyi Node'da da kontrol eder (✅ 4/4).

### Aşama 8 — Regresyon

`tests/regression/guide_regressions.test.js` (19): DEVELOPMENT.md'deki geçmiş hatalar ve kurallar.
Kotlin blok yorumu içinde `/*` (b77f823), uygulama simgeleri git'te (eski `*.png` kuralı), gizli
dosyalar git'te değil, commit'lerde ortak yazar satırı yok, `permission_handler 12.0.1`,
`kotlin.incremental=false`, `foregroundServiceType=location` + `tools:replace`, BoM 35.2.0 ve
JUnit'te `android.*` yok, `authChanges` alan (getter değil) ve `AuthGate` sırası, platform
listelerinin kopyalanması, iBeacon parser, ESP32 bağlantısız yayın (GATT/Wi-Fi/Firebase yok),
fonksiyonda tetikleyici yok + `maxInstances` (maliyet kuralı 1), eski `class-code`/`student-code`
nedenleri yok, MAC yazılmıyor, `firebase.json` ayarları, anonim giriş yok, `?emulator=1` sadece
localhost'ta, Aşama 3 düğümleri kurallarda kapalı. ✅ 19/19

## 3. Testlerin bulduğu sorun (2026-11-29'da kurallarda düzeltildi, **canlıya YAYINLANMADI**)

**Bir öğrenci, uygulamaya kayıt olmamış bir arkadaşını kendi telefonuyla yoklamaya yazdırabiliyordu.**

> **Durum:** Düzeltme `firebase/database.rules.json`'da yapıldı ve Emulator'da test edildi (3 güvenlik
> testi + kayıt akışı ve "Cihazı sıfırla"nın bozulmadığını gösteren 3 yeni test geçiyor). Canlı
> veritabanında **hâlâ eski kurallar** var: Blaze'e geçişte `checkIn` ile birlikte yayınlanacak
> (Console → Realtime Database → Kurallar'a yapıştırma ya da `firebase deploy --only database`).
> Yayınlanana kadar açık canlıda duruyor; ancak `checkIn` de henüz canlıda olmadığı için şu an
> yoklamaya yazdırma mümkün değil.

- Testler: `database_rules.test.js` → "GUVENLIK: numarası olan öğrenci ikinci numarayı alamamalı",
  "GUVENLIK: profildeki studentNo değiştirilememeli"; `checkin_emulator.test.js` → "GUVENLIK: tek
  hesap ... yoklamaya yazdıramamalı" (Emulator'da zincirin tamamı denendi: `checkIn` → `ok`).
- Nasıl: Kurallar, girişli herkesin **boş** bir `StudentNumbers/{no}`'yu kendi uid'ine almasına ve
  profilindeki `studentNo`'yu kendine ait herhangi bir numaraya çevirmesine izin veriyor. Öğrenci
  REST ile (web API anahtarı herkese açık) arkadaşının numarasını alıp profilini ona çevirir,
  `checkIn` çağırır, sonra geri çevirir. `checkin.js` zinciri (uid → studentNo → StudentNumbers)
  doğru kontrol ediyor, ama zincirin kendisi değiştirilebiliyor. Mobil uygulama `studentNo`'yu kayıttan
  sonra hiç değiştirmiyor ve profili silmiyor; yani açık sadece kurallarda.
- Yapılan düzeltme (sadece `firebase/database.rules.json`; uygulama kodu değişmedi):
  1. `StudentAccounts/$uid/studentNo` `.validate`'e `(!data.exists() || data.val() === newData.val())`:
     numara kayıttan sonra değişmez.
  2. `StudentAccounts/$uid` `.write`'a `&& newData.exists()`: sahibi profilini silip başka
     numarayla yeniden oluşturamaz.
  3. `StudentNumbers/$studentNo` alma koşuluna `&& !root.child('StudentAccounts').child(auth.uid).child('studentNo').exists()`:
     profili olan biri ikinci numara alamaz.
  Uygulamanın kayıt sırası (numara al → profil → anahtar → `keyCreatedAt`), kayıt hatasında numarayı
  bırakma ve öğretmenin "Cihazı sıfırla"sı bu kurallarla çalışmaya devam ediyor (testli).

### Bilinen sınırlar (düzeltmeden sonra da geçerli)

- **İkinci hesapla arkadaşın numarasını baştan kaydetmek:** Bir öğrenci ikinci bir e-posta ve ikinci
  bir telefonla, uygulamaya henüz kaydolmamış bir arkadaşının numarasını baştan kaydedebilir ve o
  telefonu sınıfa getirerek arkadaşını yoklamaya yazdırabilir. Kurallar sadece "bir numara tek hesaba"
  ve "bir hesap tek numaraya" kuralını sağlar; numaranın gerçekten o öğrenciye ait olduğunu bilemez.
  Bunu tam çözmek için numaranın öğrenciye ait olduğunun doğrulanması gerekir: okul e-postası
  (or. `<numara>@ogr.cbu.edu.tr` ile kayıt ve e-posta doğrulaması) ya da öğretmenin öğrenci listesiyle
  eşleştirme (öğretmen onayı). Raporda kısıt olarak yazılmalı.
- **Profil yazılmadan önce birden çok numara almak:** Kayıt sırasında profil henüz yokken bir hesap
  birden fazla boş numarayı alabilir. Bu numaralar yoklamada kullanılamaz (profil tek numaraya
  bağlanır ve değişmez), ama arkadaşın kaydını engeller; öğretmen Console'dan `StudentNumbers/{no}`'yu
  silerek çözer.

## 4. Testlerin kanıtlamadığı şeyler

- Emulator ≠ canlı: ID token imza doğrulaması, App Check, `maxInstances`, gerçek gecikme ve
  soğuk başlangıç süreleri Emulator'da farklı. Blaze'e geçip deploy edince kısa bir canlı duman
  testi (tek telefonla) yapılmalı.
- `BeaconApp` henüz `CheckInClient`'a bağlı değil: telefonun 60 sn'de bir, en güçlü beacon'la ve
  `no-key` sonrası anahtar yenilemeyle göndermesi **test edilmedi** (kod yok). Bağlanınca Kotlin
  testleri ve aşağıdaki kabul testleri bu kısmı kapsamalı.
- Kotlin ve Flutter testleri yazıldı ama **hiç çalıştırılmadı**.
- iOS kapsam dışı (mimari karar 6): iOS için test yok.
- ML: gerçek ölçüm verisi yok; duman testi sadece `train.py`'nin çökmediğini ve doğru dosya
  ürettiğini gösterir, modelin gerçek sınıfta doğruluğunu göstermez.
- Röle saldırısı ve "telefonunu arkadaşına veren öğrenci" bilinen sınırlar (protocol.md §10); testi yok.

## 5. Elle kabul testi kontrol listesi

Gerçek ESP32 + Android telefon gerektirir. Her satırı yapan kişi tarih, telefon modeli ve sonucu
yazar. ⏳ işaretli satırlar `BeaconApp` → `checkIn` bağlantısı ve canlıya yayın (ya da Kotlin'de
`useEmulator`) yapılınca anlamlı olur; o zamana kadar bildirim/ekran kısmı denenebilir.

Ön koşullar: ESP32'de `beacon.ino`, DS3231 saati ayarlı (`esp32_serial_check.ps1` GEÇTİ), derslik
203 için `RoomSecrets` ve `config.h` aynı anahtar, panelde derslik 203'te yoklama başlatılmış,
öğrencinin hesabı ve anahtarı var.

| # | Senaryo | Adımlar | Beklenen | Tarih / telefon / sonuç |
|---|---|---|---|---|
| K1 | **Gerçek sınıf, normal kullanım** | Telefon elde, uygulama açık; sınıfa gir, 5 dk otur, çık | "Sınıfa girdin" bildirimi ≤ 30 sn; ⏳ panelde ≤ 90 sn içinde "Sınıfta"; çıktıktan sonra 2,5–3,5 dk içinde "Ayrıldı" | |
| K2 | **Telefon cepte** | K1'i telefon cepte, ekran kapalı tekrarla | Aynı; ⏳ `Presence.rssi` değerleri elde olana göre birkaç dB zayıf ama sürekli güncelleniyor | |
| K3 | **Uygulama kapalı** | Uygulamayı son uygulamalardan kaydırıp kapat, sınıfa gir | "Yoklama aktif" kalıcı bildirimi duruyor, giriş/çıkış bildirimleri geliyor; ⏳ panel "Sınıfta" | |
| K4 | **Telefon yeniden başlatıldı** | Telefonu kapat-aç, uygulamayı **açmadan** sınıfa gir | `BeaconApp.onCreate` taramayı kendisi başlatıyor: bildirimler geliyor; ⏳ panel "Sınıfta" | |
| K5 | **Pil tasarrufu** | Samsung: Ayarlar → Pil → Güç tasarrufu açık; ayrıca uygulama "Kısıtlı" pil modunda; 30 dk bekle | Profil → İzinler'de pil uyarısı görünüyor; kısıtlıyken gönderimin kesilip kesilmediği not edilir (kesiliyorsa öğrenciye "Kısıtlamasız" talimatı) | |
| K6 | **Telefonun interneti kesildi** | Sınıftayken uçak modu (Bluetooth açık kalsın) 3 dk, sonra aç | ⏳ ~2,5 dk sonra "Ayrıldı", internet gelince ≤ 1 dk içinde tekrar "Sınıfta"; kuyruklanmış eski istek yok | |
| K7 | **İki telefon, aynı hesap** | A telefonunda kayıtlı hesapla B telefonunda giriş yap | B'de cihaz eşleştirme engeli ve açıklayıcı uyarı; B anahtar üretemiyor; ⏳ B'den `checkIn` `no-key`/red; A çalışmaya devam ediyor | |
| K8 | **Cihazı sıfırla** | Panel → Öğrenciler → öğrenci → "Cihazı sıfırla"; sonra B telefonunda giriş | B yeni anahtar üretiyor ve çalışıyor; A'nın eski anahtarı geçersiz (⏳ A'dan `checkIn` red, Kotlin anahtar yenilemeye çalışıyor ama `bound_uid` nedeniyle A başka hesaba geçemiyor) | |
| K9 | **Aynı telefonda sıfırlama** | Sıfırla, aynı telefonda uygulamayı aç | `prepareDevice` eski anahtarı silip yenisini üretiyor; ⏳ uygulama kapalıyken sıfırlandıysa Kotlin `no-key` alınca yeniliyor | |
| K10 | **Kapı sınırı** | Kapı yanı sırada otur / kapının hemen önünde dur (kapı açık ve kapalı), her biri 3 dk | Kapı önündeyken "Sınıfta" görünüp görünmediği not edilir (ML modeli gelene kadar bilinen sınır) | |
| K11 | **ESP32 elektrik kesintisi** | ESP32'nin elektriğini 10 dk kes, geri ver | DS3231 saati korunuyor, Serial'de öz-test TAMAM ve doğru T; ⏳ telefonlar 1 dk içinde yeniden yoklamaya giriyor | |
| K12 | **Bluetooth / konum kapalı** | Telefonda Bluetooth'u, sonra konumu kapat | Uygulama açık bir uyarı gösteriyor; açınca tarama kendiliğinden sürüyor | |
| K13 | **Kalabalık sınıf** | 10+ telefon aynı anda sınıfta | Hepsi "Sınıfta" (yayın modelinde kişi sınırı yok); panelde gecikme yok | |

Sonuçlar bu tabloya yazılıp commit edilebilir; başarısız satır için ne görüldüğü (ekran görüntüsü,
saat, `Presence` kaydı) not edilmelidir.
