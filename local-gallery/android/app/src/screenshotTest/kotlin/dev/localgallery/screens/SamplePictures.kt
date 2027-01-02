package dev.localgallery.screens

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.net.Uri
import coil3.annotation.ExperimentalCoilApi
import coil3.asImage
import coil3.compose.AsyncImagePreviewHandler
import dev.localgallery.media.FaceCrop
import dev.localgallery.media.MediaThumb

/**
 * Drawn stand-ins for photos and faces, so screenshots need no real
 * pictures. Sample URIs say what to draw:
 * `content://sample/photo/<id>` is a scene, `content://sample/face/<style>/<id>`
 * a cartoon face.
 */
object SamplePictures {

    @OptIn(ExperimentalCoilApi::class)
    val previewHandler = AsyncImagePreviewHandler { request ->
        val uri = when (val data = request.data) {
            is MediaThumb -> data.uri
            is FaceCrop -> data.uri
            is Uri -> data
            else -> null
        }
        (uri?.let { forUri(it) } ?: scene(0)).asImage()
    }

    private val cache = HashMap<String, Bitmap>()

    fun forUri(uri: Uri): Bitmap = cache.getOrPut(uri.toString()) {
        val seg = uri.pathSegments
        when (seg.firstOrNull()) {
            "face" -> face(seg.getOrNull(1)?.toIntOrNull() ?: 0, seg.getOrNull(2)?.toLongOrNull() ?: 0L)
            else -> scene(seg.getOrNull(1)?.toLongOrNull() ?: 0L)
        }
    }

    private val SKIN = intArrayOf(0xFFF1C9A5.toInt(), 0xFFE0AC69.toInt(), 0xFFC68642.toInt(), 0xFF8D5524.toInt(), 0xFFFFDBAC.toInt())
    private val HAIR = intArrayOf(0xFF2B1B10.toInt(), 0xFF5A3825.toInt(), 0xFF111111.toInt(), 0xFFB0B0B0.toInt(), 0xFF8B4513.toInt())

    private fun hsv(h: Float, s: Float, v: Float) = Color.HSVToColor(floatArrayOf(((h % 360) + 360) % 360, s, v))

    /** A cartoon head and shoulders. Same style = same "person". */
    fun face(style: Int, variant: Long): Bitmap {
        val bmp = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(hsv(style * 53f + variant % 4 * 25f, 0.25f, 0.93f))
        drawPerson(c, style, variant, cx = 128f, top = 40f, scale = 1f)
        return bmp
    }

    private fun drawPerson(c: Canvas, style: Int, variant: Long, cx: Float, top: Float, scale: Float) {
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        fun r(l: Float, t: Float, rr: Float, b: Float) = RectF(cx + l * scale, top + t * scale, cx + rr * scale, top + b * scale)
        val skin = SKIN[style % SKIN.size]
        val hair = HAIR[(style / 2 + style) % HAIR.size]
        val tilt = (variant % 3 - 1) * 4f * scale
        // shoulders
        p.color = hsv(style * 97f, 0.55f, 0.62f)
        c.drawOval(r(-90f, 160f, 90f, 300f), p)
        // neck
        p.color = skin
        c.drawRect(r(-20f, 125f, 20f, 175f), p)
        // hair behind the head (long hair for some styles)
        p.color = hair
        if (style % 3 == 1) c.drawRoundRect(r(-70f, 0f, 70f, 170f), 60f * scale, 60f * scale, p)
        else c.drawOval(r(-66f, 0f, 66f, 130f), p)
        // head
        p.color = skin
        c.drawOval(r(-56f, 20f, 56f, 156f), p)
        // fringe
        p.color = hair
        c.drawArc(r(-60f, 4f, 60f, 100f), 180f, 180f, true, p)
        // eyes
        p.color = 0xFF2B2B2B.toInt()
        c.drawCircle(cx - 22f * scale + tilt, top + 86f * scale, 6f * scale, p)
        c.drawCircle(cx + 22f * scale + tilt, top + 86f * scale, 6f * scale, p)
        // glasses for some
        if (style % 4 == 2) {
            p.style = Paint.Style.STROKE
            p.strokeWidth = 3f * scale
            c.drawCircle(cx - 22f * scale + tilt, top + 86f * scale, 13f * scale, p)
            c.drawCircle(cx + 22f * scale + tilt, top + 86f * scale, 13f * scale, p)
            p.style = Paint.Style.FILL
        }
        // smile
        p.style = Paint.Style.STROKE
        p.strokeWidth = 5f * scale
        p.strokeCap = Paint.Cap.ROUND
        p.color = 0xFF8A3B3B.toInt()
        c.drawArc(r(-20f + tilt / scale, 100f, 20f + tilt / scale, 130f), 20f, 140f, false, p)
        p.style = Paint.Style.FILL
    }

