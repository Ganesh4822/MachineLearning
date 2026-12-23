package dev.localgallery.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.tooling.preview.Preview
import coil3.annotation.ExperimentalCoilApi
import coil3.compose.LocalAsyncImagePreviewHandler
import com.android.tools.screenshot.PreviewTest
import dev.localgallery.ui.DuplicatesScreen
import dev.localgallery.ui.GalleryGridScreen
import dev.localgallery.ui.PeopleScreen
import dev.localgallery.ui.PermissionScreen
import dev.localgallery.ui.PersonScreen
import dev.localgallery.ui.Tab
import dev.localgallery.ui.TabsScaffold
import dev.localgallery.ui.ViewerScreen
import dev.localgallery.ui.theme.LocalGalleryTheme

/*
 * The app's real screens, drawn on the computer with sample data.
 *   ./gradlew updateDebugScreenshotTest    (re)draws the images into
 *                                         app/src/screenshotTestDebug/reference
 *   ./gradlew validateDebugScreenshotTest  checks the screens still match them
 */

private const val W = 412 // a typical phone, in dp
private const val H = 892

@OptIn(ExperimentalCoilApi::class)
@Composable
private fun Frame(dark: Boolean = false, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalAsyncImagePreviewHandler provides SamplePictures.previewHandler) {
        LocalGalleryTheme(dark = dark, dynamicColor = false, content = content)
    }
}

@PreviewTest
@Preview(widthDp = W, heightDp = H, showBackground = true)
@Composable
fun Screen1Photos() = Frame {
    TabsScaffold(Tab.PHOTOS, onSelect = {}) {
        GalleryGridScreen(SampleData.photosState, onOpen = {}, onAllowAll = {})
    }
}

@PreviewTest
@Preview(widthDp = W, heightDp = H, showBackground = true)
@Composable
fun Screen2PhotosDark() = Frame(dark = true) {
    TabsScaffold(Tab.PHOTOS, onSelect = {}) {
        GalleryGridScreen(SampleData.photosState, onOpen = {}, onAllowAll = {})
    }
}

@PreviewTest
@Preview(widthDp = W, heightDp = H, showBackground = true)
@Composable
fun Screen3Viewer() = Frame {
    // A photo from a fixed date, so the header (date and time) never changes.
    val fixed = SampleData.media.indexOfFirst { !it.isVideo && it.id % 5 == 0L && it.id > 1016 }
    ViewerScreen(SampleData.media, startIndex = fixed, onClose = {}, onTrash = {})
}

@PreviewTest
@Preview(widthDp = W, heightDp = H, showBackground = true)
@Composable
fun Screen4PeopleFirstRun() = Frame {
    TabsScaffold(Tab.PEOPLE, onSelect = {}) {
        PeopleScreen(SampleData.peopleFirstRun, onOpenPerson = {}, onScan = {}, onStop = {})
    }
}

@PreviewTest
@Preview(widthDp = W, heightDp = H, showBackground = true)
@Composable
fun Screen5PeopleScanning() = Frame {
    TabsScaffold(Tab.PEOPLE, onSelect = {}) {
        PeopleScreen(SampleData.peopleScanning, onOpenPerson = {}, onScan = {}, onStop = {})
    }
}

@PreviewTest
@Preview(widthDp = W, heightDp = H, showBackground = true)
@Composable
fun Screen6Person() = Frame {
    PersonScreen(
        SampleData.personState,
        onBack = {},
        onOpenPhoto = {},
        onRename = { _, _ -> },
        onMerge = { _, _ -> },
        onRemoveFaces = {},
        onSetHidden = { _, _ -> },
    )
}

@PreviewTest
@Preview(widthDp = W, heightDp = H, showBackground = true)
@Composable
fun Screen7PersonReviewFaces() = Frame {
    PersonScreen(
        SampleData.personState,
        onBack = {},
        onOpenPhoto = {},
        onRename = { _, _ -> },
        onMerge = { _, _ -> },
        onRemoveFaces = {},
        onSetHidden = { _, _ -> },
        startInReview = true,
        initialSelection = SampleData.wrongFaces,
    )
}

@PreviewTest
@Preview(widthDp = W, heightDp = H, showBackground = true)
@Composable
fun Screen8CleanUp() = Frame {
    TabsScaffold(Tab.CLEAN_UP, onSelect = {}) {
        DuplicatesScreen(SampleData.duplicates, coreAvailable = true, onScan = {}, onTrash = {})
    }
}

@PreviewTest
@Preview(widthDp = W, heightDp = H, showBackground = true)
@Composable
fun Screen9Permission() = Frame {
    PermissionScreen(onGrant = {})
}
