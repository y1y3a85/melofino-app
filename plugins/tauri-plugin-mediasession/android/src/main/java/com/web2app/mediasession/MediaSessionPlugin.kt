package com.web2app.mediasession

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.net.URL
import kotlin.concurrent.thread

@InvokeArg
class MetadataPayload {
    var title: String = ""
    var artist: String = ""
    var album: String = ""
    var artwork: String = ""
}

@InvokeArg
class ActionPayload {
    var action: String = ""
    var enabled: Boolean = false
}

@InvokeArg
class StatePayload {
    var state: String = ""
}

@TauriPlugin
class MediaSessionPlugin(private val activity: android.app.Activity) : Plugin(activity) {

    private val channelId = "web2app_media"
    private val notificationId = 4711
    private val accentColor = Color.parseColor("#d4af35")
    private val appLabel = "Melofino"

    private var session: MediaSessionCompat? = null
    private var artwork: Bitmap? = null
    private var enabledActions: Set<String> = emptySet()
    private var permissionRetries = 0

    private val sessionCallback = object : MediaSessionCompat.Callback() {
        override fun onPlay() = forward("play")
        override fun onPause() = forward("pause")
        override fun onStop() = forward("stop")
        override fun onSkipToNext() = forward("nexttrack")
        override fun onSkipToPrevious() = forward("previoustrack")
        override fun onSeekTo(pos: Long) = forward("seekto")
    }

    private fun forward(action: String) {
        val webView = findWebView(activity.window.decorView) ?: return
        activity.runOnUiThread {
            webView.evaluateJavascript(
                "window.__web2appMediaAction && window.__web2appMediaAction('" + action + "')",
                null
            )
        }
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

    private fun actionIcon(action: String): Int {
        return when (action) {
            "play" -> android.R.drawable.ic_media_play
            "pause" -> android.R.drawable.ic_media_pause
            "nexttrack" -> android.R.drawable.ic_media_next
            "previoustrack" -> android.R.drawable.ic_media_previous
            else -> android.R.drawable.ic_media_play
        }
    }

    private fun buildAction(action: String, title: String): NotificationCompat.Action {
        val intent = Intent(activity, activity.javaClass)
        val pending = PendingIntent.getActivity(
            activity,
            action.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Action.Builder(actionIcon(action), title, pending).build()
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
    private fun retryRender(title: String, artist: String, album: String) {
        if (permissionRetries >= 10) return
        permissionRetries += 1
        Handler(Looper.getMainLooper()).postDelayed({
            if (canPostNotifications()) renderNotification(title, artist, album)
            else retryRender(title, artist, album)
        }, 800)
    }

    private fun renderNotification(title: String, artist: String, album: String) {
        val active = session ?: return
        ensureChannel()

        if (!canPostNotifications()) {
            requestNotificationPermission()
            retryRender(title, artist, album)
            return
        }
        permissionRetries = 0

        val builder = NotificationCompat.Builder(activity, channelId)
            // A framework drawable on purpose: the app's launcher icon is adaptive on API 26+,
            // and the notification service rejects adaptive icons used as a small icon.
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title.ifEmpty { appLabel })
            .setContentText(artist.ifEmpty { album })
            .setSubText(album.ifEmpty { null })
            .setLargeIcon(artwork)
            .setColorized(true)
            .setColor(accentColor)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setStyle(MediaStyle().setMediaSession(active.sessionToken).setShowActionsInCompactView(0, 1, 2))

        val order = listOf("previoustrack", "play", "pause", "nexttrack")
        val available = order.filter { enabledActions.contains(it) || enabledActions.isEmpty() }
        available.forEach { action ->
            val label = when (action) {
                "previoustrack" -> "Previous"
                "play" -> "Play"
                "pause" -> "Pause"
                "nexttrack" -> "Next"
                else -> action
            }
            builder.addAction(buildAction(action, label))
        }

        val manager = activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        try {
            manager.notify(notificationId, builder.build())
        } catch (error: Exception) {
            // The system refused the alert (permission revoked, or an icon it does not accept);
            // a media notification must never take the app down with it.
        }
    }

    private fun loadArtwork(url: String) {
        if (url.isEmpty()) return
        thread {
            try {
                val stream = URL(url).openStream()
                val bitmap = BitmapFactory.decodeStream(stream)
                stream.close()
                artwork = bitmap
            } catch (error: Exception) {
                artwork = null
            }
        }
    }

    @Command
    fun updateMetadata(invoke: Invoke) {
        val payload = invoke.parseArgs(MetadataPayload::class.java)
        ensureSession()

        if (payload.artwork.isNotEmpty()) {
            loadArtwork(payload.artwork)
        }

        session?.setMetadata(
            MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, payload.title)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, payload.artist)
                .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, payload.album)
                .build()
        )

        renderNotification(payload.title, payload.artist, payload.album)
        invoke.resolve()
    }

    @Command
    fun setActionHandler(invoke: Invoke) {
        val payload = invoke.parseArgs(ActionPayload::class.java)
        enabledActions = if (payload.enabled) {
            enabledActions + payload.action
        } else {
            enabledActions - payload.action
        }
        invoke.resolve()
    }

    @Command
    fun setPlaybackState(invoke: Invoke) {
        val payload = invoke.parseArgs(StatePayload::class.java)
        ensureSession()

        val state = when (payload.state) {
            "playing" -> PlaybackStateCompat.STATE_PLAYING
            "paused" -> PlaybackStateCompat.STATE_PAUSED
            "none" -> PlaybackStateCompat.STATE_NONE
            else -> PlaybackStateCompat.STATE_PAUSED
        }

        session?.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY or
                        PlaybackStateCompat.ACTION_PAUSE or
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                        PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
                        PlaybackStateCompat.ACTION_SEEK_TO
                )
                .setState(state, PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN, 1f)
                .build()
        )
        invoke.resolve()
    }
}
