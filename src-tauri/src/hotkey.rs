//! The price check accelerator. Registered at startup from a small file: the frontend
//! is not loaded yet when the shortcut must be live.

use std::fs;
use std::path::PathBuf;
use std::str::FromStr;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

const DEFAULT: &str = "CmdOrCtrl+D";

/// What is registered right now, so a failed change can hand back its old key.
#[derive(Default)]
pub struct Hotkey(pub Mutex<Option<(String, Shortcut)>>);

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("hotkey"))
}

/// Falls back to the default. A hand-edited file must not disable the app.
fn resolve(raw: Option<&str>) -> String {
    raw.map(str::trim)
        .filter(|value| Shortcut::from_str(value).is_ok())
        .unwrap_or(DEFAULT)
        .to_string()
}

/// Loads the stored key and registers it. A conflict from another app comes back as a message.
pub fn install(app: &AppHandle) -> Option<String> {
    let raw = path(app).and_then(|file| fs::read_to_string(file).ok());
    let chosen = resolve(raw.as_deref());
    // A parse of a resolved value cannot fail.
    let Ok(shortcut) = Shortcut::from_str(&chosen) else {
        return None;
    };
    match app.global_shortcut().register(shortcut) {
        Ok(()) => {
            *app.state::<Hotkey>().0.lock().unwrap() = Some((chosen, shortcut));
            None
        }
        Err(err) => Some(format!("{chosen}: {err}")),
    }
}

/// The accelerator the app listens on, the stored one when it registered.
fn current(app: &AppHandle) -> String {
    app.state::<Hotkey>()
        .0
        .lock()
        .unwrap()
        .as_ref()
        .map(|(text, _)| text.clone())
        .unwrap_or_else(|| DEFAULT.to_string())
}

/// Whether a pressed shortcut is the price check.
pub fn matches(app: &AppHandle, pressed: &Shortcut) -> bool {
    app.state::<Hotkey>()
        .0
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|(_, shortcut)| shortcut == pressed)
}

#[tauri::command]
pub fn price_hotkey(app: AppHandle) -> String {
    current(&app)
}

/// Moves the registration. On a conflict the old key stays and nothing is written.
#[tauri::command]
pub fn set_price_hotkey(app: AppHandle, hotkey: String) -> Result<String, String> {
    let chosen = hotkey.trim().to_string();
    let shortcut = Shortcut::from_str(&chosen).map_err(|err| format!("{chosen}: {err}"))?;
    // Take the old key out so a failed register can put it back.
    let previous = app.state::<Hotkey>().0.lock().unwrap().take();
    if let Some((_, old)) = &previous {
        let _ = app.global_shortcut().unregister(*old);
    }
    if let Err(err) = app.global_shortcut().register(shortcut) {
        if let Some((text, old)) = previous {
            let _ = app.global_shortcut().register(old);
            *app.state::<Hotkey>().0.lock().unwrap() = Some((text, old));
        }
        let _ = app.emit("hotkey-error", format!("{chosen}: {err}"));
        return Err(format!("{chosen}: {err}"));
    }
    *app.state::<Hotkey>().0.lock().unwrap() = Some((chosen.clone(), shortcut));
    // An unwritable file only costs the change on the next start, so it is silent.
    if let Some(file) = path(&app) {
        if let Some(parent) = file.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(file, &chosen);
    }
    Ok(chosen)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_keeps_a_parseable_key_and_otherwise_defaults() {
        assert_eq!(resolve(Some("CmdOrCtrl+Shift+K")), "CmdOrCtrl+Shift+K");
        assert_eq!(resolve(Some("  F8  ")), "F8");
        assert_eq!(resolve(None), DEFAULT);
        // A typo must not leave the app with no hotkey at all.
        assert_eq!(resolve(Some("CmdOrCtrl+NotAKey")), DEFAULT);
        assert_eq!(resolve(Some("")), DEFAULT);
    }

    #[test]
    fn default_parses() {
        assert!(Shortcut::from_str(DEFAULT).is_ok());
    }

    #[test]
    fn only_a_parseable_key_is_registrable() {
        // The command rejects the rest before it touches the current registration.
        assert!(Shortcut::from_str("CmdOrCtrl+Shift+K").is_ok());
        assert!(Shortcut::from_str("NotAKey").is_err());
    }
}
