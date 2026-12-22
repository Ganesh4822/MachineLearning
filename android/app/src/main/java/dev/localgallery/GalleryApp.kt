package dev.localgallery

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import dev.localgallery.core.GalleryCore
import dev.localgallery.media.MediaThumbFetcher
import dev.localgallery.media.MediaThumbKeyer
import java.io.File

class GalleryApp : Application(), SingletonImageLoader.Factory {

    /**
     * The Rust core, opened once for the whole app. Holds the error instead
     * if the native library could not be loaded, so the gallery still works
     * (without Rust features) and shows what went wrong.
     */
    val core: Result<GalleryCore> by lazy {
        runCatching { GalleryCore.open(File(filesDir, "library.db").absolutePath) }
    }

    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context)
            .components {
                add(MediaThumbKeyer())
                add(MediaThumbFetcher.Factory(contentResolver))
            }
            .build()
}
