use crate::{MediaSessionApi, MetadataPayload};
use tauri::{
    plugin::{PluginApi, PluginHandle},
    Runtime,
};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.web2app.mediasession";

pub struct AndroidBridge<R: Runtime> {
    handle: PluginHandle<R>,
}

impl<R: Runtime> AndroidBridge<R> {
    pub fn new(api: PluginApi<R, ()>) -> Result<Self, tauri::Error> {
        let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "MediaSessionPlugin")?;
        Ok(Self { handle })
    }
}

impl<R: Runtime> MediaSessionApi<R> for AndroidBridge<R> {
    fn update_metadata(&self, payload: MetadataPayload) -> Result<(), String> {
        self.handle
            .run_mobile_plugin::<()>("updateMetadata", payload)
            .map_err(|error| error.to_string())
    }

    fn set_action_handler(&self, action: String, enabled: bool) -> Result<(), String> {
        self.handle
            .run_mobile_plugin::<()>(
                "setActionHandler",
                serde_json::json!({ "action": action, "enabled": enabled }),
            )
            .map_err(|error| error.to_string())
    }

    fn set_playback_state(&self, state: String, position: f64, duration: f64) -> Result<(), String> {
        self.handle
            .run_mobile_plugin::<()>(
                "setPlaybackState",
                serde_json::json!({
                    "state": state,
                    "position": position,
                    "duration": duration,
                }),
            )
            .map_err(|error| error.to_string())
    }
}
