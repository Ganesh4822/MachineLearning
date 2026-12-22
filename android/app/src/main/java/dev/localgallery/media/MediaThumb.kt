package dev.localgallery.media

import android.content.ContentResolver
import android.net.Uri
import android.util.Size
import coil3.ImageLoader
import coil3.asImage
import coil3.decode.DataSource
import coil3.fetch.FetchResult
import coil3.fetch.Fetcher
import coil3.fetch.ImageFetchResult
import coil3.key.Keyer
import coil3.request.Options
import coil3.size.Dimension

/** Request for the system's cached thumbnail of a media item. */
data class MediaThumb(val uri: Uri, val version: Long)

class MediaThumbKeyer : Keyer<MediaThumb> {
    override fun key(data: MediaThumb, options: Options): String = "thumb:${data.uri}@${data.version}"
}

/**
 * Loads thumbnails through `ContentResolver.loadThumbnail`. Android keeps
 * these cached, so this is much faster than decoding full photos and works
 * for videos too.
 */
class MediaThumbFetcher(
    private val data: MediaThumb,
    private val options: Options,
    private val resolver: ContentResolver,
) : Fetcher {

    override suspend fun fetch(): FetchResult {
        val px = maxOf(options.size.width.pxOr(256), options.size.height.pxOr(256)).coerceIn(96, 512)
        val bitmap = resolver.loadThumbnail(data.uri, Size(px, px), null)
        return ImageFetchResult(image = bitmap.asImage(), isSampled = true, dataSource = DataSource.DISK)
    }

    class Factory(private val resolver: ContentResolver) : Fetcher.Factory<MediaThumb> {
        override fun create(data: MediaThumb, options: Options, imageLoader: ImageLoader): Fetcher =
            MediaThumbFetcher(data, options, resolver)
    }
}

private fun Dimension.pxOr(fallback: Int): Int = if (this is Dimension.Pixels) px else fallback
