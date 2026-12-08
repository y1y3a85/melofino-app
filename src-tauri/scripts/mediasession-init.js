/*
 * Installed by the native shell on every page load.
 * Mirrors navigator.mediaSession onto the Android MediaSessionCompat bridge.
 */
(function () {
  var internals = window.__TAURI_INTERNALS__;
  if (!internals || !internals.invoke) return;
  if (window.__web2appBridgeInstalled) return;

  var mediaSession = navigator.mediaSession;
  if (!mediaSession) return;
  window.__web2appBridgeInstalled = true;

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

  var lastSent = "";

  function pushMetadata(value) {
    if (!value) return;
    var artwork = largestArtwork(value.artwork);
    var signature = [value.title || "", value.artist || "", value.album || "", artwork].join("|");
    if (signature === lastSent) return;
    lastSent = signature;
    invoke("update_metadata", {
      payload: {
        title: value.title || "",
        artist: value.artist || "",
        album: value.album || "",
        artwork: artwork
      }
    });
  }

  var proto = Object.getPrototypeOf(mediaSession);
  var descriptor = Object.getOwnPropertyDescriptor(proto, "metadata");
  if (descriptor && descriptor.set && descriptor.get) {
    Object.defineProperty(proto, "metadata", {
      configurable: true,
      enumerable: true,
      get: function () {
        return descriptor.get.call(this);
      },
      set: function (value) {
        descriptor.set.call(this, value);
        pushMetadata(value);
      }
    });
  }

  var handlers = {};
  var originalSetActionHandler = mediaSession.setActionHandler
    ? mediaSession.setActionHandler.bind(mediaSession)
    : null;

  mediaSession.setActionHandler = function (action, handler) {
    handlers[action] = handler;
    if (originalSetActionHandler) {
      try {
        originalSetActionHandler(action, handler);
      } catch (error) {
        /* unsupported action on this browser */
      }
    }
    invoke("set_action_handler", { action: action, enabled: typeof handler === "function" });
  };

  // Called by the native notification buttons.
  window.__web2appMediaAction = function (action) {
    var handler = handlers[action];
    if (typeof handler === "function") {
      try {
        handler({ action: action });
      } catch (error) {
        /* player threw */
      }
    }
  };

  window.__web2appPlaybackState = function (state) {
    invoke("set_playback_state", { state: state });
  };
})();
