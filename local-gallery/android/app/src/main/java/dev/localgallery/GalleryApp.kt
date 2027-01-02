package dev.localgallery

import android.app.Application
import android.os.ParcelFileDescriptor
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import dev.localgallery.core.GalleryCore
import dev.localgallery.core.ModelFile
import dev.localgallery.media.FaceCropFetcher
import dev.localgallery.media.FaceCropKeyer
import dev.localgallery.media.MediaThumbFetcher
import dev.localgallery.media.MediaThumbKeyer
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

class GalleryApp : Application(), SingletonImageLoader.Factory {

    /**
     * The Rust core, opened once for the whole app. Holds the error instead
     * if the native library could not be loaded, so the gallery still works
     * (without Rust features) and shows what went wrong.
     */
    val core: Result<GalleryCore> by lazy {
        runCatching { GalleryCore.open(File(filesDir, "library.db").absolutePath) }
    }

    private val faceModelLock = Mutex()

    /**
     * Load the face models once (1-2 s). Returns null when ready, or what
     * went wrong. The models are uncompressed assets that Rust reads straight
     * from the APK, so they are not stored on the phone a second time.
     */
    suspend fun ensureFaceModels(): String? = faceModelLock.withLock {
        val core = core.getOrElse { return@withLock "Rust core not loaded: ${it.message}" }
        if (core.faceModelsLoaded()) return@withLock null
        withContext(Dispatchers.IO) {
            runCatching {
                core.loadFaceModelsFromFds(
                    modelFile("face_detection_yunet_2026may.onnx"),
                    modelFile("face_recognition_sface_2021dec.onnx"),
                )
            }.exceptionOrNull()?.let { "Face models not loaded: ${it.message ?: it.javaClass.simpleName}" }
        }
    }

    private fun modelFile(name: String): ModelFile =
        assets.openFd("models/$name").use { afd ->
            // Rust takes ownership of this duplicate and closes it.
            val fd = ParcelFileDescriptor.dup(afd.fileDescriptor).detachFd()
            ModelFile(fd = fd, offset = afd.startOffset.toULong(), length = afd.length.toULong())
        }

    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context)
            .components {
                add(MediaThumbKeyer())
                add(MediaThumbFetcher.Factory(contentResolver))
                add(FaceCropKeyer())
                add(FaceCropFetcher.Factory(contentResolver))
            }
            .build()
}
