package cn.juniexd.nexttodo

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.ImageProxy
import androidx.camera.view.CameraController
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import cn.juniexd.nexttodo.ui.NextTodoTheme
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.concurrent.Executors

/** Scans a QR code whose text starts with the [PREFIX] extra, others passed over, and gives the text as
 * the [TEXT] extra; gone back from, nothing (docs/android.md#扫码连接). Dark whatever the theme, as a
 * camera's screen is. */
class ScanActivity : ComponentActivity() {
    private var camera by mutableStateOf(Camera.Asking)
    private val ask = registerForActivityResult(ActivityResultContracts.RequestPermission()) { camera = if (it) Camera.On else Camera.Denied }
    private val decoding = Executors.newSingleThreadExecutor()

    /** Made once the camera may be used, and bound to this screen: on while it shows. */
    private val controller by lazy {
        val prefix = intent.getStringExtra(PREFIX)!!
        LifecycleCameraController(this).apply {
            setEnabledUseCases(CameraController.IMAGE_ANALYSIS)
            // A code found twice before the screen goes gives the same text again: no harm.
            setImageAnalysisAnalyzer(decoding) { image ->
                decode(image)?.takeIf { it.startsWith(prefix) }?.let { text ->
                    runOnUiThread {
                        setResult(RESULT_OK, Intent().putExtra(TEXT, text))
                        finish()
                    }
                }
            }
            bindToLifecycle(this@ScanActivity)
        }
    }

    override fun attachBaseContext(base: Context) = super.attachBaseContext(Language.speaking(base))

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(android.graphics.Color.TRANSPARENT), SystemBarStyle.dark(android.graphics.Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        when {
            // The camera it uses, CameraX's default; some tablets have one at the front only.
            !packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA) -> camera = Camera.Missing
            granted() -> {}
            // Asked once: made again, as the screen turns, it was answered already, or the answer comes here.
            savedInstanceState == null -> ask.launch(Manifest.permission.CAMERA)
            else -> camera = Camera.Denied
        }
        setContent {
            NextTodoTheme(dark = true) {
                Scan(camera, { controller }, close = ::finish, settings = {
                    startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
                })
            }
        }
    }

    /** Also back from the system's settings, where it may have been allowed. */
    override fun onResume() {
        super.onResume()
        if (camera != Camera.Missing && granted()) camera = Camera.On
    }

    override fun onDestroy() {
        decoding.shutdown()
        super.onDestroy()
    }

    private fun granted() = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    companion object {
        const val PREFIX = "prefix"
        const val TEXT = "text"
    }
}

/** What the screen shows: asking whether it may use the camera, told no, there being none, or what it
 * sees. */
private enum class Camera { Asking, Denied, Missing, On }

/** The QR code in `image`, read from its brightness, the first plane; none in most. */
private fun decode(image: ImageProxy): String? = image.use {
    val plane = it.planes[0]
    val bytes = ByteArray(plane.buffer.remaining()).also(plane.buffer::get)
    val source = PlanarYUVLuminanceSource(bytes, plane.rowStride, it.height, 0, 0, it.width, it.height, false)
    try {
        QRCodeReader().decode(BinaryBitmap(HybridBinarizer(source))).text
    } catch (_: ReaderException) {
        null
    }
}

@Composable
private fun Scan(camera: Camera, controller: () -> LifecycleCameraController, close: () -> Unit, settings: () -> Unit) {
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        when (camera) {
            Camera.On -> Viewfinder(controller())
            Camera.Denied -> Unavailable(settings, Modifier.align(Alignment.Center))
            Camera.Missing -> Unavailable(null, Modifier.align(Alignment.Center))
            Camera.Asking -> {}
        }
        Row(
            Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)).padding(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(close) { Icon(painterResource(R.drawable.ic_close), stringResource(R.string.close), tint = Color.White) }
            Text(stringResource(R.string.scan_title), color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Medium)
        }
    }
}

/** What the camera sees, dimmed but for a square in the middle to hold the code in. */
@Composable
private fun Viewfinder(controller: LifecycleCameraController) {
    AndroidView({ PreviewView(it).apply { this.controller = controller } }, Modifier.fillMaxSize())
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val side = (min(maxWidth, maxHeight) * 0.62f).coerceAtMost(260.dp)
        Canvas(Modifier.fillMaxSize().graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)) {
            val s = side.toPx()
            val at = Offset((size.width - s) / 2, (size.height - s) / 2)
            val corner = CornerRadius(20.dp.toPx())
            drawRect(Color.Black.copy(alpha = 0.55f))
            drawRoundRect(Color.Transparent, at, Size(s, s), corner, blendMode = BlendMode.Clear)
            drawRoundRect(Color.White, at, Size(s, s), corner, style = Stroke(2.dp.toPx()))
        }
        Text(
            stringResource(R.string.scan_hint),
            Modifier.align(Alignment.TopCenter).padding(top = (maxHeight + side) / 2 + 24.dp, start = 32.dp, end = 32.dp),
            color = Color.White,
            fontSize = 15.sp,
            textAlign = TextAlign.Center,
        )
    }
}

/** In place of the viewfinder; with `settings`, the user said no, which the system's settings change. */
@Composable
private fun Unavailable(settings: (() -> Unit)?, modifier: Modifier) {
    Column(modifier.padding(32.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        Text(stringResource(R.string.camera_unavailable), color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Medium)
        if (settings == null) return@Column
        Text(stringResource(R.string.camera_allow), color = Color.White.copy(alpha = 0.7f), fontSize = 14.sp, textAlign = TextAlign.Center)
        Button(settings, Modifier.padding(top = 12.dp)) { Text(stringResource(R.string.open_settings)) }
    }
}
