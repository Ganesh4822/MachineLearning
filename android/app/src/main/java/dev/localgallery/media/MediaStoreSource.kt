package dev.localgallery.media

import android.content.ContentResolver
import android.content.ContentUris
import android.provider.MediaStore
import android.provider.MediaStore.Files.FileColumns

/** Reads all photos and videos from Android's media store. */
object MediaStoreSource {

    private val PROJECTION = arrayOf(
        FileColumns._ID,
        FileColumns.MEDIA_TYPE,
        FileColumns.MIME_TYPE,
        FileColumns.SIZE,
        FileColumns.WIDTH,
        FileColumns.HEIGHT,
        FileColumns.DATE_TAKEN,
        FileColumns.DATE_MODIFIED,
        FileColumns.DURATION,
        FileColumns.BUCKET_DISPLAY_NAME,
        FileColumns.IS_FAVORITE,
    )

    /** Newest first. Trashed and pending items are excluded by Android. */
    fun queryAll(resolver: ContentResolver): List<GalleryMedia> {
        val out = ArrayList<GalleryMedia>()
        resolver.query(
            MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL),
            PROJECTION,
            "${FileColumns.MEDIA_TYPE} IN (?, ?)",
            arrayOf(
                FileColumns.MEDIA_TYPE_IMAGE.toString(),
                FileColumns.MEDIA_TYPE_VIDEO.toString(),
            ),
            null,
        )?.use { c ->
            val id = c.getColumnIndexOrThrow(FileColumns._ID)
            val type = c.getColumnIndexOrThrow(FileColumns.MEDIA_TYPE)
            val mime = c.getColumnIndexOrThrow(FileColumns.MIME_TYPE)
            val size = c.getColumnIndexOrThrow(FileColumns.SIZE)
            val width = c.getColumnIndexOrThrow(FileColumns.WIDTH)
            val height = c.getColumnIndexOrThrow(FileColumns.HEIGHT)
            val taken = c.getColumnIndexOrThrow(FileColumns.DATE_TAKEN)
            val modified = c.getColumnIndexOrThrow(FileColumns.DATE_MODIFIED)
            val duration = c.getColumnIndexOrThrow(FileColumns.DURATION)
            val bucket = c.getColumnIndexOrThrow(FileColumns.BUCKET_DISPLAY_NAME)
            val favorite = c.getColumnIndexOrThrow(FileColumns.IS_FAVORITE)
            while (c.moveToNext()) {
                val mediaId = c.getLong(id)
                val isVideo = c.getInt(type) == FileColumns.MEDIA_TYPE_VIDEO
                val base = if (isVideo) {
                    MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                } else {
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                }
                out += GalleryMedia(
                    id = mediaId,
                    uri = ContentUris.withAppendedId(base, mediaId),
                    isVideo = isVideo,
                    mime = c.getStringOrNull(mime),
                    sizeBytes = c.getLong(size),
                    width = c.getInt(width),
                    height = c.getInt(height),
                    takenAtMs = c.getLongOrNull(taken)?.takeIf { it > 0 },
                    modifiedAtMs = c.getLong(modified) * 1000, // stored in seconds
                    durationMs = c.getLongOrNull(duration),
                    album = c.getStringOrNull(bucket),
                    favorite = c.getInt(favorite) != 0,
                )
            }
        }
        out.sortByDescending { it.sortTimeMs }
        return out
    }

    private fun android.database.Cursor.getLongOrNull(i: Int): Long? = if (isNull(i)) null else getLong(i)
    private fun android.database.Cursor.getStringOrNull(i: Int): String? = if (isNull(i)) null else getString(i)
}
