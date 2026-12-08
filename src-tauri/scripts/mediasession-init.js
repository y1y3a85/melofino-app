/*
 * Installed by the native shell on every page load.
 * Mirrors the page's player — navigator.mediaSession when the site uses it, any <audio> / <video>
 * element otherwise, including same-origin iframes — onto the Android media notification.
 * The notification's buttons come back to the page through window.__web2appMediaAction.
 */
(function () {
  if (window.__web2appBridgeInstalled) return;

  var MEDIA_EVENTS = [
    "play",
    "playing",
    "pause",
    "ended",
    "seeked",
    "loadedmetadata",
    "durationchange",
    "timeupdate"
  ];

  // The native side is not necessarily ready when this script first runs, so keep trying
  // instead of giving up — a silent exit here means no notification at all.
  function install() {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || !internals.invoke) return false;
    if (window.__web2appBridgeInstalled) return true;
    window.__web2appBridgeInstalled = true;

    var siteHandlers = {};
    var siteMetadata = null;
    var media = null;
    var lastMeta = "";
    var lastState = "";
    var ticker = null;
    var hookedWindows = [];

    function invoke(command, payload) {
      try {
        internals.invoke("plugin:mediasession|" + command, payload || {}).catch(function () {});
      } catch (error) {
        /* native side unavailable (desktop build) */
      }
    }

    function mediaDoc() {
      return media && media.ownerDocument ? media.ownerDocument : document;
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
        return new URL(url, mediaDoc().location.href).href;
      } catch (error) {
        return "";
      }
    }

    function pageArtwork(doc) {
      var meta = doc.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
      if (meta && meta.content) return meta.content;
      var icon = doc.querySelector('link[rel="apple-touch-icon"], link[rel="icon"]');
      if (icon && icon.href) return icon.href;
      return "";
    }

    function currentMeta() {
      var doc = mediaDoc();
      var title = siteMetadata && siteMetadata.title ? siteMetadata.title : "";
      var artist = siteMetadata && siteMetadata.artist ? siteMetadata.artist : "";
      var album = siteMetadata && siteMetadata.album ? siteMetadata.album : "";
      var artwork = siteMetadata ? largestArtwork(siteMetadata.artwork) : "";

      if (!title && media && media.getAttribute) title = media.getAttribute("title") || "";
      if (!title) title = doc.title || location.hostname;
      if (!artist) {
        var site = doc.querySelector('meta[property="og:site_name"]');
        artist = site && site.content ? site.content : location.hostname;
      }
      if (!artwork) artwork = pageArtwork(doc);

      return {
        title: title,
        artist: artist,
        album: album,
        artwork: absolute(artwork),
        duration: media && isFinite(media.duration) ? media.duration : 0
      };
    }

    // The cover is fetched by the page itself and handed over as a data URL: a blob: URL cannot be
    // read by the native side at all, and a plain URL often fails there because the CDN refuses
    // requests without the page's cookies or Referer. If the page cannot read it either, the URL is
    // passed on unchanged and the native side downloads it itself.
    var MAX_ARTWORK_BYTES = 1500000;

    function withArtwork(meta, done) {
      var url = meta.artwork;
      if (!url) return done("");
      fetch(url)
        .then(function (response) {
          return response.ok ? response.blob() : null;
        })
        .then(function (blob) {
          if (!blob || !blob.size || blob.size > MAX_ARTWORK_BYTES) return done(url);
          // Normalised to a square 512px JPEG: a cover in a format or size the phone does not
          // accept is the usual reason the notification shows no artwork at all.
          var reader = new FileReader();
          reader.onload = function () {
            var image = new Image();
            image.onload = function () {
              try {
                var size = 512;
                var canvas = document.createElement("canvas");
                canvas.width = size;
                canvas.height = size;
                var context = canvas.getContext("2d");
                var side = Math.min(image.width, image.height);
                context.drawImage(
                  image,
                  (image.width - side) / 2,
                  (image.height - side) / 2,
                  side,
                  side,
                  0,
                  0,
                  size,
                  size
                );
                done(canvas.toDataURL("image/jpeg", 0.9));
              } catch (error) {
                done(String(reader.result || url));
              }
            };
            image.onerror = function () { done(String(reader.result || url)); };
            image.src = String(reader.result || "");
          };
          reader.onerror = function () { done(url); };
          reader.readAsDataURL(blob);
        })
        .catch(function () { done(url); });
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
      var doc = mediaDoc();
      var words = kind === "next" ? ["next", "بعدی"] : ["prev", "previous", "قبلی"];
      var nodes = doc.querySelectorAll("button, a, [role='button']");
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
        // Sites often update their title a moment after playback starts.
        setTimeout(function () { pushMetadata(true); }, 700);
      } else if (!lastMeta) {
        // The player was already running when the bridge installed, so no play event ever came.
        pushMetadata(true);
      }
      pushState();
      if (element.paused) stopTicker();
      else startTicker();
    }

    function hookWindow(win) {
      if (!win || hookedWindows.indexOf(win) !== -1) return;
      hookedWindows.push(win);

      var session = win.navigator ? win.navigator.mediaSession : null;
      if (session) {
        var proto = Object.getPrototypeOf(session);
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

        var originalSetActionHandler = session.setActionHandler
          ? session.setActionHandler.bind(session)
          : null;

        session.setActionHandler = function (action, handler) {
          siteHandlers[action] = handler;
          if (!originalSetActionHandler) return;
          try {
            originalSetActionHandler(action, handler);
          } catch (error) {
            /* unsupported action on this browser */
          }
        };
      }

      var doc = win.document;
      if (!doc) return;
      for (var i = 0; i < MEDIA_EVENTS.length; i++) {
        doc.addEventListener(MEDIA_EVENTS[i], onMediaEvent, true);
      }
    }

    // Players are sometimes embedded in a frame on the same domain; hook those too.
    function hookFrames() {
      hookWindow(window);
      var frames = document.querySelectorAll("iframe");
      for (var i = 0; i < frames.length; i++) {
        try {
          if (frames[i].contentWindow) hookWindow(frames[i].contentWindow);
        } catch (error) {
          /* cross-origin frame — nothing can be read from it */
        }
      }
    }

    // Many players write the current track into the page title and nothing else, so follow it.
    var titleObserver = null;
    function watchTitle() {
      if (titleObserver || !window.MutationObserver) return;
      var node = document.querySelector("title");
      if (!node) return;
      titleObserver = new MutationObserver(function () {
        // A title change with nothing playing is just page navigation, not a track.
        if (!siteMetadata && (!media || media.paused)) return;
        lastMeta = "";
        pushMetadata(true);
      });
      titleObserver.observe(node, { childList: true, characterData: true, subtree: true });
    }

    // A player that was already running when the bridge installed fires no event at all, so look
    // for its element directly and read the page again on every scan.
    function findMedia() {
      var found = document.querySelectorAll("audio, video");
      if (!found.length) return;
      var active = null;
      for (var i = 0; i < found.length; i++) {
        if (!found[i].paused) {
          active = found[i];
          break;
        }
      }
      media = active || found[0];
      // Nothing is playing yet: leave the notification alone until the site starts a track.
      if (media.paused && !siteMetadata) return;
      if (!lastMeta) pushMetadata(true);
      pushState();
      if (!media.paused) startTicker();
    }

    hookFrames();
    watchTitle();
    findMedia();
    var scans = 0;
    var scanTimer = setInterval(function () {
      scans += 1;
      if (scans > 40) {
        clearInterval(scanTimer);
        return;
      }
      hookFrames();
      watchTitle();
      findMedia();
    }, 1500);

    return true;
  }

  if (install()) return;
  var tries = 0;
  var timer = setInterval(function () {
    tries += 1;
    if (install() || tries > 40) clearInterval(timer);
  }, 250);
})();
