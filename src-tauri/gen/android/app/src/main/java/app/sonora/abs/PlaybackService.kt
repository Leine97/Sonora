package app.sonora.abs

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.media3.common.*
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import java.lang.ref.WeakReference
import org.json.JSONObject

@androidx.media3.common.util.UnstableApi
class PlaybackService: MediaSessionService() {
    companion object {
        var view = WeakReference<WebView>(null)
        var instance: PlaybackService? = null
    }
    private lateinit var player:ExoPlayer
    private lateinit var session:MediaSession
    private var generation=0
    private val handler=Handler(Looper.getMainLooper())
    private var deadline=0L
    private var boundary=0L
    private val tick=object:Runnable{
        override fun run(){
            if(player.isPlaying){
                if((deadline>0 && System.currentTimeMillis()>=deadline)||(boundary>0 && player.currentPosition>=boundary)){
                    deadline=0
                    boundary=0
                    player.pause()
                    notifyWeb("sleep")
                }
                notifyWeb("time")
            }
            handler.postDelayed(this,500)
        }
    }

    private fun notifyWeb(event:String, network:Boolean=false){
        val detail=JSONObject().put("event",event).put("generation",generation).put("network",network)
            .put("time",player.currentPosition.coerceAtLeast(0)/1000.0)
        view.get()?.evaluateJavascript("window.dispatchEvent(new CustomEvent('sonora-audio',{detail:"+detail+"}))",null)
    }

    override fun onCreate(){
        super.onCreate()
        instance=this
        player=ExoPlayer.Builder(this)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(),true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_LOCAL)
            .setSeekBackIncrementMs(15000)
            .setSeekForwardIncrementMs(30000)
            .build()
        player.addListener(object:Player.Listener{
            override fun onIsPlayingChanged(isPlaying:Boolean){
                if(isPlaying)notifyWeb("playing")
                else if(player.playbackState!=Player.STATE_ENDED)notifyWeb("pause")
            }
            override fun onPlaybackStateChanged(state:Int){
                if(state==Player.STATE_ENDED)notifyWeb("ended")
            }
            override fun onPlayerError(error:PlaybackException){
                notifyWeb("error", error.errorCode in 2000..2999)
            }
            override fun onPositionDiscontinuity(old:Player.PositionInfo,new:Player.PositionInfo,reason:Int){
                if(reason==Player.DISCONTINUITY_REASON_SEEK)notifyWeb("time")
            }
        })
        val launch=PendingIntent.getActivity(this,0,Intent(this,MainActivity::class.java),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        session=MediaSession.Builder(this,player).setSessionActivity(launch).build()
        // The Rust bridge starts playback directly, before any MediaController
        // binds. Register now so Media3 publishes the foreground notification.
        addSession(session)
        handler.post(tick)
    }
    override fun onGetSession(controllerInfo:MediaSession.ControllerInfo)=session
    override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int{
        val value=intent?.getStringExtra("request")
        if(value!=null){ handle(value); return START_NOT_STICKY }
        return super.onStartCommand(intent,flags,startId)
    }
    fun handle(data:String){
        val cmd=JSONObject(data)
        val action=cmd.getString("action")
        val key=cmd.getInt("generation")
        if(action!="load" && action!="play" && key!=generation)return
        when(action){
            "load", "play"->{
                if(action=="play" && key==generation && player.currentMediaItem!=null &&
                    player.playbackState in listOf(Player.STATE_READY,Player.STATE_BUFFERING)){
                    if(player.isPlaying)notifyWeb("playing") else player.play()
                    return
                }
                val url=cmd.getString("url")
                require(url.startsWith("http://127.0.0.1:")||url.matches(Regex("asset:///[0-8][.]mp3")))
                player.stop()
                generation=key
                deadline=cmd.optLong("deadline")
                boundary=cmd.optLong("boundary")
                val meta=MediaMetadata.Builder().setTitle(cmd.getString("title")).setArtist(cmd.getString("author"))
                val art=cmd.optString("cover")
                if(art.startsWith("http://127.0.0.1:"))meta.setArtworkUri(Uri.parse(art))
                val file = cmd.optString("localFile")
                val source = if (file.isEmpty()) Uri.parse(url) else Uri.fromFile(java.io.File(file))
                val item=MediaItem.Builder().setUri(source).setMediaMetadata(meta.build()).build()
                player.setMediaItem(item,(cmd.getDouble("time")*1000).toLong())
                player.setPlaybackSpeed(cmd.getDouble("speed").toFloat())
                player.volume=cmd.getDouble("volume").toFloat()
                player.playWhenReady=cmd.getBoolean("play")
                player.prepare()
            }
            "pause"->player.pause()
            "seek"->player.seekTo((cmd.getDouble("time")*1000).toLong())
            "settings"->{
                player.volume=cmd.getDouble("volume").toFloat()
                player.setPlaybackSpeed(cmd.getDouble("speed").toFloat())
            }
            "timer"->{deadline=cmd.optLong("deadline");boundary=cmd.optLong("boundary")}
            "stop"->{player.stop();player.clearMediaItems();boundary=0;deadline=0}
        }
    }
    override fun onTaskRemoved(rootIntent:Intent?){
        player.pause()
        stopSelf()
    }
    override fun onDestroy(){
        handler.removeCallbacksAndMessages(null)
        instance=null
        session.release()
        player.release()
        super.onDestroy()
    }
}
