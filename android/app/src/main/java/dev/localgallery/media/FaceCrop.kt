package dev.localgallery.media

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import coil3.ImageLoader
import coil3.asImage
import coil3.decode.DataSource
import coil3.fetch.FetchResult
import coil3.fetch.Fetcher
import coil3.fetch.ImageFetchResult
import coil3.key.Keyer
import coil3.request.Options
import kotlin.math.roundToInt

/**
 * A square crop around a face, for avatars. Position and size are fractions
 * of the upright photo, as the Rust core stores them.
 */
data class FaceCrop(
    val uri: Uri,
    val version: Long,
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
)

class FaceCropKeyer : Keyer<FaceCrop> {
    override fun key(data: FaceCrop, options: Options): String =
        "face:${data.uri}@${data.version}:${data.x},${data.y},${data.w},${data.h}"
}

/** Decodes the photo just big enough for a sharp face (~200 px) and crops it. */
class FaceCropFetcher(private val data: FaceCrop, private val resolver: ContentResolver) : Fetcher {

    override suspend fun fetch(): FetchResult {
        val source = ImageDecoder.createSource(resolver, data.uri)
        val full = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            val long = maxOf(info.size.width, info.size.height)
            val facePx = maxOf(data.w, data.h) * long
            var sample = 1
            while (facePx / (sample * 2) >= 200f) sample *= 2
            decoder.setTargetSampleSize(sample)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
        // Square around the face centre with some room for hair and chin.
        val cx = (data.x + data.w / 2f) * full.width
        val cy = (data.y + data.h / 2f) * full.height
        val half = maxOf(data.w * full.width, data.h * full.height) * 0.75f
        val left = (cx - half).roundToInt().coerceIn(0, full.width - 1)
        val top = (cy - half).roundToInt().coerceIn(0, full.height - 1)
        val right = (cx + half).roundToInt().coerceIn(left + 1, full.width)
        val bottom = (cy + half).roundToInt().coerceIn(top + 1, full.height)
        val crop = Bitmap.createBitmap(full, left, top, right - left, bottom - top)
        if (crop !== full) full.recycle()
        return ImageFetchResult(image = crop.asImage(), isSampled = true, dataSource = DataSource.DISK)
    }

    class Factory(private val resolver: ContentResolver) : Fetcher.Factory<FaceCrop> {
        override fun create(data: FaceCrop, options: Options, imageLoader: ImageLoader): Fetcher =
            FaceCropFetcher(data, resolver)
    }
}
