package dev.localgallery

import dev.localgallery.core.GalleryCore
import dev.localgallery.core.MediaItem
import dev.localgallery.core.MediaKind
import java.io.File
import java.nio.file.Files
import javax.imageio.ImageIO
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * Face recognition through the generated Kotlin bindings, on the computer.
 * Set FACE_TEST_PHOTOS to a folder of photos to also run real faces through
 * it (skipped otherwise). Name the files `<person>_<anything>.jpg`, one face
 * each: the test then checks that the grouping never mixes people, that
 * "Who is this?" finds the right person, and that "Same person?" never pairs
 * two different people.
 */
class FaceBridgeTest {

    private val modelsDir = File(System.getProperty("models.dir") ?: "../../models")

    private fun newCore(): GalleryCore =
        GalleryCore.open(File(Files.createTempDirectory("gallery").toFile(), "library.db").path)

    private fun loadModels(core: GalleryCore): Boolean {
        val det = File(modelsDir, "face_detection_yunet_2026may.onnx")
        val emb = File(modelsDir, "face_recognition_sface_2021dec.onnx")
        if (!det.exists() || !emb.exists()) return false
        core.loadFaceModels(det.path, emb.path)
        return true
    }

    private fun photo(key: String) = MediaItem(
        key = key, uri = "file://$key", kind = MediaKind.IMAGE, mime = "image/jpeg", sizeBytes = 1uL,
        width = null, height = null, takenAtMs = null, modifiedAtMs = 1L, durationMs = null,
        album = null, favorite = false,
    )

    @Test
    fun peopleCallsWorkOnAnEmptyLibrary() {
        val core = newCore()
        assertEquals(0uL, core.faceStats().faces)
        assertTrue(core.people(false).isEmpty())
        assertEquals(0uL, core.clusterFaces().people)
        core.close()
    }

    @Test
    fun blankImageHasNoFaces() {
        val core = newCore()
        assumeTrue("models not downloaded", loadModels(core))
        val sync = core.beginSync()
        core.applyBatch(sync, listOf(photo("blank")))
        assertEquals(0u, core.analyzeFaces("blank", ByteArray(64 * 48 * 4) { 100 }, 64u, 48u))
        assertEquals(1uL, core.faceStats().photosScanned)
        core.close()
    }

    @Test
    fun realPhotosBecomePeople() {
        val dir = System.getenv("FACE_TEST_PHOTOS").orEmpty()
        assumeTrue("FACE_TEST_PHOTOS not set", dir.isNotEmpty())
        val files = File(dir).listFiles { f -> f.extension.lowercase() in setOf("jpg", "jpeg", "png") }!!.sorted()
        val core = newCore()
        assumeTrue("models not downloaded", loadModels(core))
        val sync = core.beginSync()
        core.applyBatch(sync, files.map { photo(it.name) })

        var faces = 0u
        for (f in files) {
            val img = ImageIO.read(f)
            val (w, h) = img.width to img.height
            val argb = img.getRGB(0, 0, w, h, null, 0, w)
            val rgba = ByteArray(w * h * 4)
            for (i in argb.indices) {
                val c = argb[i]
                rgba[i * 4] = (c shr 16).toByte()
                rgba[i * 4 + 1] = (c shr 8).toByte()
                rgba[i * 4 + 2] = c.toByte()
                rgba[i * 4 + 3] = 0xFF.toByte()
            }
            faces += core.analyzeFaces(f.name, rgba, w.toUInt(), h.toUInt())
        }
        val grouped = core.clusterFaces()
        val people = core.people(false)
        println("FaceBridgeTest: ${files.size} photos, $faces faces, $grouped")
        people.forEach { p -> println("  person ${p.id}: ${core.personMediaKeys(p.id)}") }
        assertTrue("every photo should have a face", faces >= files.size.toUInt())
        assertTrue("expected at least one person", people.isNotEmpty())

        val label = { key: String -> key.substringBefore('_') }
        for (p in people) {
            val labels = core.personMediaKeys(p.id).map(label).toSet()
            assertEquals("person ${p.id} mixes $labels", 1, labels.size)
        }

        // People left out by the grouping (fewer than 3 photos): start a
        // person from one photo, and their other photo must suggest them.
        val unassigned = files.groupBy { label(it.name) }
            .mapValues { (_, fs) -> fs.mapNotNull { f -> core.assetFaces(f.name).singleOrNull()?.takeIf { it.personId == null } } }
            .filterValues { it.size >= 2 }
        for ((who, faces) in unassigned) {
            val id = core.createPerson(faces[0].face.faceId, who)
            val suggestions = core.faceSuggestions(faces[1].face.faceId, 3u)
            println("  who is this ($who): ${suggestions.map { "${it.person.name ?: it.person.id} %.2f".format(it.score) }}")
            assertEquals("$who's other photo should suggest $who", id, suggestions.firstOrNull()?.person?.id)
            core.assignFace(faces[1].face.faceId, id)
        }

        val maybeSame = core.mergeSuggestions(10u)
        println("  same person? ${maybeSame.map { "${it.a.id}+${it.b.id} %.2f".format(it.score) }}")
        for (m in maybeSame) {
            val la = core.personMediaKeys(m.a.id).map(label).toSet()
            val lb = core.personMediaKeys(m.b.id).map(label).toSet()
            assertEquals("suggested merging different people: $la and $lb", la, lb)
        }

        core.renamePerson(people[0].id, "Test")
        assertEquals("Test", core.people(false).first { it.id == people[0].id }.name)
        core.close()
    }
}
