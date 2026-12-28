#[cfg(desktop)]
mod desktop;
mod secrets;

use tauri::WebviewWindowBuilder;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // First, so that a second start only shows the window of the one running.
    #[cfg(desktop)]
    let builder = {
        use tauri_plugin_window_state::StateFlags;
        builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _folder| desktop::show(app)))
            .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(StateFlags::all() - StateFlags::VISIBLE).build())
            .plugin(tauri_plugin_autostart::Builder::new().args([desktop::HIDDEN]).build())
    };

    // Computers have WebAuthn in the page: Windows Hello, security keys.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_biometric::init());

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![secrets::secret_get, secrets::secret_set, secrets::secret_remove])
        .setup(|app| {
            if let Err(error) = secrets::init() {
                eprintln!("the system's key store does not answer: {error}");
            }
            // An installer registers bluvy:// on Windows. An AppImage has none, nor has a build being tested.
            #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(error) = app.deep_link().register_all() {
                    eprintln!("bluvy:// is not registered: {error}");
                }
            }

            let window = WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?;
            #[cfg(desktop)]
            let window = {
                use tauri::webview::NewWindowResponse;
                use tauri_plugin_opener::OpenerExt;
                let handle = app.handle().clone();
                window.enable_clipboard_access().on_new_window(move |url, _features| {
                    if matches!(url.scheme(), "http" | "https" | "mailto") {
                        let _ = handle.opener().open_url(url, None::<&str>);
                    }
                    NewWindowResponse::Deny
                })
            };
            window.build()?;

            #[cfg(desktop)]
            desktop::setup(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Bluvy could not start");
}
