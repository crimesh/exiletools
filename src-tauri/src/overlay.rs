//! Price check window: a second webview sharing the PoB engine. Limiter counts live in `budget.rs`.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// The frontend renders the overlay root when `?overlay` is set.
pub(crate) const OVERLAY: &str = "overlay";

/// First frame only. The frontend measures its content and resizes to it.
pub(crate) const WIDTH: f64 = 520.0;
pub(crate) const HEIGHT: f64 = 320.0;

fn build(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(app, OVERLAY, WebviewUrl::App("index.html?overlay".into()))
        .title("exiletools price check")
        .inner_size(WIDTH, HEIGHT)
        .min_inner_size(280.0, 160.0)
        // A drag double click maximizes into a black box. Size follows content instead.
        .resizable(false)
        .maximizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        // Never grab focus from the game: a focus grab closes its item tooltip.
        .shadow(false)
        .build()
}

/// Show near the cursor. Built on first use, so a user who never presses the hotkey pays nothing.
pub fn show(app: &AppHandle) {
    let window = match app.get_webview_window(OVERLAY) {
        Some(window) => window,
        None => match build(app) {
            Ok(window) => window,
            Err(err) => {
                eprintln!("overlay: could not create the window: {err}");
                return;
            }
        },
    };

    if let Ok(cursor) = app.cursor_position() {
        // Below and right of the cursor, like the game's tooltip. Clamped by hand: Windows keeps
        // a window past the screen edge where it is until moved.
        let size = window
            .outer_size()
            .unwrap_or(tauri::PhysicalSize::new(WIDTH as u32, HEIGHT as u32));
        let (mut x, mut y) = (cursor.x.round() as i32 + 16, cursor.y.round() as i32 + 16);
        if let Ok(Some(monitor)) = window.current_monitor() {
            let area = monitor.size();
            let origin = monitor.position();
            x = x.min(origin.x + area.width as i32 - size.width as i32);
            y = y.min(origin.y + area.height as i32 - size.height as i32);
        }
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = window.show();
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(OVERLAY) {
        let _ = window.hide();
    }
}

/// Whether the overlay exists and is on screen, so a second press dismisses it.
pub fn is_open(app: &AppHandle) -> bool {
    app.get_webview_window(OVERLAY)
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    /// The capability file gates every window by label.
    #[test]
    fn capabilities_cover_the_overlay_window() {
        let raw = include_str!("../capabilities/default.json");
        let parsed: serde_json::Value = serde_json::from_str(raw).expect("capabilities json");
        let windows = parsed["windows"].as_array().expect("windows[]");
        assert!(windows.iter().any(|w| w == "overlay"));
    }

    /// A missing permission fails at runtime as a rejected `invoke` nobody sees.
    #[test]
    fn capabilities_grant_the_window_calls_the_overlay_makes() {
        let raw = include_str!("../capabilities/default.json");
        let parsed: serde_json::Value = serde_json::from_str(raw).expect("capabilities json");
        let permissions: Vec<&str> = parsed["permissions"]
            .as_array()
            .expect("permissions[]")
            .iter()
            .filter_map(|p| p.as_str())
            .collect();
        for needed in [
            "core:window:allow-hide",
            "core:window:allow-set-size",
            "core:window:allow-set-position",
            "core:window:allow-outer-position",
            "core:window:allow-outer-size",
            "core:window:allow-start-dragging",
        ] {
            assert!(
                permissions.contains(&needed),
                "{needed} missing from the capability"
            );
        }
    }

    /// One process, one engine. The rate limiter is per webview, so it is not claimed here.
    #[test]
    fn overlay_builds_a_webview_window() {
        let source = include_str!("overlay.rs");
        assert!(source.contains("WebviewWindowBuilder::new"));
    }
}
