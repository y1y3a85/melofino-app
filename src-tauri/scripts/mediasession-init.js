/*
 * Installed by the native shell on every page load.
 * Mirrors the page's player onto the Android media notification: navigator.mediaSession when the
 * site uses it, and any <audio> / <video> element otherwise. The notification's buttons come back
 * to the page through window.__web2appMediaAction.
 */
(function () {
  var internals = window.__TAURI_INTERNALS__;
  if (!internals || !internals.invoke) return;
  if (window.__web2appBridgeInstalled) return;
  window.__web2appBridgeInstalled = true;

  var mediaSession = navigator.mediaSession || null;
  var siteHandlers = {};
  var siteMetadata = null;
  var media = null;
  var lastMeta = "";
  var lastState = "";
  var ticker = null;

  function invoke(command, payload) {
    try {
      internals.invoke("plugin:mediasession|" + command, payload || {}).catch(function () {});
    } catch (error) {
      /* native side unavailable (desktop build) */
    }
  }

  function largestArtwork(list) {
    if (!list || !list.length) return "";
    var best = list[0];
    for (var i = 1; i < list.length; i++) {
      var a = parseInt(list[i].sizes || "0", 10) || 0;
      var b = parseInt(best.sizes || "0", 10) || 0;
      if (a > b) best = list[i];
    }
    return best.src || "";
  }

  function absolute(url) {
    if (!url) return "";
    if (url.indexOf("data:") === 0) return url;
    try {
      return new URL(url, location.href).href;
    } catch (error) {
      return "";
    }
  }

  function pageArtwork() {
    var meta = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
    if (meta && meta.content) return meta.content;
    var icon = document.querySelector('link[rel="apple-touch-icon"], link[rel="icon"]');
    if (icon && icon.href) return icon.href;
    return "";
  }

  function currentMeta() {
    var title = siteMetadata && siteMetadata.title ? siteMetadata.title : "";
    var artist = siteMetadata && siteMetadata.artist ? siteMetadata.artist : "";
    var album = siteMetadata && siteMetadata.album ? siteMetadata.album : "";
    var artwork = siteMetadata ? largestArtwork(siteMetadata.artwork) : "";

    if (!title && media && media.getAttribute) title = media.getAttribute("title") || "";
    if (!title) title = document.title || location.hostname;
    if (!artist) {
      var site = document.querySelector('meta[property="og:site_name"]');
      artist = site && site.content ? site.content : location.hostname;
    }
    if (!artwork) artwork = pageArtwork();

    return {
      title: title,
      artist: artist,
      album: album,
      artwork: absolute(artwork),
      duration: media && isFinite(media.duration) ? media.duration : 0
    };
  }

  // The native side cannot fetch a blob: URL, so the bytes are handed over as a data URL.
  function withArtwork(meta, done) {
    var url = meta.artwork;
    if (!url || url.indexOf("blob:") !== 0) return done(url);
    fetch(url)
      .then(function (response) { return response.blob(); })
      .then(function (blob) {
        var reader = new FileReader();
        reader.onload = function () { done(String(reader.result || "")); };
        reader.onerror = function () { done(""); };
        reader.readAsDataURL(blob);
      })
      .catch(function () { done(""); });
  }

  function pushMetadata(force) {
    var meta = currentMeta();
    var signature = [meta.title, meta.artist, meta.album, meta.artwork].join("|");
    if (!force && signature === lastMeta) return;
    lastMeta = signature;
    withArtwork(meta, function (artwork) {
      invoke("update_metadata", {
        payload: {
          title: meta.title,
          artist: meta.artist,
          album: meta.album,
          artwork: artwork,
          duration: meta.duration
        }
      });
    });
  }

  function pushState() {
    if (!media && !siteMetadata) return;
    var state = "paused";
    var position = 0;
    var duration = 0;
    if (media) {
      state = media.paused || media.ended ? "paused" : "playing";
      position = media.currentTime || 0;
      duration = isFinite(media.duration) ? media.duration : 0;
    }
    var signature = [state, Math.round(position), Math.round(duration)].join("|");
    if (signature === lastState) return;
    lastState = signature;
    invoke("set_playback_state", {
      state: state,
      position: position,
      duration: duration
    });
  }

  function startTicker() {
    if (ticker) return;
    ticker = setInterval(function () {
      if (!media || media.paused) return;
      pushState();
    }, 1000);
  }

  function stopTicker() {
    if (!ticker) return;
    clearInterval(ticker);
    ticker = null;
  }

  function playMedia() {
    if (!media) return;
    var promise = media.play();
    if (promise && promise.catch) promise.catch(function () {});
  }

  // Most players register no next / previous handler, so fall back to the page's own controls.
  function clickControl(kind) {
    var words = kind === "next" ? ["next", "بعدی"] : ["prev", "previous", "قبلی"];
    var nodes = document.querySelectorAll("button, a, [role='button']");
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var haystack = [
        node.getAttribute("aria-label") || "",
        node.getAttribute("title") || "",
        node.getAttribute("data-testid") || "",
        node.id || "",
        node.className && node.className.toString ? node.className.toString() : ""
      ].join(" ").toLowerCase();
      for (var w = 0; w < words.length; w++) {
        if (haystack.indexOf(words[w]) !== -1) {
          node.click();
          return;
        }
      }
    }
  }

  // Called by the native notification buttons and the system's media controls.
  window.__web2appMediaAction = function (action, value) {
    var handler = siteHandlers[action];
    if (typeof handler === "function") {
      try {
        handler(
          action === "seekto"
            ? { action: action, seekTime: Number(value) || 0 }
            : { action: action }
        );
        return;
      } catch (error) {
        /* the site's own handler threw — fall through to the media element */
      }
    }
    if (action === "play") return playMedia();
    if (!media) return;
    if (action === "pause") {
      media.pause();
    } else if (action === "stop") {
      media.pause();
      try { media.currentTime = 0; } catch (error) {}
    } else if (action === "seekto") {
      try { media.currentTime = Number(value) || 0; } catch (error) {}
    } else if (action === "nexttrack") {
      clickControl("next");
    } else if (action === "previoustrack") {
      clickControl("prev");
    }
  };

  // ---- the site's own MediaSession, when it has one ----
  if (mediaSession) {
    var proto = Object.getPrototypeOf(mediaSession);
    var descriptor = proto && Object.getOwnPropertyDescriptor(proto, "metadata");
    if (descriptor && descriptor.set && descriptor.get) {
      Object.defineProperty(proto, "metadata", {
        configurable: true,
        enumerable: true,
        get: function () {
          return descriptor.get.call(this);
        },
        set: function (value) {
          descriptor.set.call(this, value);
          siteMetadata = value;
          pushMetadata(true);
        }
      });
    }

    var originalSetActionHandler = mediaSession.setActionHandler
      ? mediaSession.setActionHandler.bind(mediaSession)
      : null;

    mediaSession.setActionHandler = function (action, handler) {
      siteHandlers[action] = handler;
      if (!originalSetActionHandler) return;
      try {
        originalSetActionHandler(action, handler);
      } catch (error) {
        /* unsupported action on this browser */
      }
    };
  }

  // ---- any <audio> / <video> on the page ----
  var MEDIA_EVENTS = [
    "play",
    "playing",
    "pause",
    "ended",
    "seeked",
    "loadedmetadata",
    "durationchange"
  ];

  function onMediaEvent(event) {
    var element = event.target;
    if (!element || !element.tagName) return;
    var tag = String(element.tagName).toUpperCase();
    if (tag !== "AUDIO" && tag !== "VIDEO") return;

    media = element;
    if (event.type === "play" || event.type === "playing" || event.type === "loadedmetadata") {
      // A new track usually starts here, so read the page again for its title and cover.
      lastMeta = "";
      pushMetadata(true);
      // The site often updates its title a moment after playback starts.
      setTimeout(function () { pushMetadata(true); }, 700);
    }
    pushState();
    if (element.paused) stopTicker();
    else startTicker();
  }

  for (var i = 0; i < MEDIA_EVENTS.length; i++) {
    document.addEventListener(MEDIA_EVENTS[i], onMediaEvent, true);
  }
})();
