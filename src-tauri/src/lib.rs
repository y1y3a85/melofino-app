// Shared entry point: the desktop binary and the mobile runtimes both call run().
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_mediasession::init())
        // Runs on every navigation, so the launch screen and the media bridge are installed
        // before your site's own scripts run.
        .on_page_load(|webview, _payload| {
            let _ = webview.eval(include_str!("../scripts/splash-init.js"));
            let _ = webview.eval(include_str!("../scripts/mediasession-init.js"));
            let _ = webview.eval("window.__web2appSplashDone && window.__web2appSplashDone();");
        })
        .run(tauri::generate_context!())
        .expect("error while running the application");
}
