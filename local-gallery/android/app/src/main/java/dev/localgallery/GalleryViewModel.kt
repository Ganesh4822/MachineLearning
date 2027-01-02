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
import dev.localgallery.core.AssetFace
import dev.localgallery.core.DuplicateGroup
import dev.localgallery.core.FaceRef
import dev.localgallery.core.FaceStats
import dev.localgallery.core.GalleryCore
import dev.localgallery.core.GalleryException
import dev.localgallery.core.LibraryStats
import dev.localgallery.core.MergeSuggestion
import dev.localgallery.core.PersonMatch
import dev.localgallery.core.PersonSummary
import dev.localgallery.core.coreVersion
import dev.localgallery.faces.FaceScanWorker
import dev.localgallery.faces.FaceScanner
import dev.localgallery.faces.ScanOutcome
import dev.localgallery.media.GalleryMedia
import dev.localgallery.media.MediaAccess
import dev.localgallery.media.MediaPermissions
import dev.localgallery.media.MediaStoreSource
import dev.localgallery.ui.formatCount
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

data class FaceScanState(
    val running: Boolean = false,
    val done: Int = 0,
    val total: Int = 0,
    /** Why scanning can't run (e.g. models failed to load). */
    val error: String? = null,
)

/** The person currently open, with their photos and faces. */
data class PersonDetail(
    val person: PersonSummary,
    /** Their photos, newest first, as gallery items. */
    val media: List<GalleryMedia>,
    /** Their faces, best first (for review). */
    val faces: List<FaceRef>,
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
    val faceStats: FaceStats? = null,
    /** Everyone with at least one face, including hidden people. */
    val people: List<PersonSummary> = emptyList(),
    val faceScan: FaceScanState = FaceScanState(),
    val personDetail: PersonDetail? = null,
    /** The open person no longer exists (e.g. all their faces were removed). */
    val personGone: Boolean = false,
    /** Faces of recently viewed photos, by photo key (for the viewer). */
    val photoFaces: Map<String, List<AssetFace>> = emptyMap(),
    /** "Same person?" questions, most likely first. */
    val mergeSuggestions: List<MergeSuggestion> = emptyList(),
)

class GalleryViewModel(app: Application) : AndroidViewModel(app) {

    private val galleryApp = app as GalleryApp
    private val resolver = app.contentResolver
    private val coreResult: Result<GalleryCore> = galleryApp.core
    private val core: GalleryCore? = coreResult.getOrNull()

    private val _state = MutableStateFlow(GalleryUiState())
    val state: StateFlow<GalleryUiState> = _state.asStateFlow()

    /** Refresh requests are merged, so bursts of changes cause one reload. */
    private val refreshRequests = Channel<Unit>(Channel.CONFLATED)
    private var hashJob: Job? = null
    private var faceScanJob: Job? = null
    private var openPersonId: Long? = null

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

    private suspend fun syncToRust(items: List<GalleryMedia>, removeMissing: Boolean) {
        val core = core ?: return
        try {
            val stats = withContext(Dispatchers.IO) { LibrarySync.syncItems(core, items, removeMissing) }
            _state.update { it.copy(stats = stats, coreStatus = statusLine(stats)) }
            if (_state.value.duplicates.groups != null && !_state.value.duplicates.running) {
                reloadDuplicateGroups()
            }
            refreshPeople()
            // New photos to look at: let the background job handle them on the charger.
            val pending = withContext(Dispatchers.IO) { core.pendingFaceJobs(1u) }
            if (pending.isNotEmpty()) FaceScanWorker.schedule(getApplication())
        } catch (e: GalleryException) {
            Log.e(TAG, "sync failed", e)
            _state.update { it.copy(coreStatus = "Rust sync failed: ${e.message}") }
        }
    }

    // ---- Duplicates -------------------------------------------------------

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

    // ---- Faces and people -------------------------------------------------

    /** Re-read face counts, the people list and the open person. */
    fun refreshPeople() {
        val core = core ?: return
        viewModelScope.launch {
            try {
                val (stats, people) = withContext(Dispatchers.IO) { core.faceStats() to core.people(true) }
                val maybeSame = withContext(Dispatchers.IO) { core.mergeSuggestions(3u) }
                _state.update { it.copy(faceStats = stats, people = people, mergeSuggestions = maybeSame) }
                openPersonId?.let { loadPerson(it) }
            } catch (e: GalleryException) {
                Log.e(TAG, "people refresh failed", e)
            }
        }
    }

    /** Scan photos for faces now, while the app is open. */
    fun startFaceScan() {
        if (faceScanJob?.isActive == true) return
        faceScanJob = viewModelScope.launch {
            _state.update { it.copy(faceScan = FaceScanState(running = true)) }
            val outcome = FaceScanner(galleryApp).scan(
                onProgress = { p -> _state.update { it.copy(faceScan = it.faceScan.copy(done = p.done, total = p.total)) } },
                onGrouped = { refreshPeople() },
            ) // stopFaceScan() cancels this coroutine, which stops the scan
            val error = when (outcome) {
                is ScanOutcome.Failed -> outcome.message
                ScanOutcome.AlreadyRunning -> "A scan is already running in the background. Try again in a moment."
                is ScanOutcome.Done -> null
            }
            _state.update { it.copy(faceScan = it.faceScan.copy(running = false, error = error)) }
            refreshPeople()
        }
    }

