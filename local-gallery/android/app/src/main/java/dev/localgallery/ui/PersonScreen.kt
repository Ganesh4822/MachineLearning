package dev.localgallery.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.BottomAppBar
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.localgallery.GalleryUiState
import dev.localgallery.core.FaceRef
import dev.localgallery.core.PersonSummary

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PersonScreen(
    state: GalleryUiState,
    onBack: () -> Unit,
    onOpenPhoto: (index: Int) -> Unit,
    onRename: (id: Long, name: String) -> Unit,
    onMerge: (keep: Long, other: Long) -> Unit,
    onRemoveFaces: (faceIds: List<Long>) -> Unit,
    onSetHidden: (id: Long, hidden: Boolean) -> Unit,
    startInReview: Boolean = false,
    initialSelection: Set<Long> = emptySet(),
) {
    // All faces removed from an unnamed person: it no longer exists.
    LaunchedEffect(state.personGone) { if (state.personGone) onBack() }

    val detail = state.personDetail
    var reviewing by rememberSaveable { mutableStateOf(startInReview) }
    var selected by remember { mutableStateOf(initialSelection) }
    var menuOpen by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var merging by remember { mutableStateOf(false) }

    val person = detail?.person
    val displayName = person?.name ?: "this person"

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    if (person != null) {
                        Column(Modifier.clickable { renaming = true }) {
                            Text(
                                person.name ?: "Add a name",
                                color = if (person.name == null) MaterialTheme.colorScheme.onSurfaceVariant else Color.Unspecified,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                if (reviewing) "Tap faces that aren't $displayName" else "${formatCount(detail.media.size)} photos",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                },
                navigationIcon = {
                    IconButton(onClick = {
                        if (reviewing) {
                            reviewing = false
                            selected = emptySet()
                        } else {
                            onBack()
                        }
                    }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                },
                actions = {
                    if (person != null) {
                        Box {
                            IconButton(onClick = { menuOpen = true }) {
                                Icon(Icons.Filled.MoreVert, contentDescription = "More")
                            }
                            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                                DropdownMenuItem(text = { Text(if (person.name == null) "Add a name" else "Rename") }, onClick = {
                                    menuOpen = false
                                    renaming = true
                                })
                                DropdownMenuItem(text = { Text("Same person as…") }, onClick = {
                                    menuOpen = false
                                    merging = true
                                })
                                DropdownMenuItem(text = { Text(if (reviewing) "Done reviewing" else "Review faces") }, onClick = {
                                    menuOpen = false
                                    reviewing = !reviewing
                                    selected = emptySet()
                                })
                                DropdownMenuItem(text = { Text(if (person.hidden) "Show in People" else "Hide from People") }, onClick = {
                                    menuOpen = false
                                    onSetHidden(person.id, !person.hidden)
                                })
                            }
                        }
                    }
                },
            )
        },
        bottomBar = {
            if (reviewing && selected.isNotEmpty()) {
                BottomAppBar {
                    Text("${selected.size} selected", modifier = Modifier.padding(start = 16.dp).weight(1f))
                    Button(
                        onClick = {
                            onRemoveFaces(selected.toList())
                            selected = emptySet()
                        },
                        modifier = Modifier.padding(end = 16.dp),
                    ) { Text("Not $displayName") }
                }
            }
        },
    ) { padding ->
        when {
            detail == null -> Box(Modifier.padding(padding).fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator()
            }
            reviewing -> LazyVerticalGrid(
                columns = GridCells.Adaptive(96.dp),
                modifier = Modifier.padding(padding).fillMaxSize(),
                contentPadding = PaddingValues(12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text(
                        "Faces you take out won't be added back to $displayName automatically.",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                items(detail.faces, key = { it.faceId }) { face ->
                    SelectableFace(face, face.faceId in selected) {
                        selected = if (face.faceId in selected) selected - face.faceId else selected + face.faceId
                    }
                }
            }
            else -> LazyVerticalGrid(
                columns = GridCells.Fixed(3),
                modifier = Modifier.padding(padding).fillMaxSize(),
                horizontalArrangement = Arrangement.spacedBy(2.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                items(detail.media.size, key = { detail.media[it].id }) { i ->
                    MediaTile(detail.media[i], onClick = { onOpenPhoto(i) })
                }
            }
        }
    }

    if (renaming && person != null) {
        RenameDialog(
            current = person.name.orEmpty(),
            onDismiss = { renaming = false },
            onSave = {
                onRename(person.id, it)
                renaming = false
            },
        )
    }
    if (merging && person != null) {
        MergeDialog(
            person = person,
            others = state.people.filter { it.id != person.id },
            onDismiss = { merging = false },
            onMerge = { other ->
                onMerge(person.id, other.id)
                merging = false
            },
        )
    }
}

@Composable
private fun SelectableFace(face: FaceRef, selected: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    Box(
        Modifier
            .aspectRatio(1f)
            .clickable(onClick = onClick)
            .then(if (selected) Modifier.border(3.dp, MaterialTheme.colorScheme.error, shape) else Modifier),
    ) {
        FaceAvatar(face, size = 96.dp, shape = shape, modifier = Modifier.fillMaxSize())
        if (selected) {
            Icon(
                Icons.Filled.Check,
                contentDescription = "Selected",
                tint = Color.White,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(6.dp)
                    .background(MaterialTheme.colorScheme.error, CircleShape)
                    .padding(2.dp),
            )
        }
    }
}

@Composable
private fun RenameDialog(current: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    var text by rememberSaveable { mutableStateOf(current) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Name") },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                singleLine = true,
                placeholder = { Text("Who is this?") },
            )
        },
        confirmButton = { TextButton(onClick = { onSave(text) }) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Pick another person who is really the same person, then confirm. */
@Composable
private fun MergeDialog(
    person: PersonSummary,
    others: List<PersonSummary>,
    onDismiss: () -> Unit,
    onMerge: (PersonSummary) -> Unit,
) {
    var chosen by remember { mutableStateOf<PersonSummary?>(null) }
    val pick = chosen
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (pick == null) "Same person as…" else "Combine these people?") },
        text = {
            if (pick == null) {
                if (others.isEmpty()) {
                    Text("There is nobody else yet.")
                } else {
                    LazyColumn(Modifier.heightIn(max = 400.dp)) {
                        items(others, key = { it.id }) { other ->
                            Row(
                                Modifier.fillMaxWidth().clickable { chosen = other }.padding(vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                FaceAvatar(other.cover, size = 48.dp)
                                Spacer(Modifier.width(12.dp))
                                Column {
                                    Text(other.name ?: "No name", style = MaterialTheme.typography.bodyLarge)
                                    Text("${formatCount(other.photoCount)} photos", style = MaterialTheme.typography.labelSmall)
                                }
                            }
                        }
                    }
                }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    FaceAvatar(person.cover, size = 56.dp)
                    Text("  +  ", style = MaterialTheme.typography.titleLarge)
                    FaceAvatar(pick.cover, size = 56.dp)
                    Spacer(Modifier.width(12.dp))
                    Text(
                        "Their ${formatCount(pick.photoCount)} photos will be combined" +
                            ((person.name ?: pick.name)?.let { " under \"$it\"." } ?: "."),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
        },
        confirmButton = {
            if (pick != null) TextButton(onClick = { onMerge(pick) }) { Text("Combine") }
        },
        dismissButton = {
            TextButton(onClick = { if (pick != null) chosen = null else onDismiss() }) {
                Text(if (pick != null) "Back" else "Cancel")
            }
        },
    )
}
