package dev.localgallery

import android.app.Application
import android.database.ContentObserver
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.localgallery.core.DuplicateGroup
import dev.localgallery.core.GalleryCore
import dev.localgallery.core.GalleryException
import dev.localgallery.core.LibraryStats
import dev.localgallery.core.coreVersion
import dev.localgallery.media.GalleryMedia
import dev.localgallery.media.MediaAccess
import dev.localgallery.media.MediaPermissions
import dev.localgallery.media.MediaStoreSource
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A run of items taken on the same day, for the date headers. */
data class DaySection(val date: LocalDate, val start: Int, val count: Int)

data class DuplicatesState(
    val running: Boolean = false,
    val done: Int = 0,
    val total: Int = 0,
    /** null until the first scan has finished. */
    val groups: List<DuplicateGroup>? = null,
    val error: String? = null,
)

data class GalleryUiState(
    val access: MediaAccess = MediaAccess.UNKNOWN,
    val loading: Boolean = false,
    val items: List<GalleryMedia> = emptyList(),
    val sections: List<DaySection> = emptyList(),
    /** One line showing that the Rust core is running, or why it isn't. */
    val coreStatus: String = "",
    val stats: LibraryStats? = null,
    val duplicates: DuplicatesState = DuplicatesState(),
)

class GalleryViewModel(app: Application) : AndroidViewModel(app) {

    private val resolver = app.contentResolver
    private val coreResult: Result<GalleryCore> = (app as GalleryApp).core
    private val core: GalleryCore? = coreResult.getOrNull()

    private val _state = MutableStateFlow(GalleryUiState())
    val state: StateFlow<GalleryUiState> = _state.asStateFlow()

    /** Refresh requests are merged, so bursts of changes cause one reload. */
    private val refreshRequests = Channel<Unit>(Channel.CONFLATED)
    private var hashJob: Job? = null

