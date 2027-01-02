package dev.localgallery

import dev.localgallery.core.GalleryCore
import dev.localgallery.core.GalleryException
import dev.localgallery.core.MediaItem
import dev.localgallery.core.MediaKind
import dev.localgallery.core.coreVersion
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Calls the real Rust library through the generated Kotlin bindings (JNA),
 * running on the computer instead of a phone. Catches mistakes at the
 * Kotlin <-> Rust boundary without needing a device.
 */
class RustCoreTest {

    private fun item(key: String, size: Long, mtime: Long) = MediaItem(
        key = key,
        uri = "content://media/external/images/media/$key",
        kind = MediaKind.IMAGE,
        mime = "image/jpeg",
        sizeBytes = size.toULong(),
        width = 4000u,
        height = 3000u,
        takenAtMs = 1_700_000_000_000L,
        modifiedAtMs = mtime,
        durationMs = null,
        album = "Camera",
        favorite = false,
    )

    @Test
    fun versionComesFromRust() {
        assertTrue(coreVersion().startsWith("gallery-core "))
    }

    @Test
    fun syncStatsAndRemoval() {
        val dir = Files.createTempDirectory("gallery").toFile()
        val core = GalleryCore.open(File(dir, "library.db").path)

        val first = core.beginSync()
        val st = core.applyBatch(first, listOf(item("1", 10, 1), item("2", 20, 2), item("3", 30, 3)))
        assertEquals(3uL, st.inserted)
        assertEquals(0uL, core.finishSync(first))
        assertEquals(3uL, core.stats().total)
        assertEquals(60uL, core.stats().totalBytes)
        assertEquals(3, core.pendingHashJobs(10u).size)

        val second = core.beginSync()
        core.applyBatch(second, listOf(item("1", 10, 1), item("2", 25, 9)))
        assertEquals(1uL, core.finishSync(second))
        assertEquals(2uL, core.stats().total)

        core.markHashFailed("1")
        assertEquals(1uL, core.stats().hashFailed)
        assertEquals(listOf("2"), core.pendingHashJobs(10u).map { it.key })
        core.close()
    }

    @Test
    fun rustErrorsBecomeKotlinExceptions() {
        val dir = Files.createTempDirectory("gallery").toFile()
        val core = GalleryCore.open(File(dir, "library.db").path)
        try {
            core.applyBatch(42, listOf(item("1", 1, 1)))
            fail("expected an exception for an unknown sync id")
        } catch (e: GalleryException.Database) {
            assertTrue(e.message.orEmpty(), e.message.orEmpty().contains("unknown sync id 42"))
        }
        core.close()
    }
}
