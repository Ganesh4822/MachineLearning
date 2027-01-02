package dev.localgallery.faces

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.net.Uri
import java.nio.ByteBuffer

/** Decodes photos into the RGBA buffer the Rust face engine reads. */
object FaceImageDecoder {

    /**
     * The photo is shrunk by powers of two while its long side stays at
     * least this big, so the result is roughly 960-1920 px: enough detail
     * for small faces in group photos, small enough to be fast.
     */
    private const val MIN_LONG_SIDE = 960

    class Decoded(val rgba: ByteArray, val width: Int, val height: Int)

    /**
     * Upright (EXIF orientation applied by ImageDecoder), sRGB, 4 bytes per
     * pixel in R, G, B, A order. Throws if the photo cannot be decoded.
     */
    fun decode(resolver: ContentResolver, uri: Uri): Decoded {
        val source = ImageDecoder.createSource(resolver, uri)
        val decoded = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            val long = maxOf(info.size.width, info.size.height)
            var sample = 1
            while (long / (sample * 2) >= MIN_LONG_SIDE) sample *= 2
            decoder.setTargetSampleSize(sample)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
        }
        // HDR photos can decode to other formats; the engine wants 8-bit RGBA.
        val bitmap = if (decoded.config == Bitmap.Config.ARGB_8888) {
            decoded
        } else {
            decoded.copy(Bitmap.Config.ARGB_8888, false).also { decoded.recycle() }
        }
        try {
            val (w, h) = bitmap.width to bitmap.height
            val rgba = ByteArray(w * h * 4)
            if (bitmap.rowBytes == w * 4) {
                // ARGB_8888 is stored as R, G, B, A bytes in memory.
                bitmap.copyPixelsToBuffer(ByteBuffer.wrap(rgba))
            } else {
                val px = IntArray(w * h)
                bitmap.getPixels(px, 0, w, 0, 0, w, h)
                for (i in px.indices) {
                    val c = px[i]
                    rgba[i * 4] = (c shr 16).toByte()
                    rgba[i * 4 + 1] = (c shr 8).toByte()
                    rgba[i * 4 + 2] = c.toByte()
                    rgba[i * 4 + 3] = (c ushr 24).toByte()
                }
            }
            return Decoded(rgba, w, h)
        } finally {
            bitmap.recycle()
        }
    }
}
