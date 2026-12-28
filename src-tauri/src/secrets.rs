//! The keys that open this device's messages, in the system's own store:
//! Credential Manager (Windows), Secret Service (Linux), Keystore (Android).

use keyring_core::{Entry, Error};
use tauri::{AppHandle, Runtime};

pub fn init() -> keyring_core::Result<()> {
    #[cfg(windows)]
    let store = windows_native_keyring_store::Store::new()?;
    #[cfg(target_os = "linux")]
    let store = zbus_secret_service_keyring_store::Store::new()?;
    #[cfg(target_os = "android")]
    let store = android_native_keyring_store::Store::new()?;
    keyring_core::set_default_store(store);
    Ok(())
}

/// Not on the main thread: Linux may ask for the keyring's password.
async fn with_entry<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    key: String,
    action: impl FnOnce(Entry) -> keyring_core::Result<T> + Send + 'static,
) -> Result<T, String> {
    let service = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Tried again when it was not there at the start.
        if keyring_core::get_default_store().is_none() {
            init()?;
        }
        action(Entry::new(&service, &key)?)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn secret_get<R: Runtime>(app: AppHandle<R>, key: String) -> Result<Option<String>, String> {
    with_entry(app, key, |entry| match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(Error::NoEntry) => Ok(None),
        Err(error) => Err(error),
    })
    .await
}

#[tauri::command]
pub async fn secret_set<R: Runtime>(app: AppHandle<R>, key: String, value: String) -> Result<(), String> {
    with_entry(app, key, move |entry| entry.set_password(&value)).await
}

#[tauri::command]
pub async fn secret_remove<R: Runtime>(app: AppHandle<R>, key: String) -> Result<(), String> {
    with_entry(app, key, |entry| match entry.delete_credential() {
        Err(Error::NoEntry) => Ok(()),
        result => result,
    })
    .await
}

#[cfg(all(test, desktop))]
mod tests {
    use super::*;

    #[test]
    fn a_secret_is_kept_then_removed() {
        init().unwrap();
        let entry = Entry::new("app.bluvy.messenger.test", "cache:did:plc:test:device").unwrap();
        entry.set_password("c2VjcmV0").unwrap();
        assert_eq!(entry.get_password().unwrap(), "c2VjcmV0");
        entry.delete_credential().unwrap();
        assert!(matches!(entry.get_password(), Err(Error::NoEntry)));
    }
}
