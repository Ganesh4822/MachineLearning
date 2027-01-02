package dev.localgallery.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import coil3.compose.AsyncImage
import dev.localgallery.core.FaceRef
import dev.localgallery.media.FaceCrop

fun FaceRef.toCrop() = FaceCrop(Uri.parse(assetUri), assetModifiedAtMs, x, y, w, h)

/**
 * A face cut out of its photo; a placeholder when there is none. `size` is
 * the default size; a size or fill in `modifier` wins, and the picture
 * always fills the whole shape.
 */
@Composable
fun FaceAvatar(face: FaceRef?, size: Dp, modifier: Modifier = Modifier, shape: Shape = CircleShape) {
    Box(
        modifier
            .size(size)
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceVariant),
        contentAlignment = Alignment.Center,
    ) {
        if (face == null) {
            Icon(Icons.Filled.Person, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            AsyncImage(
                model = face.toCrop(),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.matchParentSize(),
            )
        }
    }
}
