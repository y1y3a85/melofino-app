// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_mediasession::init())
        // Runs on every navigation, so the bridge is installed before your player loads.
        .on_page_load(|webview, _payload| {
            let _ = webview.eval(include_str!("../scripts/mediasession-init.js"));
        })
        .run(tauri::generate_context!())
        .expect("error while running the application");
}
