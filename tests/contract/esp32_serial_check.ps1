# GERCEK ESP32 KONTROLU (asama 1): kartin Serial ciktisini okuyup T ve C'yi functions/codes.js ile karsilastirir.
# Kartta esp32/beacon/beacon.ino yuklu, DS3231 bagli ve saati ayarli olmali.
# Arduino Serial Monitor KAPALI olmali (ayni anda iki program portu acamaz).
# Kullanim (proje kokunde):
#   powershell -ExecutionPolicy Bypass -File tests\contract\esp32_serial_check.ps1 -Port COM4
# Baslangicta kart RTS ile yeniden baslatilir (acilis oz-testini gormek icin; yayin ~1 sn kesilir).
# Yeniden baslatmadan dinlemek icin: -NoReset
# Cikis kodu: 0 = gecti, 1 = kaldi, 77 = atlandi (kart bagli degil / port mesgul / beacon.ino ciktisi yok)
param(
    [string]$Port = "COM4",
    [int]$Seconds = 75,     # 3 dilim satiri icin yeterli (acilis + 2 x 30 sn)
    [switch]$NoReset
)

$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$tmp = Join-Path $root "tests\.tmp"
New-Item -ItemType Directory -Force $tmp | Out-Null
$capture = Join-Path $tmp "esp32_serial.log"

if (-not ([System.IO.Ports.SerialPort]::GetPortNames() -contains $Port)) {
    Write-Host "ATLANDI: $Port bulunamadi (kart bagli degil). Bagli portlar: $([System.IO.Ports.SerialPort]::GetPortNames() -join ', ')"
    exit 77
}

$serial = New-Object System.IO.Ports.SerialPort $Port, 115200
$serial.DtrEnable = $false   # IO0 yuksek: normal acilis (indirme modu degil)
$serial.RtsEnable = $false
try {
    $serial.Open()
} catch {
    Write-Host "ATLANDI: $Port acilamadi ($($_.Exception.Message)). Arduino Serial Monitor acik olabilir; kapatip tekrar dene."
    exit 77
}

if (-not $NoReset) {
    # esptool'un "hard reset"i: RTS -> EN dusuk (reset), sonra birak
    $serial.RtsEnable = $true
    Start-Sleep -Milliseconds 150
    $serial.RtsEnable = $false
}
$serial.DiscardInBuffer()

Write-Host "$Port dinleniyor ($Seconds sn'ye kadar; 3 dilim satiri gelince erken biter)..."
$lines = New-Object System.Collections.Generic.List[string]
$slotLines = 0
$buffer = ""
$started = Get-Date
$until = $started.AddSeconds($Seconds)
try {
    while ((Get-Date) -lt $until -and $slotLines -lt 3) {
        # Ilk 15 sn'de tek satir bile gelmediyse kart sessiz: beklemeye gerek yok
        if ($lines.Count -eq 0 -and ((Get-Date) - $started).TotalSeconds -gt 15) { break }
        Start-Sleep -Milliseconds 100
        # ReadLine kullanilmiyor: zaman asiminda yarim satiri tekrar tekrar donduruyor
        $chunk = $serial.ReadExisting()
        if (-not $chunk) { continue }
        $buffer += $chunk
        while (($i = $buffer.IndexOf("`n")) -ge 0) {
            $text = $buffer.Substring(0, $i).TrimEnd("`r")
            $buffer = $buffer.Substring($i + 1)
            if ($text.Trim() -eq "") { continue }
            $ms = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
            $lines.Add("$ms`t$text")
            Write-Host "  $text"
            if ($text -match "\| dilim T=\d+ \| sinif kodu C=\d+") { $slotLines++ }
        }
    }
} finally {
    $serial.Close()
}

[System.IO.File]::WriteAllLines($capture, $lines)
Write-Host ""
node (Join-Path $root "tests\contract\esp32_serial.js") $capture
exit $LASTEXITCODE
