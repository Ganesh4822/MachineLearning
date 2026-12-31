package dev.localgallery.screens

import android.net.Uri
import dev.localgallery.DaySection
import dev.localgallery.DuplicatesState
import dev.localgallery.FaceScanState
import dev.localgallery.GalleryUiState
import dev.localgallery.PersonDetail
import dev.localgallery.core.AssetFace
import dev.localgallery.core.DuplicateGroup
import dev.localgallery.core.DuplicateMember
import dev.localgallery.core.FaceRef
import dev.localgallery.core.FaceStats
import dev.localgallery.core.LibraryStats
import dev.localgallery.core.MergeSuggestion
import dev.localgallery.core.PersonMatch
import dev.localgallery.core.PersonSummary
import dev.localgallery.media.GalleryMedia
import dev.localgallery.media.MediaAccess
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** A made-up library for drawing screens. Pictures come from [SamplePictures]. */
object SampleData {

    private val zone = ZoneId.systemDefault()

    private fun at(day: LocalDate, hour: Int, minute: Int): Long =
        day.atTime(hour, minute).atZone(zone).toInstant().toEpochMilli()

    /** Today, yesterday and two fixed older days (so their headers never change). */
    val media: List<GalleryMedia> by lazy {
        val today = LocalDate.now()
        val days = listOf(today to 6, today.minusDays(1) to 10, LocalDate.of(2024, 12, 14) to 7, LocalDate.of(2024, 11, 2) to 14)
        val albums = listOf("Camera", "Camera", "WhatsApp Images", "Camera", "Screenshots")
        var id = 1000L
        days.flatMap { (day, count) ->
            (0 until count).map { i ->
                id++
                val video = id % 6 == 3L
                val time = at(day, 20 - i % 12, (i * 11) % 60)
                GalleryMedia(
                    id = id,
                    uri = Uri.parse("content://sample/photo/$id"),
                    isVideo = video,
                    mime = if (video) "video/mp4" else "image/jpeg",
                    sizeBytes = if (video) 48_000_000L + id * 9_000 else 2_300_000L + id * 1_700,
                    width = 4000,
                    height = 3000,
                    takenAtMs = time,
                    modifiedAtMs = time,
                    durationMs = if (video) 9_000L + (id % 9) * 7_000 else null,
                    album = albums[(id % albums.size).toInt()],
                    favorite = false,
                )
            }
        }.sortedByDescending { it.sortTimeMs }
    }

    fun sections(items: List<GalleryMedia>): List<DaySection> {
        val out = ArrayList<DaySection>()
        var start = 0
        var current: LocalDate? = null
        items.forEachIndexed { i, m ->
            val day = Instant.ofEpochMilli(m.sortTimeMs).atZone(zone).toLocalDate()
            if (day != current) {
                current?.let { out += DaySection(it, start, i - start) }
                current = day
                start = i
            }
        }
        current?.let { out += DaySection(it, start, items.size - start) }
        return out
    }

    fun face(style: Int, faceId: Long) = FaceRef(
        faceId = faceId,
        assetKey = "$faceId",
        assetUri = "content://sample/face/$style/$faceId",
        assetModifiedAtMs = 1L,
        x = 0.35f,
        y = 0.2f,
        w = 0.3f,
        h = 0.4f,
        quality = 0.9f,
    )

    private fun person(id: Long, name: String?, photos: Int, hidden: Boolean = false) = PersonSummary(
        id = id,
        name = name,
        hidden = hidden,
        faceCount = (photos + photos / 8).toULong(),
        photoCount = photos.toULong(),
        cover = face(id.toInt(), id * 1000),
    )

    val people = listOf(
        person(1, "Asha", 412),
        person(2, "Ravi", 318),
        person(3, null, 205),
        person(4, "Meera", 164),
        person(5, "Dad", 121),
        person(6, "Priya", 87),
        person(7, null, 41),
        person(8, "Kabir", 23),
        person(9, "Grandma", 12),
        person(10, null, 5, hidden = true),
    )

