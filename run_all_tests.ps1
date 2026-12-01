# TUM TESTLER (regresyon): docs/test_plan.md'deki testleri tek komutla calistirir, sonda ozet tablo yazar.
# Canli Firebase'e DOKUNMAZ: sunucu testleri Firebase Emulator'da calisir.
#
# Kullanim (proje kokunde):
#   powershell -ExecutionPolicy Bypass -File run_all_tests.ps1            # hepsi (~5-6 dk)
#   powershell -ExecutionPolicy Bypass -File run_all_tests.ps1 -Quick     # Emulator, tarayici ve yuk testi yok (~30 sn)
#   powershell -ExecutionPolicy Bypass -File run_all_tests.ps1 -Port COM9 # ESP32 baska portta
#   powershell -ExecutionPolicy Bypass -File run_all_tests.ps1 -SkipEsp32 -SkipLoad
#   powershell -ExecutionPolicy Bypass -File run_all_tests.ps1 -LoadPhones 20   # yavas bilgisayarda yuk testi
#     (2026-12-01 Talha: 50 telefonda Emulator "Failed to load function" verip 900 sn'de zaman asimina
#      dustu; Samet'te 50 gecti. Emulator'un ayni anda cok fonksiyon kopyasi acmasiyla ilgili, checkIn degil.)
#
# Bulunamayan araclarin testleri ATLANIR (kalmaz): g++, ESP32 karti, Python, Java/Firebase CLI,
# Playwright, Flutter, Android SDK. Cikis kodu: herhangi bir adim KALDI ise 1, yoksa 0.
param(
    [switch]$Quick,
    [switch]$SkipEsp32,
    [switch]$SkipLoad,
    [switch]$SkipBrowser,
    [string]$Port = "COM4",
    [int]$LoadPhones = 50
)

$ErrorActionPreference = "Continue"
$root = $PSScriptRoot
Set-Location $root
$tmp = Join-Path $root "tests\.tmp"
New-Item -ItemType Directory -Force $tmp | Out-Null
$results = New-Object System.Collections.Generic.List[object]
$started = Get-Date

function Add-Result($name, $status, $note) {
    $results.Add([pscustomobject]@{ Adim = $name; Sonuc = $status; Not = $note })
}

function Test-Command($name) {
    return [bool](Get-Command $name -ErrorAction SilentlyContinue)
}

# node --test ciktisindan "pass N / fail N / skipped N" ozeti
function Get-NodeCounts($text) {
    # Ozet satirlari: "i pass 9" (test adlari "(12ms)" ile bittigi icin karismaz)
    $p = if ($text -match "(?m)\bpass (\d+)\s*$") { $Matches[1] } else { "0" }
    $f = if ($text -match "(?m)\bfail (\d+)\s*$") { $Matches[1] } else { "0" }
    $s = if ($text -match "(?m)\bskipped (\d+)\s*$") { $Matches[1] } else { "0" }
    return "$p gecti, $f kaldi, $s atlandi"
}

# Bir komutu calistirir, ciktisini dosyaya ve ekrana yazar; cikis kodunu dondurur
function Invoke-Step($title, $logName, [scriptblock]$block) {
    Write-Host ""
    Write-Host "===== $title =====" -ForegroundColor Cyan
    $log = Join-Path $tmp $logName
    & $block 2>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $log | Out-Host
    $code = $LASTEXITCODE
    # Tee-Object (PowerShell 5.1) UTF-16 yazar; Get-Content kodlamayi BOM'dan anlar
    return @{ Code = $code; Text = (Get-Content $log -Raw) }
}

if (-not (Test-Command "node")) {
    Write-Host "Node.js bulunamadi; testlerin cogu Node ile calisiyor. https://nodejs.org" -ForegroundColor Red
    exit 1
}

# ---------------------------------------------------------------- 1. Node birim + sozlesme + regresyon
$unitFiles = @(
    "functions/test/codes.test.js",
    "functions/test/checkin.test.js",
    "functions/test/checkin_edge.test.js",
    "tests/contract/protocol_contract.test.js",
    "tests/contract/esp32_serial.test.js",
    "tests/contract/rssi_csv_format.test.js",
    "tests/web/is_in_class.test.js",
    "tests/regression/guide_regressions.test.js"
)
$r = Invoke-Step "Birim, sozlesme ve regresyon testleri (Node)" "unit.log" { node --test @unitFiles }
Add-Result "Node: sunucu birim + sozlesme + panel isInClass + regresyon" $(if ($r.Code -eq 0) { "GECTI" } else { "KALDI" }) (Get-NodeCounts $r.Text)

