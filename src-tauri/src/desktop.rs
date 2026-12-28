//! The icon near the clock: closed, the window hides and messages still arrive.

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;

/// Given at the start of the computer's session: only the icon shows.
pub const HIDDEN: &str = "--hidden";

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn setup(app: &App) -> tauri::Result<()> {
    let french = tauri_plugin_os::locale().is_some_and(|locale| locale.starts_with("fr"));
    let text = |fr: &'static str, en: &'static str| if french { fr } else { en };

    let open = MenuItem::with_id(app, "open", text("Ouvrir Bluvy", "Open Bluvy"), true, None::<&str>)?;
    let started = app.autolaunch().is_enabled().unwrap_or(false);
    let start = CheckMenuItem::with_id(app, "start", text("Lancer au démarrage", "Start with the computer"), true, started, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", text("Quitter", "Quit"), true, None::<&str>)?;

    let tray = TrayIconBuilder::new()
        .tooltip("Bluvy Messenger")
        .menu(&Menu::with_items(app, &[&open, &start, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "open" => show(app),
            "quit" => app.exit(0),
            "start" => {
                let autolaunch = app.autolaunch();
                let _ = if autolaunch.is_enabled().unwrap_or(false) { autolaunch.disable() } else { autolaunch.enable() };
                let _ = start.set_checked(autolaunch.is_enabled().unwrap_or(false));
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show(tray.app_handle());
            }
        });
    match app.default_window_icon() {
        Some(icon) => tray.icon(icon.clone()),
        None => tray,
    }
    .build(app)?;

    if let Some(window) = app.get_webview_window("main") {
        let closed = window.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = closed.hide();
            }
        });
    }
    if !std::env::args().any(|arg| arg == HIDDEN) {
        show(app.handle());
    }
    Ok(())
}
