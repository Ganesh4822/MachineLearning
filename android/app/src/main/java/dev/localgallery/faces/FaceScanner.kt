package dev.localgallery.faces

import android.net.Uri
import android.util.Log
import dev.localgallery.GalleryApp
import dev.localgallery.core.ClusterStats
import dev.localgallery.core.FaceJob
import dev.localgallery.core.GalleryCore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext

/** Photos still to scan; never negative, even if the counts disagree. */
fun pendingPhotos(photos: ULong, scanned: ULong, failed: ULong): Int =
    (photos.toLong() - scanned.toLong() - failed.toLong()).coerceIn(0, Int.MAX_VALUE.toLong()).toInt()

sealed interface ScanOutcome {
    data class Done(val photos: Int, val stats: ClusterStats) : ScanOutcome
    data class Failed(val message: String) : ScanOutcome
    data object AlreadyRunning : ScanOutcome
}

/**
 * Finds faces in photos that haven't been scanned yet and groups them into
 * people. Used both by the People screen ("Scan now") and by the background
 * job that runs while charging; only one scan runs at a time.
 */
class FaceScanner(private val app: GalleryApp) {

    data class Progress(val done: Int, val total: Int)

    suspend fun scan(
        onProgress: (Progress) -> Unit = {},
        onGrouped: () -> Unit = {},
        keepGoing: () -> Boolean = { true },
    ): ScanOutcome {
        if (!running.tryLock()) return ScanOutcome.AlreadyRunning
        try {
            val core = app.core.getOrElse { return ScanOutcome.Failed("Rust core not loaded") }
            app.ensureFaceModels()?.let { return ScanOutcome.Failed(it) }
            return withContext(Dispatchers.Default) {
                val start = core.faceStats()
                val total = pendingPhotos(start.photos, start.photosScanned, start.photosFailed)
                var done = 0
                var sinceGrouping = 0
                onProgress(Progress(0, total))
                while (isActive && keepGoing()) {
                    val jobs = core.pendingFaceJobs(16u)
                    if (jobs.isEmpty()) break
                    for (job in jobs) {
                        if (!isActive || !keepGoing()) break
                        analyzeOne(core, job)
                        done++
                        sinceGrouping++
                        onProgress(Progress(done, maxOf(total, done)))
                    }
                    // Group as we go, so people appear while the scan runs.
                    if (sinceGrouping >= GROUP_EVERY) {
                        core.clusterFaces()
                        sinceGrouping = 0
                        onGrouped()
                    }
                }
                val stats = core.clusterFaces()
                onGrouped()
                ScanOutcome.Done(done, stats)
            }
        } finally {
            running.unlock()
        }
    }

    private fun analyzeOne(core: GalleryCore, job: FaceJob) {
        try {
            val img = FaceImageDecoder.decode(app.contentResolver, Uri.parse(job.uri))
            core.analyzeFaces(job.key, img.rgba, img.width.toUInt(), img.height.toUInt())
        } catch (e: Exception) {
            // Unreadable or unsupported photo: skip it until it changes.
            Log.w(TAG, "no faces for ${job.uri}: ${e.message}")
            try {
                core.markFacesFailed(job.key)
            } catch (e: Exception) {
                Log.e(TAG, "cannot mark ${job.uri} as failed", e)
            }
        }
    }

    private companion object {
        const val TAG = "FaceScanner"
        const val GROUP_EVERY = 100
        val running = Mutex()
    }
}
