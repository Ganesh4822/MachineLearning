package dev.localgallery

import android.util.Log
import dev.localgallery.core.GalleryCore
import dev.localgallery.core.LibraryStats
import dev.localgallery.media.GalleryMedia
import dev.localgallery.media.MediaAccess
import dev.localgallery.media.MediaPermissions
import dev.localgallery.media.MediaStoreSource

/** Mirrors the phone's media list into the Rust library. Blocking; call off the main thread. */
object LibrarySync {

    /**
     * Items missing from the phone are removed only with full access: with
     * partial access the list is incomplete on purpose.
     */
    fun syncItems(core: GalleryCore, items: List<GalleryMedia>, removeMissing: Boolean): LibraryStats {
        val sync = core.beginSync()
        for (chunk in items.chunked(500)) {
            core.applyBatch(sync, chunk.map { it.toRust() })
        }
        if (removeMissing) core.finishSync(sync)
        return core.stats()
    }

    /** Query the media store and sync (used by background jobs). */
    fun syncFromMediaStore(app: GalleryApp): LibraryStats? {
        val core = app.core.getOrNull() ?: return null
        val access = MediaPermissions.current(app)
        if (access != MediaAccess.FULL && access != MediaAccess.PARTIAL) return null
        return runCatching {
            syncItems(core, MediaStoreSource.queryAll(app.contentResolver), access == MediaAccess.FULL)
        }.onFailure { Log.e("LibrarySync", "sync failed", it) }.getOrNull()
    }
}
