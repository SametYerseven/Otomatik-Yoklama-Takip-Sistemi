package com.example.attendance_system

import java.io.File
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * SOZLESME TESTI (Kotlin tarafi): sunucunun (functions/codes.js) urettigi vektorler
 * tests/contract/cross_vectors.txt dosyasinda; Kotlin AttendanceCode ayni msg_s ve S'yi
 * uretmeli. Ayrica docs/protocol.md bolum 11'deki degerler belgeden okunur.
 *
 * DIKKAT: Talha'nin bilgisayarinda calisacak, Samet'te Flutter/Android SDK olmadigi icin
 * DENENMEDI. Calistirma (mobile/android klasorunde): gradlew.bat :app:testDebugUnitTest
 *
 * Keystore bilgisayarda yok: StudentKeyStore.sign() ile ayni algoritma (HmacSHA256) burada
 * anahtar elle verilerek hesaplanir; test edilen sey AttendanceCode.studentMessage bayt duzeni.
 * java.util.Base64 kullanilir (android.util.Base64 JUnit'te calismaz).
 */
class ProtocolContractTest {

    /** Calisma klasorunden yukari dogru proje kokunu (docs/protocol.md olan klasor) bulur. */
    private val root: File by lazy {
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        while (dir != null && !File(dir, "docs/protocol.md").exists()) dir = dir.parentFile
        requireNotNull(dir) { "Proje koku bulunamadi (docs/protocol.md yok)" }
    }

    private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }
    private fun unhex(s: String) = ByteArray(s.length / 2) { s.substring(2 * it, 2 * it + 2).toInt(16).toByte() }

    private fun hmac(key: ByteArray, message: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(key, "HmacSHA256"))
            doFinal(message)
        }

    @Test
    fun crossVectorsFromServerMatch() {
        val file = File(root, "tests/contract/cross_vectors.txt")
        assertTrue("cross_vectors.txt yok: node tests/contract/cross_vectors.js --write", file.exists())
        val rows = file.readLines().filter { it.startsWith("S ") }
        assertTrue("S satiri yok", rows.size >= 20)
        for (row in rows) {
            // S <anahtarHex> <major> <C> <msgSHex> <sBase64>
            val p = row.split(" ")
            val keyHex = p[1]
            val major = p[2]
            val code = p[3]
            val msgHex = p[4]
            val sBase64 = p[5]
            val msg = AttendanceCode.studentMessage(major.toInt(), code.toInt())
            assertEquals("msg_s major=$major C=$code", msgHex, hex(msg))
            val s = Base64.getEncoder().encodeToString(hmac(unhex(keyHex), msg))
            assertEquals("S major=$major C=$code", sBase64, s)
            assertEquals(44, s.length)
        }
    }

    @Test
    fun protocolDocumentVectorsMatch() {
        val md = File(root, "docs/protocol.md").readText()
        val section = md.substring(md.indexOf("## 11. Test vekt"))
        fun row(name: String): String {
            val line = section.lines().first { it.replace("**", "").trimStart('|', ' ').startsWith("$name |") }
            return line.split("|")[2].replace("**", "").trim()
        }
        fun tick(s: String) = Regex("`([^`]+)`").find(s)!!.groupValues[1]

        val studentKey = Base64.getDecoder().decode(Regex("base64:\\s*`([^`]+)`").find(row("Öğrenci anahtarı"))!!.groupValues[1])
        val major = Regex("\\d+").find(row("major"))!!.value.toInt()
        val c = Regex("\\d+").find(row("C"))!!.value.toInt()

        val msg = AttendanceCode.studentMessage(major, c)
        assertEquals(tick(row("msg_s (hex)")), hex(msg))
        assertEquals(tick(row("S (hex)")), hex(hmac(studentKey, msg)))
        assertEquals(tick(row("S (base64)")), Base64.getEncoder().encodeToString(hmac(studentKey, msg)))
    }
}
