package app.sonora.abs

import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.Equalizer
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
    private var backMs = 15_000L
    private var forwardMs = 30_000L

    private fun readSkips(cmd: JSONObject) {
        backMs = cmd.optLong("back", 15L).coerceIn(1, 600) * 1000
        forwardMs = cmd.optLong("forward", 30L).coerceIn(1, 600) * 1000
    }

    private fun jump(delta: Long) {
        if (player.currentMediaItem == null) return
        val target = player.currentPosition + delta
        val length = player.duration
        // ExoPlayer sees just one file. Sonora owns the book-wide timeline.
        if (target < 0 || (length != C.TIME_UNSET && target >= length)) {
            if (view.get() != null) {
                notifyWeb("skip", deltaMs = delta)
                return
            }
        }
        player.seekTo(target.coerceIn(0L, if (length == C.TIME_UNSET) Long.MAX_VALUE else length))
    }

    private fun transport(): Player = object : ForwardingPlayer(player) {
        override fun getSeekBackIncrement() = backMs
        override fun getSeekForwardIncrement() = forwardMs
        override fun seekBack() = jump(-backMs)
        override fun seekForward() = jump(forwardMs)
        // Android and some Bluetooth controllers send previous/next instead
        // of rewind/fast-forward even for a single long recording.
        override fun seekToPrevious() = seekBack()
        override fun seekToNext() = seekForward()
        override fun seekToPreviousMediaItem() = seekBack()
        override fun seekToNextMediaItem() = seekForward()
        override fun getAvailableCommands(): Player.Commands {
            val commands = super.getAvailableCommands()
            if (!commands.contains(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) return commands
            return commands.buildUpon()
                .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                .add(Player.COMMAND_SEEK_TO_NEXT)
                .build()
        }
        override fun isCommandAvailable(command: Int) = availableCommands.contains(command)
    }

    private var baseVolume=1f
    private var fade=0L
    private var extension=30L
    private var shake=false
    private var sensing=false
    private var lastShake=0L
    private var boost=0
    private var clarity=false
    private var gain:LoudnessEnhancer?=null
    private var eq:Equalizer?=null
    private val sensors by lazy { getSystemService(SensorManager::class.java) }
    private val motion=object:SensorEventListener{
        override fun onAccuracyChanged(sensor:Sensor?,accuracy:Int){}
        override fun onSensorChanged(e:SensorEvent){
            val now=System.currentTimeMillis()
            if(player.isPlaying && (deadline>0 || boundary>0) && now-lastShake>3000 && e.values.take(3).sumOf{(it*it).toDouble()}>550){
                lastShake=now
                deadline=now+extension*60000L
                boundary=0
                notifyWeb("extend")
            }
        }
    }
    private fun listenForShake(){
        val needed=shake && player.isPlaying && (deadline>0 || boundary>0)
        if(needed==sensing)return
        sensing=needed
        if(needed)sensors.registerListener(motion,sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER),SensorManager.SENSOR_DELAY_NORMAL)
        else sensors.unregisterListener(motion)
    }
    private fun effects(id:Int){
        gain?.release();eq?.release();gain=null;eq=null
        if(id<=0)return
        if(boost>0)runCatching {
            gain=LoudnessEnhancer(id)
            gain?.setTargetGain(boost*100)
            gain?.enabled=true
        }
        if(clarity)runCatching {
            val filter=Equalizer(0,id)
            eq=filter
            for(band in 0 until filter.numberOfBands.toInt()){
                val f=filter.getCenterFreq(band.toShort())
                if(f in 900000..4500000) filter.setBandLevel(band.toShort(),minOf(400,filter.bandLevelRange[1].toInt()).toShort())
            }
            filter.enabled=true
        }
    }
    private fun preferences(cmd:JSONObject){
        fade=cmd.optLong("fade")*1000
        shake=cmd.optBoolean("shake")
        extension=cmd.optLong("minutes",30).coerceIn(1,240)
        val level=cmd.optInt("boost").coerceIn(0,9)
        val voice=cmd.optBoolean("clarity")
        if(level!=boost||voice!=clarity){
            boost=level;clarity=voice;effects(player.audioSessionId)
        }
    }
    private val tick=object:Runnable{
        override fun run(){
            listenForShake()
            if(player.isPlaying){
                val remaining=when{
                    deadline>0 -> deadline-System.currentTimeMillis()
                    boundary>0 -> ((boundary-player.currentPosition)/player.playbackParameters.speed).toLong()
                    else -> Long.MAX_VALUE
                }
                val level=if(fade>0)baseVolume*(remaining.toFloat()/fade).coerceIn(0f,1f) else baseVolume
                if(player.volume!=level)player.volume=level
                if((deadline>0 && System.currentTimeMillis()>=deadline)||(boundary>0 && player.currentPosition>=boundary)){
                    deadline=0
                    boundary=0
                    player.pause()
                    player.volume=baseVolume
                    notifyWeb("sleep")
                }
                notifyWeb("time")
            }
            handler.postDelayed(this,500)
        }
    }

    private fun notifyWeb(event:String, network:Boolean=false, deltaMs:Long=0L){
        val detail=JSONObject().put("event",event).put("generation",generation).put("network",network)
            .put("delta",deltaMs/1000.0)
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
            .build()
        player.addListener(object:Player.Listener{
            override fun onAudioSessionIdChanged(audioSessionId:Int){effects(audioSessionId)}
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
                if(reason==Player.DISCONTINUITY_REASON_SEEK)notifyWeb("seek")
            }
        })
        val launch=PendingIntent.getActivity(this,0,Intent(this,MainActivity::class.java),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        session=MediaSession.Builder(this,transport()).setSessionActivity(launch).build()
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
        if (action == "load" || action == "play" || action == "settings") { readSkips(cmd);preferences(cmd);baseVolume=cmd.optDouble("volume",1.0).toFloat() }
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
        sensors.unregisterListener(motion)
        effects(0)
        session.release()
        player.release()
        super.onDestroy()
    }
}
