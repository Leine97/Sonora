package app.sonora.abs

import android.view.KeyEvent
import android.content.pm.ActivityInfo
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.lang.ref.WeakReference

class MainActivity : TauriActivity() {
    override fun onDestroy() {
        stopReading()
        super.onDestroy()
    }

    private var voice: android.speech.tts.TextToSpeech? = null
    private var speechId = 0

    fun stopReading() {
        speechId++
        voice?.stop()
        voice?.shutdown()
        voice = null
    }

    fun readSection(text: String, language: String, rate: Float) {
        stopReading()
        if (text.isBlank()) return
        val id = speechId
        fun finish(ok: Boolean) = runOnUiThread {
            if (id == speechId) {
                stopReading()
                PlaybackService.view.get()?.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('readerSpeechEnd',{detail:$ok}))", null)
            }
        }
        val chunks = text.chunked(2800)
        voice = android.speech.tts.TextToSpeech(applicationContext) { status ->
            runOnUiThread {
                val engine = voice
                if (id != speechId) return@runOnUiThread
                if (engine == null || status != android.speech.tts.TextToSpeech.SUCCESS) {
                    finish(false)
                    return@runOnUiThread
                }
                if (language.isNotBlank()) engine.language = java.util.Locale.forLanguageTag(language)
                engine.setSpeechRate(rate.coerceIn(0.5f, 2f))
                engine.setOnUtteranceProgressListener(object: android.speech.tts.UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) {
                        if (utteranceId == chunks.lastIndex.toString()) finish(true)
                    }
                    override fun onError(utteranceId: String?) { finish(false) }
                })
                for ((n, chunk) in chunks.withIndex()) {
                    if (engine.speak(chunk, android.speech.tts.TextToSpeech.QUEUE_ADD, null, n.toString()) == android.speech.tts.TextToSpeech.ERROR) {
                        finish(false)
                        break
                    }
                }
            }
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (volumePages && (event.keyCode == KeyEvent.KEYCODE_VOLUME_UP || event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                val key = if (event.keyCode == KeyEvent.KEYCODE_VOLUME_UP) "PageUp" else "PageDown"
                PlaybackService.view.get()?.evaluateJavascript(
                    "window.dispatchEvent(new KeyboardEvent('keydown',{key:'$key'}))", null)
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    private var immersive = false
    private var priorOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED

    private var volumePages = false
    private var reading = false
    private var statusVisible = false
    fun readerMode(active: Boolean, volume: Boolean, lock: Boolean, status: Boolean) {
        if (active && !reading) priorOrientation = requestedOrientation
        volumePages = active && volume
        if (!reading && !active) return
        reading = active
        immersive = active
        statusVisible = active && status
        requestedOrientation = if (active && lock) ActivityInfo.SCREEN_ORIENTATION_LOCKED else priorOrientation
        applyBars()
    }

    private fun applyBars() {
        val bars = WindowInsetsCompat.Type.systemBars()
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (immersive && statusVisible) {
            controller.hide(WindowInsetsCompat.Type.navigationBars())
            controller.show(WindowInsetsCompat.Type.statusBars())
        } else if (immersive) controller.hide(bars) else controller.show(bars)
        ViewCompat.requestApplyInsets(findViewById(android.R.id.content))
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && immersive) applyBars()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        onBackPressedDispatcher.addCallback(this,object: OnBackPressedCallback(true){
            override fun handleOnBackPressed(){
                val web=PlaybackService.view.get()
                if(web==null) moveTaskToBack(true)
                else web.evaluateJavascript("window.sonoraBack?.() === true"){
                    if(it!="true") moveTaskToBack(true)
                }
            }
        })
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        PlaybackService.view=WeakReference(webView)
        webView.setBackgroundColor(0xff101113.toInt())
        webView.settings.allowFileAccess=false
        webView.settings.allowContentAccess=false
        webView.settings.userAgentString += " SonoraAndroid"
        val root=findViewById<android.view.View>(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(root){v,win->
            val insets=win.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(insets.left,insets.top,insets.right,insets.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(root)
    }
}