# ---------------------------------------------------------------- 2. ESP32 kodu bilgisayarda (g++)
if (Test-Command "g++") {
    $r = Invoke-Step "ESP32 kodu bilgisayarda (g++)" "esp32_host.log" { node --test tests/contract/esp32_host.test.js }
    Add-Result "ESP32 kodu bilgisayarda (g++ + codes.js)" $(if ($r.Code -eq 0) { "GECTI" } else { "KALDI" }) (Get-NodeCounts $r.Text)
} else {
    Add-Result "ESP32 kodu bilgisayarda (g++ + codes.js)" "ATLANDI" "g++ yok"
}

# ---------------------------------------------------------------- 3. Gercek ESP32 (Serial)
if ($SkipEsp32) {
    Add-Result "Gercek ESP32 ($Port) T ve C" "ATLANDI" "-SkipEsp32"
} else {
    $r = Invoke-Step "Gercek ESP32 ($Port)" "esp32_serial_run.log" { powershell -ExecutionPolicy Bypass -File tests\contract\esp32_serial_check.ps1 -Port $Port }
    $status = switch ($r.Code) { 0 { "GECTI" } 77 { "ATLANDI" } default { "KALDI" } }
    $same = ([regex]::Matches($r.Text, "TAMAM\s+T=\d+: kartin C=")).Count
    $note = if ($r.Text -match "ATLANDI: ([^\r\n]+)") { $Matches[1] }
            elseif ($r.Text -match "NOT\s+(config\.h'ta gercek[^\r\n]*)") { $Matches[1] }
            elseif ($same -gt 0) { "$same dilimde kartin C'si codes.js ile ayni" } else { "" }
    Add-Result "Gercek ESP32 ($Port) T ve C" $status $note
}

# ---------------------------------------------------------------- 4. ML duman testi
$python = if (Test-Command "python") { "python" } elseif (Test-Command "py") { "py" } else { $null }
if ($python) {
    $r = Invoke-Step "ML: train.py duman testi" "ml.log" { & $python tests/ml/test_train_smoke.py }
    $note = if ($r.Text -match "Ran (\d+) tests?") { "$($Matches[1]) test" } else { "" }
    Add-Result "ML: train.py duman testi (gecici klasor)" $(if ($r.Code -eq 0) { "GECTI" } else { "KALDI" }) $note
} else {
    Add-Result "ML: train.py duman testi (gecici klasor)" "ATLANDI" "Python yok"
}

# ---------------------------------------------------------------- 5. Panel demo modu (Playwright)
$hasPlaywright = Test-Path (Join-Path $root "tests\node_modules\playwright")
if ($Quick -or $SkipBrowser) {
    Add-Result "Panel ?demo=1 (Playwright)" "ATLANDI" "-Quick / -SkipBrowser"
} elseif (-not $hasPlaywright) {
    Add-Result "Panel ?demo=1 (Playwright)" "ATLANDI" "cd tests; npm install"
} else {
    $r = Invoke-Step "Panel ?demo=1 (Playwright)" "panel_demo.log" { node --test tests/web/panel_demo.e2e.test.js }
    $status = if ($r.Code -ne 0) { "KALDI" } elseif ($r.Text -match "(?m)\bpass 0\s*$") { "ATLANDI" } else { "GECTI" }
    Add-Result "Panel ?demo=1 (Playwright)" $status (Get-NodeCounts $r.Text)
}

# ---------------------------------------------------------------- 6. Emulator gerektirenler
$emuNames = @("Emulator: emulator_smoke.js (mevcut uctan uca)", "Emulator: checkIn saldiri testleri", "Emulator: veritabani kurallari",
              "Emulator: panel ?emulator=1 (Playwright)", "Emulator: yuk testi (50 telefon)")