    /** The viewer's photo: from a fixed date, so its header never changes. */
    val viewerIndex: Int by lazy { media.indexOfFirst { !it.isVideo && it.id % 5 == 0L && it.id > 1016 } }

    /** Someone the grouping left alone (looks like person 3, "No name"). */
    private val unknownFace = AssetFace(face(3, 3_777L), personId = null, personName = null)

    /** Who is in the viewer's photo: two known people and one unknown face. */
    val viewerFaces: Map<String, List<AssetFace>> by lazy {
        mapOf(
            media[viewerIndex].id.toString() to listOf(
                AssetFace(face(1, 1_501L), personId = 1L, personName = "Asha"),
                AssetFace(face(5, 5_501L), personId = 5L, personName = "Dad"),
                unknownFace,
            ),
        )
    }

    val whoIsThisFace = unknownFace
    val whoIsThisSuggestions by lazy {
        listOf(PersonMatch(people[2], 0.58f), PersonMatch(people[6], 0.31f))
    }

    /** One person split in two by the strict grouping. */
    val samePerson = MergeSuggestion(
        a = people[2],
        b = PersonSummary(
            id = 11, name = null, hidden = false, faceCount = 9uL, photoCount = 9uL, cover = face(3, 3_888L),
        ),
        score = 0.41f,
    )

    private val libraryStats = LibraryStats(
        total = 4812uL, images = 4391uL, videos = 421uL, totalBytes = 31_400_000_000uL,
        hashed = 4812uL, hashFailed = 0uL, duplicateGroups = 3uL, duplicateWastedBytes = 64_000_000uL,
    )

    private val base = GalleryUiState(
        access = MediaAccess.FULL,
        items = media,
        sections = sections(media),
        coreStatus = "gallery-core 0.1.0 · 4,812 items · 100% checked",
        stats = libraryStats,
    )

    val photosState = base

    /** First visit to People: nothing scanned yet. */
    val peopleFirstRun = base.copy(
        faceStats = FaceStats(
            photos = 4391uL, photosScanned = 0uL, photosFailed = 0uL,
            faces = 0uL, people = 0uL, unassignedFaces = 0uL,
        ),
    )

    /** People while a scan is running. */
    val peopleScanning = base.copy(
        faceStats = FaceStats(
            photos = 4391uL, photosScanned = 2684uL, photosFailed = 4uL,
            faces = 5930uL, people = 9uL, unassignedFaces = 1210uL,
        ),
        people = people,
        faceScan = FaceScanState(running = true, done = 1230, total = 2933),
        mergeSuggestions = listOf(samePerson),
    )

    /** Faces of Asha, plus two that are someone else (for review). */
    val wrongFaces = setOf(66_001L, 33_001L)
    private val ashaFaces = (0 until 14).map { face(1, 1_000L + it) }.toMutableList().apply {
        add(5, face(6, 66_001L))
        add(11, face(3, 33_001L))
    }

    val personState = peopleScanning.copy(
        faceScan = FaceScanState(),
        personDetail = PersonDetail(
            person = people[0],
            media = media.filterIndexed { i, _ -> i % 3 != 1 },
            faces = ashaFaces,
        ),
    )

    private fun member(id: Long, album: String) = DuplicateMember(
        key = "$id-$album",
        uri = "content://sample/photo/$id",
        album = album,
        takenAtMs = media.firstOrNull { it.id == id }?.takenAtMs,
        modifiedAtMs = 1L,
    )

    val duplicates = DuplicatesState(
        groups = listOf(
            DuplicateGroup("a1", 52_300_000uL, 52_300_000uL, listOf(member(1009, "Camera"), member(1009, "WhatsApp Video"))),
            DuplicateGroup("b2", 3_100_000uL, 6_200_000uL, listOf(member(1004, "Camera"), member(1004, "WhatsApp Images"), member(1004, "Downloads"))),
            DuplicateGroup("c3", 2_800_000uL, 2_800_000uL, listOf(member(1017, "Camera"), member(1017, "Instagram"))),
        ),
    )
}
