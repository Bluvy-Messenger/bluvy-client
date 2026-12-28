fn main() {
    // Named here, the commands need a permission: a page shown in a frame cannot call them.
    let commands = tauri_build::AppManifest::new().commands(&["secret_get", "secret_set", "secret_remove"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("the Tauri build failed");
}
