package com.web2app.mediasession

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

@InvokeArg
class MetadataPayload {
    var title: String = ""
    var artist: String = ""
    var album: String = ""
    var artwork: String = ""
    var duration: Double = 0.0
}

@InvokeArg
class ActionPayload {
    var action: String = ""
    var enabled: Boolean = false
}

@InvokeArg
class StatePayload {
    var state: String = ""
    var position: Double = 0.0
    var duration: Double = 0.0
}

// The notification's buttons arrive here, so they work even when the system renders the app's
// own notification instead of its media controls.
class MediaActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.getStringExtra(EXTRA_ACTION) ?: return
        MediaSessionPlugin.dispatch(action, intent.getLongExtra(EXTRA_SEEK, -1L))
    }

    companion object {
        const val EXTRA_ACTION = "com.web2app.mediasession.ACTION"
        const val EXTRA_SEEK = "com.web2app.mediasession.SEEK"
    }
}

@TauriPlugin
class MediaSessionPlugin(private val activity: android.app.Activity) : Plugin(activity) {

    private val channelId = "web2app_media"
    private val notificationId = 4711
    private val accentColor = Color.parseColor("#d4af35")
    private val appLabel = "Melofino"

    private var session: MediaSessionCompat? = null
    private var artwork: Bitmap? = null
    private var artworkUrl: String = ""
    private var permissionRetries = 0

    private var title: String = ""
    private var artist: String = ""
    private var album: String = ""
    private var durationMs: Long = 0
    private var positionMs: Long = 0
    private var playing: Boolean = false

    init {
        instance = this
        // Android 13+ silently drops every notification until this permission is granted, and a
        // dialog that appears in the middle of playback is easy to miss — so ask on app start.
        Handler(Looper.getMainLooper()).postDelayed({ requestNotificationPermission() }, 1500)
        // One notification at launch proves the phone shows this app's notifications at all; it is
        // replaced by the real playback one, and removed again if no track starts.
        Handler(Looper.getMainLooper()).postDelayed({ showReadyNotification() }, 2500)
    }

    // Launch-time check: if this never appears, the block is the phone or the install, not the site.
    private fun showReadyNotification() {
        if (playing) return
        ensureSession()
        renderNotification()
        Handler(Looper.getMainLooper()).postDelayed({
            if (!playing) {
                val manager =
                    activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                manager.cancel(notificationId)
            }
        }, 12000)
    }

    private val sessionCallback = object : MediaSessionCompat.Callback() {
        override fun onPlay() = handleAction("play", -1L)
        override fun onPause() = handleAction("pause", -1L)
        override fun onStop() = handleAction("stop", -1L)
        override fun onSkipToNext() = handleAction("nexttrack", -1L)
        override fun onSkipToPrevious() = handleAction("previoustrack", -1L)
        override fun onSeekTo(position: Long) = handleAction("seekto", position)
    }

    // The buttons and the system's media controls both end up here: run the page's own handler,
    // which the injected bridge installed.
    private fun handleAction(action: String, seekTo: Long) {
        val webView = findWebView(activity.window.decorView) ?: return
        val call = if (action == "seekto") {
            "window.__web2appMediaAction && window.__web2appMediaAction('seekto', " +
                (seekTo / 1000.0) + ")"
        } else {
            "window.__web2appMediaAction && window.__web2appMediaAction('" + action + "')"
        }
        activity.runOnUiThread { webView.evaluateJavascript(call, null) }
    }