    /** A simple landscape-style picture; the id picks the kind and colours. */
    fun scene(id: Long): Bitmap {
        // Drawn on a 320x320 square, shown through a 4:3 window like a photo.
        val w = 320
        val h = 320
        val bmp = Bitmap.createBitmap(400, 300, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.scale(1.25f, 1.25f)
        c.translate(0f, -40f)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        val hue = (id * 47 % 360).toFloat()
        fun sky(top: Int, bottom: Int, horizon: Float) {
            p.shader = LinearGradient(0f, 0f, 0f, horizon, top, bottom, Shader.TileMode.CLAMP)
            c.drawRect(0f, 0f, w.toFloat(), horizon, p)
            p.shader = null
        }
        when ((id % 5).toInt()) {
            0 -> { // mountains at sunset
                sky(hsv(hue + 200, 0.5f, 0.75f), hsv(hue + 20, 0.55f, 1f), h.toFloat())
                p.color = hsv(hue + 40, 0.7f, 1f)
                c.drawCircle(220f, 150f, 34f, p)
                for ((i, shade) in listOf(0.45f, 0.3f).withIndex()) {
                    p.color = hsv(hue + 230, 0.35f, shade)
                    val path = Path()
                    path.moveTo(0f, 240f)
                    path.lineTo(70f + i * 60, 110f + i * 40)
                    path.lineTo(150f + i * 50, 220f)
                    path.lineTo(230f + i * 20, 120f + i * 50)
                    path.lineTo(w.toFloat(), 230f)
                    path.lineTo(w.toFloat(), h.toFloat())
                    path.lineTo(0f, h.toFloat())
                    path.close()
                    c.drawPath(path, p)
                }
            }
            1 -> { // beach
                sky(0xFF4FA3E0.toInt(), 0xFFBFE6FF.toInt(), 180f)
                p.color = 0xFFFFF3B0.toInt()
                c.drawCircle(70f, 70f, 28f, p)
                p.shader = LinearGradient(0f, 170f, 0f, 240f, 0xFF1E7FB8.toInt(), 0xFF5CC3E8.toInt(), Shader.TileMode.CLAMP)
                c.drawRect(0f, 170f, w.toFloat(), 250f, p)
                p.shader = null
                p.color = 0xFFF2D9A0.toInt()
                val sand = Path()
                sand.moveTo(0f, 250f)
                sand.quadTo(160f, 225f, w.toFloat(), 255f)
                sand.lineTo(w.toFloat(), h.toFloat())
                sand.lineTo(0f, h.toFloat())
                sand.close()
                c.drawPath(sand, p)
                p.color = hsv(hue, 0.7f, 0.9f)
                c.drawArc(RectF(200f, 210f, 280f, 270f), 180f, 180f, true, p) // umbrella
                p.color = 0xFF6B4E2E.toInt()
                c.drawRect(238f, 238f, 242f, 290f, p)
            }
            2 -> { // city at night
                sky(0xFF0B1030.toInt(), hsv(hue + 240, 0.6f, 0.35f), h.toFloat())
                p.color = 0xFFF5F3CE.toInt()
                c.drawCircle(250f, 60f, 18f, p)
                var x = 0f
                var n = id
                while (x < w) {
                    val bw = 30f + (n % 4) * 12f
                    val bh = 120f + (n % 5) * 30f
                    p.color = hsv(hue + 230, 0.3f, 0.18f + (n % 3) * 0.05f)
                    c.drawRect(x, h - bh, x + bw - 4f, h.toFloat(), p)
                    p.color = 0xFFFFD36B.toInt()
                    var wy = h - bh + 10f
                    while (wy < h - 10f) {
                        var wx = x + 6f
                        while (wx < x + bw - 12f) {
                            if (((wx + wy + n).toInt() / 7) % 3 != 0) c.drawRect(wx, wy, wx + 5f, wy + 7f, p)
                            wx += 10f
                        }
                        wy += 14f
                    }
                    x += bw
                    n = n * 31 + 7
                }
            }
            3 -> { // hills and flowers
                sky(0xFF8FD3FF.toInt(), 0xFFE6F7FF.toInt(), 200f)
                p.color = hsv(hue / 4 + 90, 0.55f, 0.65f)
                c.drawOval(RectF(-80f, 150f, 220f, 420f), p)
                p.color = hsv(hue / 4 + 100, 0.6f, 0.55f)
                c.drawOval(RectF(120f, 170f, 420f, 440f), p)
                for (i in 0 until 40) {
                    val fx = ((i * 73 + id * 13) % w).toFloat()
                    val fy = 220f + ((i * 37 + id) % 95)
                    p.color = hsv(hue + i * 40f, 0.6f, 1f)
                    c.drawCircle(fx, fy, 4f, p)
                }
            }
            else -> { // portrait
                c.drawColor(hsv(hue, 0.3f, 0.85f))
                drawPerson(c, style = (id % 6).toInt(), variant = id, cx = 160f, top = 70f, scale = 1.0f)
            }
        }
        return bmp
    }
}
