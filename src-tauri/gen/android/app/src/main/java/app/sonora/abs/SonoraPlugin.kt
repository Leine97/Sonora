package app.sonora.abs

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import java.io.File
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

    @Command fun installUpdate(invoke: Invoke) {
        host.runOnUiThread {
            try {
                if (host.packageManager.canRequestPackageInstalls()) {
                    promptInstall(invoke)
                } else {
                    val permission = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + host.packageName))
                    startActivityForResult(invoke, permission, "installPermissionResult")
                }
            } catch (_: Exception) { invoke.reject("Installer unavailable") }
        }
    }

    @ActivityCallback
    private fun installPermissionResult(invoke: Invoke, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        if (!host.packageManager.canRequestPackageInstalls()) {
            invoke.reject("Install permission required")
            return
        }
        try { promptInstall(invoke) }
        catch (_: Exception) { invoke.reject("Installer unavailable") }
    }

    private fun promptInstall(invoke: Invoke) {
        val file = File(invoke.getArgs().getString("path")).canonicalFile
        val root = File(host.cacheDir, "updates").canonicalFile
        require(file.parentFile?.parentFile == root && file.extension == "apk" && file.isFile)
        val info = host.packageManager.getPackageArchiveInfo(file.path, 0)
        require(info?.packageName == host.packageName)
        val uri = FileProvider.getUriForFile(host, host.packageName + ".fileprovider", file)
        host.startActivity(Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        })
        invoke.resolve()
    }

    @Command fun browse(invoke:Invoke) {
        val url=Uri.parse(invoke.getArgs().getString("url"))
        if(url.scheme !in listOf("https","http"))return invoke.reject("Invalid URL")
        try {
            host.startActivity(Intent(Intent.ACTION_VIEW,url))
            invoke.resolve()
        }catch(e:Exception){invoke.reject("Browser unavailable")}
    }

    @Command fun downloadConditions(invoke:Invoke) {
        val net = host.getSystemService(android.net.ConnectivityManager::class.java)
        val wifi = net.getNetworkCapabilities(net.activeNetwork)?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) == true
        val charging = host.getSystemService(android.os.BatteryManager::class.java).isCharging
        invoke.resolve(JSObject().apply { put("wifi",wifi);put("charging",charging) })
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

    @Command fun readerSpeech(invoke:Invoke) {
        val args = invoke.getArgs()
        host.runOnUiThread {
            try {
                (host as MainActivity).readSection(args.optString("text"), args.optString("language"), args.optDouble("rate",1.0).toFloat())
                invoke.resolve()
            } catch (_: Exception) {
                invoke.reject("Speech unavailable")
            }
        }
    }

    @Command fun screen(invoke:Invoke) {
        val awake=invoke.getArgs().getBoolean("awake")
        val args=invoke.getArgs()
        host.runOnUiThread {
            val window=host.window
            val reader=args.optBoolean("reader")
            (host as MainActivity).readerMode(reader, args.optBoolean("volumePages"), args.optBoolean("lockRotation"), args.optBoolean("status"))
            val attributes = window.attributes
            val light = args.optInt("brightness",0)
            attributes.screenBrightness = if (reader && light > 0) light.coerceIn(1,100)/100f else -1f
            window.attributes = attributes
            if (reader && args.optBoolean("haptic")) window.decorView.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK)
            val flag=android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            if(awake) window.addFlags(flag) else window.clearFlags(flag)
            invoke.resolve()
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
