package app.sonora.abs

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.lang.ref.WeakReference
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@TauriPlugin
class SonoraPlugin(private val host:Activity): Plugin(host) {
    override fun load(webView: WebView) {
        PlaybackService.view = WeakReference(webView)
    }

    private fun sessionKey(): SecretKey {
        val alias = "sonora.credentials"
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias,null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance("AES","AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    private fun protect(req:Invoke, encrypt:Boolean) {
        try {
            val value=req.getArgs().getString("value")
            val cipher=Cipher.getInstance("AES/GCM/NoPadding")
            val result=if(encrypt){
                cipher.init(Cipher.ENCRYPT_MODE, sessionKey())
                Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray()),Base64.NO_WRAP)
            } else {
                val data=Base64.decode(value,Base64.NO_WRAP)
                cipher.init(Cipher.DECRYPT_MODE,sessionKey(),GCMParameterSpec(128,data,0,12))
                String(cipher.doFinal(data,12,data.size-12),Charsets.UTF_8)
            }
            req.resolve(JSObject().apply { put("value",result) })
        }catch(e:Exception){req.reject("Cannot access saved session. Please sign in again.")}
    }
    @Command fun seal(invoke:Invoke) = protect(invoke,true)
    @Command fun unseal(invoke:Invoke) = protect(invoke,false)

    @Command fun browse(invoke:Invoke) {
        val url=Uri.parse(invoke.getArgs().getString("url"))
        if(url.scheme !in listOf("https","http"))return invoke.reject("Invalid URL")
        try {
            host.startActivity(Intent(Intent.ACTION_VIEW,url))
            invoke.resolve()
        }catch(e:Exception){invoke.reject("Browser unavailable")}
    }

    @Command fun storageVolume(invoke:Invoke) {
        host.runOnUiThread {
            val volumes=host.getExternalFilesDirs(null).filterNotNull().filter {it.canWrite()}
            if(volumes.isEmpty())invoke.reject("Storage unavailable")
            else AlertDialog.Builder(host).setTitle("Sonora Downloads")
                .setItems(volumes.map {it.absolutePath+" · "+it.usableSpace/1048576+" MB"}.toTypedArray()){_,i->
                    invoke.resolve(JSObject().apply{put("path",volumes[i].absolutePath)})
                }.setOnCancelListener {invoke.resolve()}.show()
        }
    }

    @Command fun audio(invoke:Invoke) {
        val request=invoke.getRawArgs()
        host.runOnUiThread {
            try {
                val player=PlaybackService.instance
                if(player!=null)player.handle(request)
                else if(invoke.getArgs().getString("action") in listOf("load", "play")){
                    checkNotNull(host.startService(Intent(host,PlaybackService::class.java).putExtra("request",request)))
                }
                invoke.resolve()
            }catch(e:Exception){invoke.reject("Android playback is unavailable.")}
        }
    }
}
