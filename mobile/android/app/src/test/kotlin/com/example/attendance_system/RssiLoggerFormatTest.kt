package com.example.attendance_system

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * RssiLogger CSV bicimi: basligi ve satir sablonu train.py'nin bekledigi sutunlarla ayni mi?
 *
 * RssiLogger nesnesi JUnit'te dogrudan calistirilamiyor: ilk kullanimda Build.MODEL (Android
 * sinifi, JUnit'te null) ve Log cagrilari var. Davranis testi icin Robolectric gerekir (bu
 * build.gradle.kts degisikligi demek, ekip karariyla). Bu yuzden burada KAYNAK DUZEYINDE
 * kontrol edilir: RssiLogger.kt'deki HEADER ve satir sablonu, train.py'deki COLUMNS ile.
 * Ayni kontrol Node tarafinda tests/contract/rssi_csv_format.test.js'te de var.
 *
 * DIKKAT: Talha'nin bilgisayarinda calisacak, Samet'te Flutter/Android SDK olmadigi icin
 * DENENMEDI. Calistirma (mobile/android klasorunde): gradlew.bat :app:testDebugUnitTest
 */
class RssiLoggerFormatTest {

    private val root: File by lazy {
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        while (dir != null && !File(dir, "ml/ml_pipeline/ml_pipeline/train.py").exists()) dir = dir.parentFile
        requireNotNull(dir) { "Proje koku bulunamadi" }
    }

    private val source by lazy {
        File(root, "mobile/android/app/src/main/kotlin/com/example/attendance_system/RssiLogger.kt").readText()
    }

    private fun header(): List<String> =
        Regex("""HEADER = "([^"]+)"""").find(source)!!.groupValues[1].split(",")

    @Test
    fun headerMatchesTrainPy() {
        val train = File(root, "ml/ml_pipeline/ml_pipeline/train.py").readText()
        val columns = Regex("""COLUMNS = \[([^\]]+)\]""").find(train)!!.groupValues[1]
            .split(",").map { it.trim().trim('"') }
        assertEquals(columns, header())
    }

    @Test
    fun rowTemplateHasSameColumnsInOrder() {
        // w.write("$time,android,$phoneModel,${b.id2.toInt()},${b.rssi},$label,$location,$carry")
        // Ham dizede (""") "\$" kacis DEGIL; dolar isareti ${'$'} ile yazilir. Regex'te ciplak $
        // "satir sonu" demek: duz dolar icin regex'e \$ gitmeli (2026-12-01, Talha buldu: NPE)
        val row = Regex("""w\.write\("(\${'$'}time,[^"]+)"\)""").find(source)!!.groupValues[1]
        val fields = row.split(",")
        assertEquals("sutun sayisi", header().size, fields.size)
        val expected = listOf("\$time", "android", "\$phoneModel", "\${b.id2.toInt()}", "\${b.rssi}", "\$label", "\$location", "\$carry")
        assertEquals(expected, fields)
    }

    @Test
    fun rawRssiNotRunningAverage() {
        // Ham RSSI yazilmali; ~20 sn ortalama (getRunningAverageRssi) yazilmamali (DEVELOPMENT.md)
        val write = Regex("""w\.write\("[^"]+"\)""").find(source)!!.value
        assertTrue(write.contains("b.rssi"))
        assertTrue(!write.contains("runningAverage", ignoreCase = true))
    }

    @Test
    fun safeTextRegexBlocksCsvBreakingCharacters() {
        // location/carry: sadece [a-z0-9_] (virgul, bosluk, satir sonu CSV'yi bozardi)
        val safe = Regex(Regex("""SAFE_TEXT = Regex\("([^"]+)"\)""").find(source)!!.groupValues[1].replace("\\\\", "\\"))
        for (ok in listOf("front_row", "door_inside_open", "corridor_10m", "walking_inside_closed")) assertTrue(ok, safe.matches(ok))
        for (bad in listOf("front row", "a,b", "Front", "kapı", "", "x".repeat(41), "a\nb")) assertTrue(bad, !safe.matches(bad))
    }

    @Test
    fun noNestedBlockCommentOpener() {
        // REGRESYON (2026-11-28, b77f823): Kotlin'de blok yorum icinde "/" + "*" yeni yorum acar, derleme bozulur
        val opens = Regex("""/\*""").findAll(source).count()
        val closes = Regex("""\*/""").findAll(source).count()
        assertEquals("RssiLogger.kt: /* ve */ sayisi esit olmali", opens, closes)
    }
}