    private fun findWebView(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) {
                findWebView(view.getChildAt(index))?.let { return it }
            }
        }
        return null
    }

    private fun ensureSession() {
        if (session != null) return
        session = MediaSessionCompat(activity, "web2app").apply {
            setCallback(sessionCallback)
            isActive = true
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(channelId) != null) return
        val channel = NotificationChannel(
            channelId,
            appLabel,
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Playback controls"
            setShowBadge(false)
            enableLights(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildAction(action: String, label: String, icon: Int): NotificationCompat.Action {
        val intent = Intent(activity, MediaActionReceiver::class.java).apply {
            putExtra(MediaActionReceiver.EXTRA_ACTION, action)
        }
        val pending = PendingIntent.getBroadcast(
            activity,
            action.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Action.Builder(icon, label, pending).build()
    }

    private fun contentIntent(): PendingIntent {
        val intent = Intent(activity, activity.javaClass).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            activity,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun canPostNotifications(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        activity.runOnUiThread {
            activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4821)
        }
    }

    // Android 13+ asks for notification permission the first time a track starts. The user may
    // allow it a moment later, so look again for a few seconds and then show the alert.
    private fun retryRender() {
        if (permissionRetries >= 30) return
        permissionRetries += 1
        Handler(Looper.getMainLooper()).postDelayed({
            if (canPostNotifications()) renderNotification() else retryRender()
        }, 800)
    }

    private fun renderNotification() {
        val active = session ?: return
        ensureChannel()

        if (!canPostNotifications()) {
            requestNotificationPermission()
            retryRender()
            return
        }
        permissionRetries = 0

        val toggle = if (playing) {
            buildAction("pause", "Pause", android.R.drawable.ic_media_pause)
        } else {
            buildAction("play", "Play", android.R.drawable.ic_media_play)
        }

        val builder = NotificationCompat.Builder(activity, channelId)
            // A framework drawable on purpose: the app's launcher icon is adaptive on API 26+,
            // and the notification service rejects adaptive icons used as a small icon.
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title.ifEmpty { appLabel })
            .setContentText(artist.ifEmpty { album })
            .setSubText(album.ifEmpty { null })
            .setLargeIcon(artwork)
            .setContentIntent(contentIntent())
            .setColorized(true)
            .setColor(accentColor)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setOngoing(playing)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setShowWhen(false)
            .addAction(buildAction("previoustrack", "Previous", android.R.drawable.ic_media_previous))
            .addAction(toggle)
            .addAction(buildAction("nexttrack", "Next", android.R.drawable.ic_media_next))
            .addAction(buildAction("stop", "Stop", android.R.drawable.ic_menu_close_clear_cancel))
            .setStyle(
                MediaStyle()
                    .setMediaSession(active.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )

        // The elapsed bar only makes sense once the player reports a duration.
        if (durationMs > 0) {
            val max = durationMs.toInt()
            builder.setProgress(max, positionMs.toInt().coerceIn(0, max), false)
        }

        val manager = activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        try {
            manager.notify(notificationId, builder.build())
        } catch (error: Exception) {
            // The system refused the alert (permission revoked, or an icon it does not accept);
            // a media notification must never take the app down with it.
        }
    }

    private fun applyMetadata() {
        val active = session ?: return
        val builder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album)
        if (durationMs > 0) {
            builder.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, durationMs)
        }
        artwork?.let { cover ->
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, cover)
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, cover)
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, cover)
        }
        active.setMetadata(builder.build())
    }

    private fun decodeDataUrl(url: String): Bitmap? {
        val comma = url.indexOf(",")
        if (comma < 0 || !url.substring(0, comma).contains("base64")) return null
        val bytes = Base64.decode(url.substring(comma + 1), Base64.DEFAULT)
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }

    private fun siteReferer(): String {
        val webView = findWebView(activity.window.decorView)
        return try {
            webView?.url ?: ""
        } catch (error: Exception) {
            ""
        }
    }

    // Covers are usually served from a CDN that refuses requests without a browser User-Agent, the
    // page's Referer or the page's cookies — so the download carries all three.
    private fun download(url: String): Bitmap? {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.connectTimeout = 8000
        connection.readTimeout = 8000
        connection.setRequestProperty(
            "User-Agent",
            "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) " +
                "Chrome/120.0.0.0 Mobile Safari/537.36"
        )
        val referer = siteReferer()
        if (referer.isNotEmpty()) {
            connection.setRequestProperty("Referer", referer)
        }
        try {
            val cookie = CookieManager.getInstance().getCookie(url)
            if (!cookie.isNullOrEmpty()) {
                connection.setRequestProperty("Cookie", cookie)
            }
        } catch (error: Exception) {
            /* cookies are optional */
        }
        connection.connect()
        val stream = connection.inputStream
        val decoded = BitmapFactory.decodeStream(stream)
        stream.close()
        connection.disconnect()
        return decoded
    }

    // A square crop keeps the cover from being stretched in the notification, and a downscale keeps a
    // full-size photo from being refused by the notification service.
    private fun square(bitmap: Bitmap): Bitmap {
        val side = minOf(bitmap.width, bitmap.height)
        val cropped = Bitmap.createBitmap(
            bitmap,
            (bitmap.width - side) / 2,
            (bitmap.height - side) / 2,
            side,
            side
        )
        return if (side <= 512) cropped else Bitmap.createScaledBitmap(cropped, 512, 512, true)
    }

    // The cover has to be fetched off the main thread, and the notification is re-rendered once
    // it arrives — otherwise the shade shows the track without its artwork.
    private fun loadArtwork(url: String) {
        thread {
            val bitmap = try {
                if (url.startsWith("data:")) {
                    decodeDataUrl(url)
                } else {
                    download(url)
                }
            } catch (error: Exception) {
                null
            }
            if (artworkUrl != url) return@thread
            artwork = bitmap?.let { square(it) }
            if (artwork != null) {
                applyMetadata()
                activity.runOnUiThread { renderNotification() }
            }
        }
    }

    @Command
    fun updateMetadata(invoke: Invoke) {
        val payload = invoke.parseArgs(MetadataPayload::class.java)
        ensureSession()

        title = payload.title
        artist = payload.artist
        album = payload.album
        durationMs = (payload.duration * 1000).toLong()

        val url = payload.artwork
        if (url != artworkUrl) {
            artwork = null
            artworkUrl = url
            if (url.isNotEmpty()) loadArtwork(url)
        }

        applyMetadata()
        renderNotification()
        invoke.resolve()
    }

    @Command
    fun setActionHandler(invoke: Invoke) {
        // Kept for compatibility: the notification always shows the full transport row.
        invoke.resolve()
    }

    @Command
    fun setPlaybackState(invoke: Invoke) {
        val payload = invoke.parseArgs(StatePayload::class.java)
        ensureSession()

        playing = payload.state == "playing"
        positionMs = (payload.position * 1000).toLong()
        if (payload.duration > 0) durationMs = (payload.duration * 1000).toLong()

        val state = when (payload.state) {
            "playing" -> PlaybackStateCompat.STATE_PLAYING
            "stopped" -> PlaybackStateCompat.STATE_STOPPED
            else -> PlaybackStateCompat.STATE_PAUSED
        }

        session?.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY or
                        PlaybackStateCompat.ACTION_PAUSE or
                        PlaybackStateCompat.ACTION_PLAY_PAUSE or
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                        PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
                        PlaybackStateCompat.ACTION_SEEK_TO or
                        PlaybackStateCompat.ACTION_STOP
                )
                .setState(state, positionMs, if (playing) 1f else 0f)
                .build()
        )

        applyMetadata()
        renderNotification()
        invoke.resolve()
    }

    companion object {
        @Volatile
        private var instance: MediaSessionPlugin? = null

        fun dispatch(action: String, seekTo: Long) {
            instance?.handleAction(action, seekTo)
        }
    }
}
