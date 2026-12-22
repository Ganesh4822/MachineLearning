package dev.localgallery.faces

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import dev.localgallery.GalleryApp
import dev.localgallery.LibrarySync

/**
 * Scans for faces in the background, only while the phone is charging and
 * the battery isn't low. If Android stops it (unplugged, time limit), it is
 * picked up again the next time the phone charges.
 */
class FaceScanWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as GalleryApp
        // Catch up with photos taken since the app was last open.
        LibrarySync.syncFromMediaStore(app)
        return when (FaceScanner(app).scan(keepGoing = { !isStopped })) {
            is ScanOutcome.Done, ScanOutcome.AlreadyRunning -> Result.success()
            is ScanOutcome.Failed -> Result.failure()
        }
    }

    companion object {
        private const val NAME = "face-scan"

        fun schedule(context: Context) {
            val request = OneTimeWorkRequestBuilder<FaceScanWorker>()
                .setConstraints(
                    Constraints.Builder()
                        .setRequiresCharging(true)
                        .setRequiresBatteryNotLow(true)
                        .build(),
                )
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(NAME, ExistingWorkPolicy.KEEP, request)
        }
    }
}
