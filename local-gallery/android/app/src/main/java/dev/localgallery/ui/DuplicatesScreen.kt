package dev.localgallery.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import dev.localgallery.DuplicatesState
import dev.localgallery.core.DuplicateGroup
import dev.localgallery.media.MediaThumb

/** How many files one system trash dialog asks about. */
private const val TRASH_BATCH = 500

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DuplicatesScreen(
    state: DuplicatesState,
    coreAvailable: Boolean,
    onScan: () -> Unit,
    onTrash: (List<Uri>) -> Unit,
    onBack: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Duplicates") },
                navigationIcon = {
                    if (onBack != null) {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                        }
                    }
                },
            )
        },
    ) { padding ->
        LazyColumn(
            modifier = Modifier.padding(padding),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                Text(
                    "Finds files that are exact byte-for-byte copies (for example a photo saved " +
                        "twice from a chat). The Rust core reads each file once. Nothing is deleted " +
                        "without your OK, and trashed files can be restored for 30 days.",
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            when {
                !coreAvailable -> item {
                    Text(
                        "The Rust core isn't running. The line under the title on the main screen says why.",
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                state.running -> item {
                    Column {
                        val fraction = if (state.total > 0) state.done.toFloat() / state.total else 0f
                        LinearProgressIndicator(progress = { fraction }, modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.height(6.dp))
                        Text("Checked ${formatCount(state.done)} of ${formatCount(state.total)} files")
                    }
                }
                else -> item {
                    OutlinedButton(onClick = onScan) {
                        Text(if (state.groups == null) "Scan for duplicates" else "Scan again")
                    }
                }
            }
            state.error?.let { msg -> item { Text(msg, color = MaterialTheme.colorScheme.error) } }

            val groups = state.groups
            if (groups != null && !state.running) {
                if (groups.isEmpty()) {
                    item { Text("No exact duplicates found.") }
                } else {
                    val extra = groups.flatMap { it.members.drop(1) }
                    val wasted = groups.sumOf { it.wastedBytes.toLong() }
                    item {
                        Column {
                            Text(
                                "${formatCount(groups.size)} groups · ${formatBytes(context, wasted)} can be freed",
                                style = MaterialTheme.typography.titleMedium,
                            )
                            Text(
                                "The oldest copy in each group is kept.",
                                style = MaterialTheme.typography.bodySmall,
                            )
                            Spacer(Modifier.height(8.dp))
                            val batch = extra.take(TRASH_BATCH)
                            Button(onClick = { onTrash(batch.map { Uri.parse(it.uri) }) }) {
                                Text("Move ${formatCount(batch.size)} extra copies to trash")
                            }
                            if (extra.size > TRASH_BATCH) {
                                Text(
                                    "Up to $TRASH_BATCH at a time; press again for the rest.",
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                    items(groups, key = { it.hashHex }) { DuplicateGroupCard(it) }
                }
            }
        }
    }
}

@Composable
private fun DuplicateGroupCard(group: DuplicateGroup) {
    val context = LocalContext.current
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp)) {
            Text(
                "${group.members.size} copies · ${formatBytes(context, group.sizeBytes.toLong())} each",
                style = MaterialTheme.typography.titleSmall,
            )
            Spacer(Modifier.height(8.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                itemsIndexed(group.members, key = { _, m -> m.key }) { i, m ->
                    Column(Modifier.width(96.dp)) {
                        Box {
                            AsyncImage(
                                model = MediaThumb(Uri.parse(m.uri), m.modifiedAtMs),
                                contentDescription = null,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.size(96.dp).clip(RoundedCornerShape(8.dp)),
                            )
                            Text(
                                if (i == 0) "Keep" else "Copy",
                                color = Color.White,
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier
                                    .align(Alignment.TopStart)
                                    .padding(4.dp)
                                    .background(
                                        if (i == 0) Color(0xFF2E7D32) else Color.Black.copy(alpha = 0.6f),
                                        RoundedCornerShape(4.dp),
                                    )
                                    .padding(horizontal = 4.dp, vertical = 1.dp),
                            )
                        }
                        Text(
                            m.album ?: "",
                            style = MaterialTheme.typography.labelSmall,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}
