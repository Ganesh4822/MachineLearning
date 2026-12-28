package dev.localgallery.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.localgallery.FaceScanState
import dev.localgallery.GalleryUiState
import dev.localgallery.core.FaceStats
import dev.localgallery.core.MergeSuggestion
import dev.localgallery.core.PersonSummary
import dev.localgallery.faces.pendingPhotos

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PeopleScreen(
    state: GalleryUiState,
    onOpenPerson: (Long) -> Unit,
    onScan: () -> Unit,
    onStop: () -> Unit,
    onSamePerson: (MergeSuggestion) -> Unit = {},
    onNotSamePerson: (MergeSuggestion) -> Unit = {},
) {
    var showHidden by rememberSaveable { mutableStateOf(false) }
    val hiddenCount = state.people.count { it.hidden }
    val visible = state.people.filter { showHidden || !it.hidden }

    Scaffold(topBar = { TopAppBar(title = { Text("People") }) }) { padding ->
        LazyVerticalGrid(
            columns = GridCells.Adaptive(104.dp),
            modifier = Modifier.padding(padding).fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                ScanCard(state.faceStats, state.faceScan, onScan, onStop)
            }
            state.mergeSuggestions.firstOrNull()?.let { suggestion ->
                item(span = { GridItemSpan(maxLineSpan) }, key = "same-${suggestion.a.id}-${suggestion.b.id}") {
                    SamePersonCard(
                        suggestion,
                        onYes = { onSamePerson(suggestion) },
                        onNo = { onNotSamePerson(suggestion) },
                    )
                }
            }
            if (visible.isEmpty() && state.faceStats?.let { it.photosScanned > 0u } == true && !state.faceScan.running) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text(
                        "No people yet. Someone becomes a person here once their face has been " +
                            "found in at least 3 photos.",
                        style = MaterialTheme.typography.bodyMedium,
                        textAlign = TextAlign.Center,
                    )
                }
            }
            items(visible, key = { it.id }) { person ->
                PersonTile(person, onClick = { onOpenPerson(person.id) })
            }
            if (hiddenCount > 0) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    TextButton(onClick = { showHidden = !showHidden }) {
                        Text(if (showHidden) "Don't show hidden people" else "Show $hiddenCount hidden")
                    }
                }
            }
        }
    }
}

@Composable
private fun ScanCard(stats: FaceStats?, scan: FaceScanState, onScan: () -> Unit, onStop: () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            if (stats != null) {
                val pending = pendingPhotos(stats.photos, stats.photosScanned, stats.photosFailed)
                if (stats.photosScanned == 0uL && !scan.running) {
                    Text("Find the people in your photos", style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "The app looks for faces in your photos and groups them by person. " +
                            "Then you can name people and see all the photos they're in.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                } else {
                    Text(
                        "${formatCount(stats.people)} people in ${formatCount(stats.photosScanned)} " +
                            "of ${formatCount(stats.photos)} photos",
                        style = MaterialTheme.typography.titleMedium,
                    )
                }
                if (stats.photosFailed > 0u) {
                    Text("${formatCount(stats.photosFailed)} photos couldn't be read.", style = MaterialTheme.typography.bodySmall)
                }
                Spacer(Modifier.height(10.dp))
                when {
                    scan.running -> {
                        val fraction = if (scan.total > 0) scan.done.toFloat() / scan.total else 0f
                        LinearProgressIndicator(progress = { fraction }, modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.height(6.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "Looking for faces… ${formatCount(scan.done)} of ${formatCount(scan.total)}",
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.weight(1f),
                            )
                            OutlinedButton(onClick = onStop) { Text("Pause") }
                        }
                    }
                    pending > 0 -> Button(onClick = onScan) { Text("Scan ${formatCount(pending)} photos now") }
                    else -> Text("All photos have been scanned.", style = MaterialTheme.typography.bodyMedium)
                }
            }
            scan.error?.let {
                Spacer(Modifier.height(6.dp))
                Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
            }
            Spacer(Modifier.height(8.dp))
            Text(
                "Faces are found and recognised on this phone only. Scanning also runs by itself " +
                    "while the phone is charging.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** "Same person?": two people whose faces look alike; one tap to combine. */
@Composable
private fun SamePersonCard(suggestion: MergeSuggestion, onYes: () -> Unit, onNo: () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Text("Same person?", style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.height(12.dp))
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                for (p in listOf(suggestion.a, suggestion.b)) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        FaceAvatar(p.cover, size = 80.dp)
                        Spacer(Modifier.height(6.dp))
                        Text(p.name ?: "No name", style = MaterialTheme.typography.titleSmall)
                        Text(
                            "${formatCount(p.photoCount)} photos",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onNo) { Text("No") }
                Spacer(Modifier.width(8.dp))
                Button(onClick = onYes) { Text("Yes, combine") }
            }
        }
    }
}

@Composable
private fun PersonTile(person: PersonSummary, onClick: () -> Unit) {
    Column(
        Modifier.clickable(onClick = onClick).padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        FaceAvatar(person.cover, size = 96.dp)
        Spacer(Modifier.height(6.dp))
        Text(
            person.name ?: "Add a name",
            style = MaterialTheme.typography.titleSmall,
            color = if (person.name == null) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.width(104.dp),
            textAlign = TextAlign.Center,
        )
        Text(
            "${formatCount(person.photoCount)} photos" + if (person.hidden) " · hidden" else "",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
