package dev.localgallery.ui

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.localgallery.DaySection
import dev.localgallery.GalleryUiState
import dev.localgallery.media.GalleryMedia
import dev.localgallery.media.MediaAccess
import java.time.LocalDate

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GalleryGridScreen(
    state: GalleryUiState,
    onOpen: (index: Int) -> Unit,
    onDuplicates: () -> Unit,
    onAllowAll: () -> Unit,
) {
    var columns by rememberSaveable { mutableIntStateOf(4) }
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("Local Gallery")
                        if (state.coreStatus.isNotEmpty()) {
                            Text(
                                state.coreStatus,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                },
                actions = {
                    TextButton(onClick = onDuplicates) { Text("Duplicates") }
                    TextButton(onClick = { columns = if (columns >= 6) 3 else columns + 1 }) {
                        Text("$columns cols")
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.padding(top = padding.calculateTopPadding())) {
            if (state.access == MediaAccess.PARTIAL) PartialAccessBanner(onAllowAll)
            when {
                state.items.isEmpty() && (state.loading || state.access == MediaAccess.UNKNOWN) ->
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator()
                    }
                state.items.isEmpty() ->
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text("No photos or videos found")
                    }
                else -> MediaGrid(
                    items = state.items,
                    sections = state.sections,
                    columns = columns,
                    bottomPadding = PaddingValues(bottom = padding.calculateBottomPadding()),
                    onOpen = onOpen,
                )
            }
        }
    }
}

@Composable
private fun MediaGrid(
    items: List<GalleryMedia>,
    sections: List<DaySection>,
    columns: Int,
    bottomPadding: PaddingValues,
    onOpen: (Int) -> Unit,
) {
    val today = LocalDate.now()
    LazyVerticalGrid(
        columns = GridCells.Fixed(columns),
        modifier = Modifier.fillMaxSize(),
        contentPadding = bottomPadding,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        for (section in sections) {
            item(
                key = "day-${section.date}",
                span = { GridItemSpan(maxLineSpan) },
                contentType = "header",
            ) {
                Text(
                    formatDay(section.date, today),
                    style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.padding(start = 12.dp, top = 14.dp, bottom = 6.dp),
                )
            }
            items(
                count = section.count,
                key = { i -> items[section.start + i].id },
                contentType = { "tile" },
            ) { i ->
                val index = section.start + i
                MediaTile(items[index], onClick = { onOpen(index) })
            }
        }
    }
}

@Composable
private fun MediaTile(media: GalleryMedia, onClick: () -> Unit) {
    Box(
        Modifier
            .aspectRatio(1f)
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable(onClick = onClick),
    ) {
        AsyncImage(
            model = media.thumb,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
        )
        if (media.isVideo) {
            Text(
                media.durationMs?.let(::formatDuration) ?: "Video",
                color = Color.White,
                style = MaterialTheme.typography.labelSmall,
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(4.dp)
                    .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(4.dp))
                    .padding(horizontal = 4.dp, vertical = 1.dp),
            )
        }
    }
}

@Composable
private fun PartialAccessBanner(onAllowAll: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.secondaryContainer, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Showing only the photos you selected.",
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onAllowAll) { Text("Allow all") }
        }
    }
}

@Composable
fun PermissionScreen(onGrant: () -> Unit) {
    val context = LocalContext.current
    Surface(Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().padding(32.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text("Local Gallery", style = MaterialTheme.typography.headlineMedium)
            Spacer(Modifier.height(16.dp))
            Text(
                "To show your photos and videos, the app needs access to them.\n\n" +
                    "Everything stays on this phone: the app has no internet permission, " +
                    "so Android blocks it from going online.",
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.bodyLarge,
            )
            Spacer(Modifier.height(24.dp))
            Button(onClick = onGrant) { Text("Allow access") }
            Spacer(Modifier.height(8.dp))
            // If the user denied twice, Android stops showing the dialog.
            OutlinedButton(onClick = {
                context.startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", context.packageName, null),
                    ),
                )
            }) { Text("Open app settings") }
        }
    }
}
