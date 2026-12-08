const COMMANDS: &[&str] = &[
    "update_metadata",
    "set_action_handler",
    "set_playback_state",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
