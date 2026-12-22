package dev.localgallery

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import dev.localgallery.media.MediaPermissions
import dev.localgallery.ui.GalleryRoot
import dev.localgallery.ui.theme.LocalGalleryTheme

class MainActivity : ComponentActivity() {

    private val viewModel: GalleryViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            LocalGalleryTheme {
                GalleryRoot(viewModel)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        // The user may have changed photo access in Settings while away.
        viewModel.onAccessChanged(MediaPermissions.current(this))
    }
}
