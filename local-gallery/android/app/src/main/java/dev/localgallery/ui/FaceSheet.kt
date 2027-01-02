package dev.localgallery.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.SheetValue
import androidx.compose.material3.rememberBottomSheetState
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
import dev.localgallery.core.AssetFace
import dev.localgallery.core.PersonMatch

/**
 * What the viewer can do with a face. Every action names the photo so its
 * face row can be refreshed afterwards.
 */
class FaceActions(
    /** People this face may be, best first (runs in the background). */
    val suggestions: suspend (faceId: Long) -> List<PersonMatch>,
    val openPerson: (personId: Long) -> Unit,
    val assign: (photoKey: String, faceId: Long, personId: Long) -> Unit,
    val createPerson: (photoKey: String, faceId: Long, name: String) -> Unit,
    val notThisPerson: (photoKey: String, faceId: Long) -> Unit,
    val notAFace: (photoKey: String, faceId: Long) -> Unit,
)

/** The people in a photo, as a row of small faces with names. */
@Composable
fun FaceStrip(faces: List<AssetFace>, onFace: (AssetFace) -> Unit, modifier: Modifier = Modifier) {
    LazyRow(
        modifier = modifier,
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        items(faces, key = { it.face.faceId }) { f ->
            Column(
                Modifier.width(64.dp).clickable { onFace(f) },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                FaceAvatar(
                    f.face,
                    size = 52.dp,
                    // Unknown faces get a ring: tap to say who it is.
                    modifier = if (f.personId == null) Modifier.border(2.dp, Color.White, CircleShape) else Modifier,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    f.personName ?: if (f.personId != null) "No name" else "Who?",
                    color = Color.White,
                    style = MaterialTheme.typography.labelSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** Bottom sheet for one face: who it is, or who it might be. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FaceSheet(photoKey: String, face: AssetFace, actions: FaceActions, onDismiss: () -> Unit) {
    var suggestions by remember(face.face.faceId, face.personId) { mutableStateOf<List<PersonMatch>?>(null) }
    LaunchedEffect(face.face.faceId, face.personId) {
        suggestions = if (face.personId == null) actions.suggestions(face.face.faceId) else emptyList()
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        // Opens fully: no half-open state.
        sheetState = rememberBottomSheetState(
            initialValue = SheetValue.Hidden,
            enabledValues = setOf(SheetValue.Hidden, SheetValue.Expanded),
        ),
    ) {
        FaceSheetContent(
            face = face,
            suggestions = suggestions,
            onOpenPerson = { id ->
                onDismiss()
                actions.openPerson(id)
            },
            onAssign = { personId ->
                actions.assign(photoKey, face.face.faceId, personId)
                onDismiss()
            },
            onCreate = { name ->
                actions.createPerson(photoKey, face.face.faceId, name)
                onDismiss()
            },
            // Stays open: the sheet turns into "Who is this?" for the same face.
            onNotThisPerson = { actions.notThisPerson(photoKey, face.face.faceId) },
            onNotAFace = {
                actions.notAFace(photoKey, face.face.faceId)
                onDismiss()
            },
        )
    }
}

/** The sheet's content, separate so it can be shown in previews. */
@Composable
fun FaceSheetContent(
    face: AssetFace,
    suggestions: List<PersonMatch>?,
    onOpenPerson: (Long) -> Unit,
    onAssign: (Long) -> Unit,
    onCreate: (String) -> Unit,
    onNotThisPerson: () -> Unit,
    onNotAFace: () -> Unit,
) {
    var newName by rememberSaveable(face.face.faceId) { mutableStateOf("") }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 24.dp, vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            FaceAvatar(face.face, size = 64.dp)
            Spacer(Modifier.width(16.dp))
            Text(
                when {
                    face.personName != null -> face.personName!!
                    face.personId != null -> "No name yet"
                    else -> "Who is this?"
                },
                style = MaterialTheme.typography.titleLarge,
            )
        }
        Spacer(Modifier.height(12.dp))

        val personId = face.personId
        if (personId != null) {
            val who = face.personName ?: "this person"
            SheetAction("See all photos of $who") { onOpenPerson(personId) }
            SheetAction("This isn't $who") { onNotThisPerson() }
        } else {
            Text("Is it…", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(6.dp))
            when {
                suggestions == null -> CircularProgressIndicator(Modifier.padding(8.dp).size(24.dp), strokeWidth = 2.dp)
                suggestions.isEmpty() -> Text(
                    "Nobody similar yet.",
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
                else -> suggestions.forEach { m ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onAssign(m.person.id) }.padding(vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        FaceAvatar(m.person.cover, size = 44.dp)
                        Spacer(Modifier.width(14.dp))
                        Column(Modifier.weight(1f)) {
                            Text(m.person.name ?: "No name", style = MaterialTheme.typography.bodyLarge)
                            Text(
                                "${formatCount(m.person.photoCount)} photos",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        if (m.score >= LIKELY) {
                            Text("Likely", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                        }
                    }
                }
            }
            HorizontalDivider(Modifier.padding(vertical = 12.dp))
            Text("Someone new", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = newName,
                    onValueChange = { newName = it },
                    singleLine = true,
                    placeholder = { Text("Name (optional)") },
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(12.dp))
                Button(onClick = { onCreate(newName) }) { Text("Add") }
            }
        }
        Spacer(Modifier.height(8.dp))
        TextButton(onClick = onNotAFace) {
            Text("Not a face", color = MaterialTheme.colorScheme.error)
        }
        Spacer(Modifier.height(8.dp))
    }
}

/** Match good enough to point out (same-person pairs scored 0.6+ in tests). */
private const val LIKELY = 0.5f

@Composable
private fun SheetAction(text: String, onClick: () -> Unit) {
    Text(
        text,
        style = MaterialTheme.typography.bodyLarge,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 14.dp),
    )
}
