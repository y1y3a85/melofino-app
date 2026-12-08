/*
 * Launch screen, installed by the native shell on every page load.
 * scripts/make-splash.mjs swaps __WEB2APP_SPLASH_IMAGE__ for the uploaded image.
 */
(function () {
  if (window.__web2appSplashShown) return;
  window.__web2appSplashShown = true;

  var image = "__WEB2APP_SPLASH_IMAGE__";
  var color = "#0b0f16";
  var name = "Melofino";

  function textColor(hex) {
    var value = String(hex).replace("#", "");
    var r = parseInt(value.substring(0, 2), 16) || 0;
    var g = parseInt(value.substring(2, 4), 16) || 0;
    var b = parseInt(value.substring(4, 6), 16) || 0;
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#111111" : "#ffffff";
  }

  function mount() {
    if (!document.body || document.getElementById("__web2app_splash")) return;
    var layer = document.createElement("div");
    layer.id = "__web2app_splash";
    layer.style.cssText =
      "position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;" +
      "display:flex;flex-direction:column;align-items:center;justify-content:center;" +
      "background:" + color + ";";
    if (image && image.indexOf("data:") === 0) {
      var logo = document.createElement("img");
      logo.src = image;
      logo.style.cssText = "max-width:45vw;max-height:45vh;";
      layer.appendChild(logo);
    } else {
      var label = document.createElement("div");
      label.textContent = name;
      label.style.cssText =
        "font-family:sans-serif;font-size:18px;letter-spacing:0.02em;color:" + textColor(color) + ";";
      layer.appendChild(label);
    }
    document.body.appendChild(layer);
    window.__web2appSplash = layer;
  }

  mount();
  var attempts = 0;
  var timer = setInterval(function () {
    attempts += 1;
    // A site that never finishes loading must not leave the launch screen up forever.
    if (attempts > 120) {
      clearInterval(timer);
      var stuck = window.__web2appSplash;
      if (stuck && stuck.parentNode) stuck.parentNode.removeChild(stuck);
      return;
    }
    mount();
  }, 100);

  // Called once the page has finished loading: fade the launch screen away.
  window.__web2appSplashDone = function () {
    if (document.readyState !== "complete") return;
    clearInterval(timer);
    var layer = window.__web2appSplash;
    if (!layer || !layer.parentNode) return;
    layer.style.transition = "opacity 200ms ease";
    layer.style.opacity = "0";
    setTimeout(function () {
      if (layer.parentNode) layer.parentNode.removeChild(layer);
    }, 220);
  };
})();
