package dev.localgallery.media

import android.net.Uri
import dev.localgallery.core.MediaItem
import dev.localgallery.core.MediaKind

/** One photo or video as the UI sees it. */
data class GalleryMedia(
    val id: Long,
    val uri: Uri,
    val isVideo: Boolean,
    val mime: String?,
    val sizeBytes: Long,
    val width: Int,
    val height: Int,
    val takenAtMs: Long?,
    val modifiedAtMs: Long,
    val durationMs: Long?,
    val album: String?,
    val favorite: Boolean,
) {
    /** Time used for ordering and date headers. */
    val sortTimeMs: Long get() = takenAtMs ?: modifiedAtMs

    /** Thumbnail request; the modification time makes edits refresh the cache. */
    val thumb: MediaThumb get() = MediaThumb(uri, modifiedAtMs)

    /** The record handed to the Rust core. */
    fun toRust(): MediaItem = MediaItem(
        key = id.toString(),
        uri = uri.toString(),
        kind = if (isVideo) MediaKind.VIDEO else MediaKind.IMAGE,
        mime = mime,
        sizeBytes = sizeBytes.coerceAtLeast(0).toULong(),
        width = width.takeIf { it > 0 }?.toUInt(),
        height = height.takeIf { it > 0 }?.toUInt(),
        takenAtMs = takenAtMs,
        modifiedAtMs = modifiedAtMs,
        durationMs = durationMs?.takeIf { it > 0 }?.toULong(),
        album = album,
        favorite = favorite,
    )
}
