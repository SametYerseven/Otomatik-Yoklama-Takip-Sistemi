package com.example.attendance_system

import com.example.attendance_system.CheckInClient.Result
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * CheckInClient yanit yorumlama: SUNUCUNUN gercekten dondurebildigi her hata/sonuc
 * (functions/checkin.js'ten okunur) telefonda dogru siniflaniyor mu?
 * Sunucuya yeni bir neden eklenip Kotlin unutulursa bu test kirilir.
 *
 * DIKKAT: Talha'nin bilgisayarinda calisacak, Samet'te Flutter/Android SDK olmadigi icin
 * DENENMEDI. Calistirma (mobile/android klasorunde): gradlew.bat :app:testDebugUnitTest
 */
class CheckInClientContractTest {

    private val root: File by lazy {
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        while (dir != null && !File(dir, "functions/checkin.js").exists()) dir = dir.parentFile
        requireNotNull(dir) { "Proje koku bulunamadi (functions/checkin.js yok)" }
    }

    /** "permission-denied" -> "PERMISSION_DENIED" (FirebaseFunctionsException.Code adi) */
    private fun codeName(kebab: String) = kebab.uppercase().replace('-', '_')

    // docs/protocol.md bolum 6: telefonda beklenen siniflama
    private fun expected(code: String, reason: String): Class<out Result> = when {
        code == "failed-precondition" && reason == "no-key" -> Result.NoKey::class.java
        code == "resource-exhausted" -> Result.Failed::class.java   // gun bitince kendiliginden acilir
        else -> Result.Rejected::class.java
    }

    @Test
    fun everyServerErrorIsClassified() {
        val js = File(root, "functions/checkin.js").readText()
        val errors = Regex("""new CheckInError\("([a-z-]+)", "([a-z-]+)"\)""").findAll(js)
            .map { it.groupValues[1] to it.groupValues[2] }.toSet()
        // Protokoldeki tum nedenler kodda var mi?
        val reasons = errors.map { it.second }.toSet()
        for (r in listOf("unauthenticated", "invalid-argument", "not-student", "no-key", "unknown-room", "too-many-failures", "bad-code")) {
            assertTrue("checkin.js'te '$r' yok", r in reasons)
        }
        for ((code, reason) in errors) {
            val got = CheckInClient.classifyError(codeName(code), reason)
            assertEquals("$code / $reason", expected(code, reason), got.javaClass)
        }
    }

    @Test
    fun everyServerResultIsParsed() {
        val js = File(root, "functions/checkin.js").readText()
        val results = Regex("""result: "([a-z-]+)"""").findAll(js).map { it.groupValues[1] }.toSet()
        assertEquals(setOf("ok", "no-session", "duplicate"), results)
        for (r in results) {
            val parsed = CheckInClient.parseResponse(mapOf("result" to r))
            assertTrue("'$r' Failed sayildi", parsed !is Result.Failed)
        }
    }

    @Test
    fun indexJsMapsUnexpectedErrorsToInternal() {
        // index.js beklenmeyen hatayi "internal" yapar; telefon bunu ag hatasi gibi Failed saymali
        assertTrue(File(root, "functions/index.js").readText().contains("HttpsError(\"internal\", \"internal\")"))
        assertTrue(CheckInClient.classifyError("INTERNAL", "internal") is Result.Failed)
    }

    @Test
    fun noKeyOnlyWithFailedPrecondition() {
        // Anahtar yenileme (cihaz sifirlama) sadece gercek no-key'de tetiklenmeli
        assertTrue(CheckInClient.classifyError("PERMISSION_DENIED", "no-key") is Result.Rejected)
        assertTrue(CheckInClient.classifyError("FAILED_PRECONDITION", "unknown-room") is Result.Rejected)
        assertTrue(CheckInClient.classifyError("FAILED_PRECONDITION", null) is Result.Rejected)
        assertEquals(Result.NoKey, CheckInClient.classifyError("FAILED_PRECONDITION", "no-key"))
    }

    @Test
    fun malformedSuccessResponses() {
        assertTrue(CheckInClient.parseResponse("ok") is Result.Failed)
        assertTrue(CheckInClient.parseResponse(emptyMap<String, Any>()) is Result.Failed)
        assertTrue(CheckInClient.parseResponse(mapOf("result" to 1)) is Result.Failed)
        assertTrue(CheckInClient.parseResponse(mapOf("result" to "OK")) is Result.Failed)
        assertTrue(CheckInClient.parseResponse(listOf("ok")) is Result.Failed)
    }
}