if ($Quick) {
    foreach ($n in $emuNames) { Add-Result $n "ATLANDI" "-Quick" }
} elseif (-not (Test-Command "firebase") -or -not (Test-Command "java")) {
    foreach ($n in $emuNames) { Add-Result $n "ATLANDI" "Firebase CLI ya da Java yok" }
} elseif (-not (Test-Path (Join-Path $root "functions\node_modules"))) {
    foreach ($n in $emuNames) { Add-Result $n "ATLANDI" "cd functions; npm install" }
} else {
    $suiteArgs = @()
    if ($SkipLoad) { $suiteArgs += "--skip-load" } else { $suiteArgs += "--phones $LoadPhones" }
    if ($SkipBrowser -or -not $hasPlaywright) { $suiteArgs += "--skip-browser" }
    $inner = ("node tests/run_emulator_suite.js " + ($suiteArgs -join " ")).Trim()
    $resultFile = Join-Path $tmp "emulator_results.json"
    if (Test-Path $resultFile) { Remove-Item $resultFile -Force }
    Write-Host ""
    Write-Host "===== Firebase Emulator testleri (ayrintilar: tests\.tmp\emulator_suite.log) =====" -ForegroundColor Cyan
    # Emulator kayitlari cok uzun: ekrana degil dosyaya
    cmd /c "firebase emulators:exec --only auth,database,functions `"$inner`" > `"$tmp\emulator_suite.log`" 2>&1"
    if (Test-Path $resultFile) {
        $emu = Get-Content $resultFile -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($e in $emu) {
            $status = switch ($e.status) { "pass" { "GECTI" } "skip" { "ATLANDI" } default { "KALDI" } }
            $note = if ($e.note) { $e.note } elseif ($e.pass -or $e.fail) { "$($e.pass) gecti, $($e.fail) kaldi" } else { "" }
            if ($e.failing -and $e.failing.Count -gt 0) { $note = "$note; kalan: $($e.failing -join ' | ')" }
            Add-Result $e.name $status $note
        }
    } else {
        foreach ($n in $emuNames) { Add-Result $n "KALDI" "Emulator baslatilamadi; tests\.tmp\emulator_suite.log'a bak" }
    }
}

# ---------------------------------------------------------------- 7. Kotlin JUnit (Talha'nin bilgisayari)
$gradlew = Join-Path $root "mobile\android\gradlew.bat"
$sdk = $env:ANDROID_HOME -or $env:ANDROID_SDK_ROOT -or (Test-Path (Join-Path $root "mobile\android\local.properties"))
if ((Test-Path $gradlew) -and $sdk -and -not $Quick) {
    $r = Invoke-Step "Kotlin JUnit (gradlew)" "kotlin.log" { Push-Location mobile\android; .\gradlew.bat :app:testDebugUnitTest; $code = $LASTEXITCODE; Pop-Location; cmd /c "exit $code" }
    Add-Result "Kotlin JUnit (AttendanceCode, CheckInClient, RssiLogger bicimi, sozlesme)" $(if ($r.Code -eq 0) { "GECTI" } else { "KALDI" }) "rapor: mobile\build\app\reports\tests\"
} else {
    $why = if ($Quick) { "-Quick" } else { "Android SDK / gradlew.bat yok (Talha'nin bilgisayarinda calisir)" }
    Add-Result "Kotlin JUnit (AttendanceCode, CheckInClient, RssiLogger bicimi, sozlesme)" "ATLANDI" $why
}

# ---------------------------------------------------------------- 8. Flutter widget testleri (Talha'nin bilgisayari)
if ((Test-Command "flutter") -and -not $Quick) {
    $r = Invoke-Step "Flutter widget testleri" "flutter.log" { Push-Location mobile; flutter test; $code = $LASTEXITCODE; Pop-Location; cmd /c "exit $code" }
    Add-Result "Flutter widget testleri (mobile/test)" $(if ($r.Code -eq 0) { "GECTI" } else { "KALDI" }) ""
} else {
    $why = if ($Quick) { "-Quick" } else { "Flutter yok (Talha'nin bilgisayarinda calisir)" }
    Add-Result "Flutter widget testleri (mobile/test)" "ATLANDI" $why
}

# ---------------------------------------------------------------- Ozet
$elapsed = [int]((Get-Date) - $started).TotalSeconds
Write-Host ""
Write-Host "=================================== OZET ===================================" -ForegroundColor Cyan
foreach ($row in $results) {
    $color = switch ($row.Sonuc) { "GECTI" { "Green" } "KALDI" { "Red" } default { "Yellow" } }
    Write-Host ("{0,-8} {1,-62} {2}" -f $row.Sonuc, $row.Adim, $row.Not) -ForegroundColor $color
}
$pass = @($results | Where-Object { $_.Sonuc -eq "GECTI" }).Count
$fail = @($results | Where-Object { $_.Sonuc -eq "KALDI" }).Count
$skip = @($results | Where-Object { $_.Sonuc -eq "ATLANDI" }).Count
Write-Host "-----------------------------------------------------------------------------"
Write-Host "Adim: $pass gecti, $fail kaldi, $skip atlandi   (sure $elapsed sn, kayitlar: tests\.tmp\)"
if ($fail -gt 0) { exit 1 } else { exit 0 }