    private val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) = requestRefresh()
    }

    init {
        coreResult.exceptionOrNull()?.let { e ->
            Log.e(TAG, "Rust core failed to load", e)
            _state.update { it.copy(coreStatus = "Rust core not loaded: ${e.message ?: e.javaClass.simpleName}") }
        }
        resolver.registerContentObserver(
            MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL), true, observer,
        )
        viewModelScope.launch {
            for (request in refreshRequests) {
                delay(300) // let a burst of changes settle
                reload()
            }
        }
    }

    override fun onCleared() {
        resolver.unregisterContentObserver(observer)
    }

    /** Call whenever the permission state may have changed (e.g. onResume). */
    fun onAccessChanged(access: MediaAccess) {
        val before = _state.value.access
        _state.update { it.copy(access = access) }
        if (access == MediaAccess.FULL || access == MediaAccess.PARTIAL) {
            if (before != access || _state.value.items.isEmpty()) requestRefresh()
        } else {
            _state.update { it.copy(items = emptyList(), sections = emptyList()) }
        }
    }

    fun requestRefresh() {
        refreshRequests.trySend(Unit)
    }

    private suspend fun reload() {
        val access = _state.value.access
        if (access != MediaAccess.FULL && access != MediaAccess.PARTIAL) return
        _state.update { it.copy(loading = true) }
        val items = withContext(Dispatchers.IO) {
            runCatching { MediaStoreSource.queryAll(resolver) }
                .onFailure { Log.e(TAG, "media query failed", it) }
                .getOrNull()
        }
        if (items == null) {
            _state.update { it.copy(loading = false) }
            return
        }
        _state.update { it.copy(loading = false, items = items, sections = sectionsOf(items)) }
        syncToRust(items, removeMissing = access == MediaAccess.FULL)
    }

    /**
     * Mirror the media list into the Rust library database. Items missing
     * from the phone are removed only with full access: with partial access
     * the list is incomplete on purpose.
     */
    private suspend fun syncToRust(items: List<GalleryMedia>, removeMissing: Boolean) {
        val core = core ?: return
        try {
            val stats = withContext(Dispatchers.IO) {
                val sync = core.beginSync()
                for (chunk in items.chunked(500)) {
                    core.applyBatch(sync, chunk.map { it.toRust() })
                }
                if (removeMissing) core.finishSync(sync)
                core.stats()
            }
            _state.update { it.copy(stats = stats, coreStatus = statusLine(stats)) }
            if (_state.value.duplicates.groups != null && !_state.value.duplicates.running) {
                reloadDuplicateGroups()
            }
        } catch (e: GalleryException) {
            Log.e(TAG, "sync failed", e)
            _state.update { it.copy(coreStatus = "Rust sync failed: ${e.message}") }
        }
    }

    /** Hash every not-yet-hashed file in Rust, then list exact duplicates. */
    fun scanDuplicates() {
        val core = core ?: return
        if (hashJob?.isActive == true) return
        hashJob = viewModelScope.launch {
            _state.update { it.copy(duplicates = it.duplicates.copy(running = true, done = 0, error = null)) }
            try {
                withContext(Dispatchers.IO) {
                    val start = core.stats()
                    val total = (start.total - start.hashed - start.hashFailed).toInt()
                    _state.update { it.copy(duplicates = it.duplicates.copy(total = total)) }
                    val original = MediaPermissions.hasOriginalAccess(getApplication())
                    var done = 0
                    while (isActive) {
                        val jobs = core.pendingHashJobs(64u)
                        if (jobs.isEmpty()) break
                        for (job in jobs) {
                            hashOne(core, job.key, job.uri, original)
                            done++
                        }
                        _state.update { it.copy(duplicates = it.duplicates.copy(done = done)) }
                    }
                }
                reloadDuplicateGroups()
                val stats = withContext(Dispatchers.IO) { core.stats() }
                _state.update { it.copy(stats = stats, coreStatus = statusLine(stats)) }
            } catch (e: GalleryException) {
                _state.update { it.copy(duplicates = it.duplicates.copy(error = e.message)) }
            } finally {
                _state.update { it.copy(duplicates = it.duplicates.copy(running = false)) }
            }
        }
    }

    private fun hashOne(core: GalleryCore, key: String, uriString: String, original: Boolean) {
        val uri = Uri.parse(uriString)
        // setRequireOriginal: read the real bytes including GPS data, so the
        // hash matches the actual file (needed for byte-exact Defuse later).
        val openUri = if (original) MediaStore.setRequireOriginal(uri) else uri
        try {
            val pfd = resolver.openFileDescriptor(openUri, "r")
            if (pfd == null) {
                core.markHashFailed(key)
                return
            }
            // Rust takes ownership of the descriptor and closes it.
            core.hashFd(key, pfd.detachFd())
        } catch (e: GalleryException) {
            Log.w(TAG, "cannot hash $uriString: ${e.message}") // already marked failed in Rust
        } catch (e: Exception) {
            Log.w(TAG, "cannot open $uriString", e)
            core.markHashFailed(key)
        }
    }

    private suspend fun reloadDuplicateGroups() {
        val core = core ?: return
        val groups = withContext(Dispatchers.IO) { core.duplicateGroups() }
        _state.update { it.copy(duplicates = it.duplicates.copy(groups = groups)) }
    }

    private fun statusLine(s: LibraryStats): String {
        val hashed = if (s.total > 0u) " · ${(s.hashed * 100u / s.total)}% checked" else ""
        return "${coreVersion()} · ${s.total} items$hashed"
    }

    private fun sectionsOf(items: List<GalleryMedia>): List<DaySection> {
        val zone = ZoneId.systemDefault()
        val out = ArrayList<DaySection>()
        var start = 0
        var current: LocalDate? = null
        items.forEachIndexed { i, m ->
            val day = Instant.ofEpochMilli(m.sortTimeMs).atZone(zone).toLocalDate()
            if (day != current) {
                current?.let { out += DaySection(it, start, i - start) }
                current = day
                start = i
            }
        }
        current?.let { out += DaySection(it, start, items.size - start) }
        return out
    }

    private companion object {
        const val TAG = "LocalGallery"
    }
}
