package dev.localgallery.ui

import android.app.Activity
import android.net.Uri
import android.provider.MediaStore
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Home
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.localgallery.GalleryViewModel
import dev.localgallery.media.MediaAccess
import dev.localgallery.media.MediaPermissions

internal enum class Tab(val label: String, val icon: ImageVector) {
    PHOTOS("Photos", Icons.Filled.Home),
    PEOPLE("People", Icons.Filled.Face),
    CLEAN_UP("Clean up", Icons.Filled.Delete),
}

/** Viewer source: nothing open, all photos, or one person's photos (their id). */
private const val VIEWER_CLOSED = -2L
private const val VIEWER_ALL = -1L
private const val NO_PERSON = -1L

/** Top level: bottom tabs, plus the viewer and person pages on top. */
@Composable
fun GalleryRoot(viewModel: GalleryViewModel) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current

    var tab by rememberSaveable { mutableIntStateOf(Tab.PHOTOS.ordinal) }
    var viewerSource by rememberSaveable { mutableLongStateOf(VIEWER_CLOSED) }
    var viewerIndex by rememberSaveable { mutableIntStateOf(0) }
    var personId by rememberSaveable { mutableLongStateOf(NO_PERSON) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { viewModel.onAccessChanged(MediaPermissions.current(context)) }

    // Moving items to the trash needs the user's OK in a system dialog.
    // Trashed items stay recoverable for 30 days.
    val trashLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult(),
    ) { result -> if (result.resultCode == Activity.RESULT_OK) viewModel.requestRefresh() }

    val moveToTrash: (List<Uri>) -> Unit = { uris ->
        if (uris.isNotEmpty()) {
            val request = MediaStore.createTrashRequest(context.contentResolver, uris, true)
            trashLauncher.launch(IntentSenderRequest.Builder(request.intentSender).build())
        }
    }

    if (state.access == MediaAccess.NONE) {
        PermissionScreen(onGrant = { permissionLauncher.launch(MediaPermissions.toRequest()) })
        return
    }

    // Re-open the person page after rotation or process restore.
    LaunchedEffect(personId) {
        if (personId != NO_PERSON) viewModel.openPerson(personId) else viewModel.closePerson()
    }

    val faceActions = FaceActions(
        suggestions = viewModel::faceSuggestions,
        openPerson = { id ->
            viewerSource = VIEWER_CLOSED
            personId = id
        },
        assign = viewModel::assignFace,
        createPerson = viewModel::createPerson,
        notThisPerson = viewModel::notThisPerson,
        notAFace = viewModel::notAFace,
    )

    if (viewerSource != VIEWER_CLOSED) {
        val items = if (viewerSource == VIEWER_ALL) state.items else state.personDetail?.media.orEmpty()
        BackHandler { viewerSource = VIEWER_CLOSED }
        ViewerScreen(
            items = items,
            startIndex = viewerIndex,
            onClose = { viewerSource = VIEWER_CLOSED },
            onTrash = { moveToTrash(listOf(it)) },
            photoFaces = state.photoFaces,
            onPhotoShown = viewModel::loadPhotoFaces,
            faceActions = faceActions,
        )
        return
    }

    if (personId != NO_PERSON) {
        BackHandler { personId = NO_PERSON }
        PersonScreen(
            state = state,
            onBack = { personId = NO_PERSON },
            onOpenPhoto = { index ->
                viewerSource = personId
                viewerIndex = index
            },
            onRename = viewModel::renamePerson,
            onMerge = viewModel::mergePeople,
            onRemoveFaces = viewModel::removeFaces,
            onSetHidden = viewModel::setPersonHidden,
        )
        return
    }

    TabsScaffold(selected = Tab.entries[tab], onSelect = { tab = it.ordinal }) {
        when (Tab.entries[tab]) {
            Tab.PHOTOS -> GalleryGridScreen(
                state = state,
                onOpen = { index ->
                    viewerSource = VIEWER_ALL
                    viewerIndex = index
                },
                onAllowAll = { permissionLauncher.launch(MediaPermissions.toRequest()) },
            )
            Tab.PEOPLE -> PeopleScreen(
                state = state,
                onOpenPerson = { personId = it },
                onScan = viewModel::startFaceScan,
                onStop = viewModel::stopFaceScan,
                onSamePerson = viewModel::acceptMerge,
                onNotSamePerson = viewModel::dismissMerge,
            )
            Tab.CLEAN_UP -> DuplicatesScreen(
                state = state.duplicates,
                coreAvailable = state.stats != null,
                onScan = viewModel::scanDuplicates,
                onTrash = moveToTrash,
            )
        }
    }
}

/** The bottom navigation bar around the tab screens. */
@Composable
internal fun TabsScaffold(selected: Tab, onSelect: (Tab) -> Unit, content: @Composable () -> Unit) {
    Scaffold(
        contentWindowInsets = WindowInsets(0),
        bottomBar = {
            NavigationBar {
                Tab.entries.forEach { t ->
                    NavigationBarItem(
                        selected = selected == t,
                        onClick = { onSelect(t) },
                        icon = { Icon(t.icon, contentDescription = null) },
                        label = { Text(t.label) },
                    )
                }
            }
        },
    ) { padding ->
        // The tab screens have their own top bars; tell them the bottom
        // system inset is already taken care of by the navigation bar.
        val bottom = PaddingValues(bottom = padding.calculateBottomPadding())
        Box(Modifier.padding(bottom).consumeWindowInsets(bottom)) { content() }
    }
}
