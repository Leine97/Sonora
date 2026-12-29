package app.sonora.abs

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.lang.ref.WeakReference

class MainActivity : TauriActivity() {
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