    fun stopFaceScan() {
        faceScanJob?.cancel()
        _state.update { it.copy(faceScan = it.faceScan.copy(running = false)) }
    }

    fun openPerson(id: Long) {
        openPersonId = id
        _state.update { it.copy(personDetail = null, personGone = false) }
        viewModelScope.launch { loadPerson(id) }
    }

    fun closePerson() {
        openPersonId = null
        _state.update { it.copy(personDetail = null, personGone = false) }
    }

    private suspend fun loadPerson(id: Long) {
        val core = core ?: return
        try {
            val detail = withContext(Dispatchers.IO) {
                val person = core.people(true).firstOrNull { it.id == id } ?: return@withContext null
                val byKey = _state.value.items.associateBy { it.id.toString() }
                PersonDetail(
                    person = person,
                    media = core.personMediaKeys(id).mapNotNull { byKey[it] },
                    faces = core.personFaces(id),
                )
            }
            if (openPersonId != id) return
            _state.update { it.copy(personDetail = detail, personGone = detail == null) }
        } catch (e: GalleryException) {
            Log.e(TAG, "cannot load person $id", e)
        }
    }

    private fun editPeople(action: (GalleryCore) -> Unit) {
        val core = core ?: return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { action(core) }
            } catch (e: GalleryException) {
                Log.e(TAG, "people edit failed", e)
            }
            refreshPeople()
        }
    }

    fun renamePerson(id: Long, name: String) = editPeople { it.renamePerson(id, name) }

    /** Fold `other` into `keep`. */
    fun mergePeople(keep: Long, other: Long) = editPeople { it.mergePeople(keep, other) }

    /** "Not this person" for each face. */
    fun removeFaces(faceIds: List<Long>) = editPeople { core -> faceIds.forEach { core.removeFaceFromPerson(it) } }

    fun setPersonHidden(id: Long, hidden: Boolean) = editPeople { it.setPersonHidden(id, hidden) }

    /** "Same person?" → Yes. Keeps the named one, else the one with more photos. */
    fun acceptMerge(s: MergeSuggestion) {
        val aFirst = when {
            s.a.name != null && s.b.name == null -> true
            s.b.name != null && s.a.name == null -> false
            else -> s.a.photoCount >= s.b.photoCount
        }
        val (keep, other) = if (aFirst) s.a to s.b else s.b to s.a
        editPeople { it.mergePeople(keep.id, other.id) }
    }

    /** "Same person?" → No. Never asked again for this pair. */
    fun dismissMerge(s: MergeSuggestion) = editPeople { it.dismissMerge(s.a.id, s.b.id) }

    // ---- Faces in the viewer ----------------------------------------------

    /** Load the faces of a photo for the viewer's face row. */
    fun loadPhotoFaces(photoKey: String) {
        val core = core ?: return
        viewModelScope.launch {
            val faces = try {
                withContext(Dispatchers.IO) { core.assetFaces(photoKey) }
            } catch (e: GalleryException) {
                Log.w(TAG, "faces for $photoKey: ${e.message}")
                return@launch
            }
            _state.update { st ->
                // Keep only the most recent photos.
                val updated = (st.photoFaces - photoKey) + (photoKey to faces)
                st.copy(photoFaces = if (updated.size > 30) updated.entries.drop(updated.size - 30).associate { it.toPair() } else updated)
            }
        }
    }

    /** "Who is this?" candidates for a face, best first. */
    suspend fun faceSuggestions(faceId: Long): List<PersonMatch> {
        val core = core ?: return emptyList()
        return withContext(Dispatchers.IO) {
            try {
                core.faceSuggestions(faceId, 5u)
            } catch (e: GalleryException) {
                Log.w(TAG, "suggestions for face $faceId: ${e.message}")
                emptyList()
            }
        }
    }

    private fun editFace(photoKey: String, action: (GalleryCore) -> Unit) {
        val core = core ?: return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { action(core) }
            } catch (e: GalleryException) {
                Log.e(TAG, "face edit failed", e)
            }
            loadPhotoFaces(photoKey)
            refreshPeople()
        }
    }

    fun assignFace(photoKey: String, faceId: Long, personId: Long) =
        editFace(photoKey) { it.assignFace(faceId, personId) }

    fun createPerson(photoKey: String, faceId: Long, name: String) =
        editFace(photoKey) { it.createPerson(faceId, name.trim().ifEmpty { null }) }

    fun notThisPerson(photoKey: String, faceId: Long) = editFace(photoKey) { it.removeFaceFromPerson(faceId) }

    fun notAFace(photoKey: String, faceId: Long) = editFace(photoKey) { it.deleteFace(faceId) }

    // ---- Helpers ----------------------------------------------------------

    private fun statusLine(s: LibraryStats): String {
        val hashed = if (s.total > 0u) " · ${(s.hashed * 100u / s.total)}% checked" else ""
        return "${coreVersion()} · ${formatCount(s.total)} items$hashed"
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
