use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataPayload {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub artwork: String,
    #[serde(default)]
    pub duration: f64,
}

pub trait MediaSessionApi<R: Runtime>: Send + Sync {
    fn update_metadata(&self, payload: MetadataPayload) -> Result<(), String>;
    fn set_action_handler(&self, action: String, enabled: bool) -> Result<(), String>;
    fn set_playback_state(&self, state: String, position: f64, duration: f64) -> Result<(), String>;
}

pub struct MediaSession<R: Runtime>(pub Box<dyn MediaSessionApi<R>>);

#[tauri::command]
async fn update_metadata<R: Runtime>(
    app: tauri::AppHandle<R>,
    payload: MetadataPayload,
) -> Result<(), String> {
    app.state::<MediaSession<R>>().0.update_metadata(payload)
}

#[tauri::command]
async fn set_action_handler<R: Runtime>(
    app: tauri::AppHandle<R>,
    action: String,
    enabled: bool,
) -> Result<(), String> {
    app.state::<MediaSession<R>>()
        .0
        .set_action_handler(action, enabled)
}

#[tauri::command]
async fn set_playback_state<R: Runtime>(
    app: tauri::AppHandle<R>,
    state: String,
    position: f64,
    duration: f64,
) -> Result<(), String> {
    app.state::<MediaSession<R>>()
        .0
        .set_playback_state(state, position, duration)
}

#[cfg(target_os = "android")]
mod android;

struct NoopBridge;

impl<R: Runtime> MediaSessionApi<R> for NoopBridge {
    fn update_metadata(&self, _payload: MetadataPayload) -> Result<(), String> {
        Ok(())
    }
    fn set_action_handler(&self, _action: String, _enabled: bool) -> Result<(), String> {
        Ok(())
    }
    fn set_playback_state(
        &self,
        _state: String,
        _position: f64,
        _duration: f64,
    ) -> Result<(), String> {
        Ok(())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("mediasession")
        .invoke_handler(tauri::generate_handler![
            update_metadata,
            set_action_handler,
            set_playback_state
        ])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let bridge = android::AndroidBridge::new(api)?;
                app.manage(MediaSession::<R>(Box::new(bridge)));
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = api;
                app.manage(MediaSession::<R>(Box::new(NoopBridge)));
            }
            Ok(())
        })
        .build()
}
