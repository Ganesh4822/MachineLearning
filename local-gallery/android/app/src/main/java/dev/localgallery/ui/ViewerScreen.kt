package dev.localgallery.ui

import android.content.Intent
import android.net.Uri
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import coil3.compose.AsyncImage
import dev.localgallery.core.AssetFace
import dev.localgallery.media.GalleryMedia
import me.saket.telephoto.zoomable.coil3.ZoomableAsyncImage
import androidx.media3.common.MediaItem as PlayerItem

/** Full-screen viewer: swipe between items, pinch or double-tap to zoom. */
@Composable
fun ViewerScreen(
    items: List<GalleryMedia>,
    startIndex: Int,
    onClose: () -> Unit,
    onTrash: (Uri) -> Unit,
    /** Faces per photo key, as far as loaded. */
    photoFaces: Map<String, List<AssetFace>> = emptyMap(),
    /** Asks for a photo's faces when it comes into view. */
    onPhotoShown: (photoKey: String) -> Unit = {},
    faceActions: FaceActions? = null,
) {
    if (items.isEmpty()) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    val pagerState = rememberPagerState(initialPage = startIndex.coerceIn(0, items.lastIndex)) { items.size }
    var chromeVisible by remember { mutableStateOf(true) }
    var openFaceId by remember { mutableStateOf<Long?>(null) }
    val context = LocalContext.current

    LaunchedEffect(pagerState.currentPage) {
        openFaceId = null
        items.getOrNull(pagerState.currentPage)?.takeIf { !it.isVideo }?.let { onPhotoShown(it.id.toString()) }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        HorizontalPager(
            state = pagerState,
            key = { items[it].id },
            beyondViewportPageCount = 1,
            modifier = Modifier.fillMaxSize(),
        ) { page ->
            val media = items[page]
            if (media.isVideo) {
                VideoPage(
                    media = media,
                    isCurrent = pagerState.currentPage == page,
                    onControlsVisible = { chromeVisible = it },
                )
            } else if (LocalInspectionMode.current) {
                // Previews and screenshots: the zoomable image can't load there.
                AsyncImage(
                    model = media.thumb,
                    contentDescription = null,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                ZoomableAsyncImage(
                    model = media.uri,
                    contentDescription = null,
                    modifier = Modifier.fillMaxSize(),
                    onClick = { chromeVisible = !chromeVisible },
                )
            }
        }

        val current = items.getOrNull(pagerState.currentPage)
        val currentKey = current?.id?.toString()
        val faces = if (current != null && !current.isVideo) photoFaces[currentKey].orEmpty() else emptyList()
        if (chromeVisible && faces.isNotEmpty()) {
            FaceStrip(
                faces = faces,
                onFace = { openFaceId = it.face.faceId },
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.45f))
                    .navigationBarsPadding(),
            )
        }
        // Looked up by id, so the sheet follows changes (and closes if the face is gone).
        val openFace = openFaceId?.let { id -> faces.firstOrNull { it.face.faceId == id } }
        if (openFace != null && faceActions != null && currentKey != null) {
            FaceSheet(photoKey = currentKey, face = openFace, actions = faceActions, onDismiss = { openFaceId = null })
        }
        if (chromeVisible && current != null) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.45f))
                    .statusBarsPadding()
                    .padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onClose) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = Color.White)
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        formatDateTime(current.sortTimeMs),
                        color = Color.White,
                        style = MaterialTheme.typography.titleSmall,
                    )
                    val size = if (current.width > 0 && current.height > 0) "${current.width}×${current.height}" else null
                    Text(
                        listOfNotNull(current.album, formatBytes(context, current.sizeBytes), size).joinToString(" · "),
                        color = Color.White.copy(alpha = 0.8f),
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                IconButton(onClick = { share(context, current) }) {
                    Icon(Icons.Filled.Share, contentDescription = "Share", tint = Color.White)
                }
                IconButton(onClick = { onTrash(current.uri) }) {
                    Icon(Icons.Filled.Delete, contentDescription = "Move to trash", tint = Color.White)
                }
            }
        }
    }
}

@Composable
private fun VideoPage(media: GalleryMedia, isCurrent: Boolean, onControlsVisible: (Boolean) -> Unit) {
    if (!isCurrent) {
        // Only the visible page gets a player; neighbours show a still.
        AsyncImage(
            model = media.thumb,
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize(),
        )
        return
    }
    val context = LocalContext.current
    val player = remember(media.uri) {
        ExoPlayer.Builder(context).build().apply {
            setMediaItem(PlayerItem.fromUri(media.uri))
            prepare()
            playWhenReady = true
        }
    }
    DisposableEffect(player) { onDispose { player.release() } }
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { player.pause() }
    AndroidView(
        factory = { ctx ->
            PlayerView(ctx).apply {
                this.player = player
                setControllerVisibilityListener(
                    PlayerView.ControllerVisibilityListener { v -> onControlsVisible(v == View.VISIBLE) },
                )
            }
        },
        modifier = Modifier.fillMaxSize().navigationBarsPadding(),
    )
}

private fun share(context: android.content.Context, media: GalleryMedia) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = media.mime ?: if (media.isVideo) "video/*" else "image/*"
        putExtra(Intent.EXTRA_STREAM, media.uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(Intent.createChooser(send, null))
}
