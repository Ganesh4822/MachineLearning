package dev.localgallery.ui

import android.app.Activity
import android.net.Uri
import android.provider.MediaStore
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.localgallery.GalleryViewModel
import dev.localgallery.media.MediaAccess
import dev.localgallery.media.MediaPermissions

private const val SCREEN_GRID = 0
private const val SCREEN_VIEWER = 1
private const val SCREEN_DUPLICATES = 2

/** Top-level navigation: grid, full-screen viewer, duplicates. */
@Composable
fun GalleryRoot(viewModel: GalleryViewModel) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current

    var screen by rememberSaveable { mutableIntStateOf(SCREEN_GRID) }
    var viewerIndex by rememberSaveable { mutableIntStateOf(0) }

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

    when (screen) {
        SCREEN_VIEWER -> {
            BackHandler { screen = SCREEN_GRID }
            ViewerScreen(
                items = state.items,
                startIndex = viewerIndex,
                onClose = { screen = SCREEN_GRID },
                onTrash = { moveToTrash(listOf(it)) },
            )
        }
        SCREEN_DUPLICATES -> {
            BackHandler { screen = SCREEN_GRID }
            DuplicatesScreen(
                state = state.duplicates,
                coreAvailable = state.stats != null,
                onScan = viewModel::scanDuplicates,
                onTrash = moveToTrash,
                onBack = { screen = SCREEN_GRID },
            )
        }
        else -> GalleryGridScreen(
            state = state,
            onOpen = { index ->
                viewerIndex = index
                screen = SCREEN_VIEWER
            },
            onDuplicates = { screen = SCREEN_DUPLICATES },
            onAllowAll = { permissionLauncher.launch(MediaPermissions.toRequest()) },
        )
    }
}
