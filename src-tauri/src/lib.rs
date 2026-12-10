mod backup;
mod budget;
mod economy;
mod engine;
mod gamelog;
mod hotkey;
mod overlay;

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{Shortcut, ShortcutEvent, ShortcutState};

use engine::EngineState;
use hotkey::Hotkey;

/// Clipboard text to the frontend.
const PRICE_CHECK_EVENT: &str = "price-check";

/// A window took focus. The overlay itself never does, so it hides on this.
const OVERLAY_FOCUS: &str = "window-focus";

/// Built on first press, so its webview misses that event. Later windows read the last check here.
#[derive(Default)]
struct LastCheck(Mutex<Option<String>>);

fn price_check(app: &AppHandle) {
    // The overlay never takes focus, so the hotkey is also the way out.
    if overlay::is_open(app) {
        overlay::hide(app);
        return;
    }
    let text = match app.clipboard().read_text() {
        Ok(text) => text,
        Err(err) => {
            // Empty or locked by another app. The UI shows the reason.
            let _ = app.emit("price-check-error", format!("clipboard: {err}"));
            return;
        }
    };
    // Main window stays hidden (paints black until focused), but its listener updates either way.
    *app.state::<LastCheck>().0.lock().unwrap() = Some(text.clone());
    let _ = app.emit(PRICE_CHECK_EVENT, text);
    overlay::show(app);
}

/// Resolved once at startup. A packaged app uses the engine it shipped with.
/// `EXILETOOLS_ENGINE_ROOT` overrides all of it.
fn engine_root(app: &AppHandle) -> PathBuf {
    if let Ok(dir) = std::env::var("EXILETOOLS_ENGINE_ROOT") {
        return PathBuf::from(dir);
    }
    let bundled = app
        .path()
        .resource_dir()
        .ok()
        .map(|dir| dir.join("resources").join("pob-engine"));
    if let Some(dir) = prefer_bundled(bundled.filter(|dir| dir.join("pob").join("src").is_dir())) {
        return dir;
    }
    // Dev: started from src-tauri.
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../src/core/pob")
}

/// Release uses its shipped engine, a dev build must not: a staged copy would shadow engine.lua.
fn prefer_bundled(bundled: Option<PathBuf>) -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        None
    } else {
        bundled
    }
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            last_price_check,
            backup::data_export,
            engine::engine_ping,
            engine::engine_import,
            engine::engine_set_item,
            engine::engine_clear_item,
            engine::engine_items,
            engine::engine_stats,
            engine::engine_build_code,
            engine::engine_build_export,
            engine::engine_tree,
            engine::engine_alloc_node,
            engine::engine_dealloc_node,
            engine::engine_select_class,
            engine::engine_select_ascendancy,
            engine::engine_config,
            engine::engine_set_config_var,
            engine::engine_skills,
            engine::engine_gems,
            engine::engine_craft_bases,
            engine::engine_craft_mods,
            engine::engine_add_skill_group,
            engine::engine_remove_skill_group,
            engine::engine_set_skill_group,
            engine::engine_set_gem_level,
            engine::engine_set_gem_quality,
            engine::engine_set_group_enabled,
            engine::engine_rename_skill_group,
            engine::engine_breakdown,
            budget::budget_take,
            budget::budget_penalize,
            budget::budget_snapshot,
            economy::economy_refresh,
            economy::economy_snapshots,
            economy::economy_names,
            hotkey::price_hotkey,
            hotkey::set_price_hotkey,
        ])
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    handle_shortcut(app, shortcut, event);
                })
                .build(),
        )
        .on_window_event(|window, event| {
            // The overlay is not focusable, so this is a window that took focus (main, devtools).
            if let tauri::WindowEvent::Focused(true) = event {
                let _ = window.app_handle().emit(OVERLAY_FOCUS, window.label());
            }
        })
        .setup(|app| {
            app.manage(LastCheck::default());
            app.manage(budget::Budget::default());
            app.manage(Hotkey::default());
            app.manage(EngineState::new(engine_root(app.handle())));
            // PoB takes a while to boot, so warm it on its own thread. A click mid-boot waits
            // on the mutex instead of starting a second Lua state.
            let warm = app.handle().clone();
            std::thread::spawn(move || {
                if let Err(err) = warm.state::<EngineState>().boot() {
                    eprintln!("engine preload: {err}");
                }
            });
            economy::setup(app.handle());
            gamelog::setup(app.handle());
            // Another app may own the combo. Surface it instead of dying.
            if let Some(conflict) = hotkey::install(app.handle()) {
                eprintln!("could not register {conflict}");
                let _ = app.emit("hotkey-error", conflict);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run exiletools");
}

/// For a window that loaded after the press.
#[tauri::command]
fn last_price_check(state: tauri::State<LastCheck>) -> Option<String> {
    state.0.lock().unwrap().clone()
}

fn handle_shortcut(app: &AppHandle, shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state() == ShortcutState::Pressed && hotkey::matches(app, shortcut) {
        price_check(app);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn capabilities_grant_only_the_trade_host() {
        let raw = include_str!("../capabilities/default.json");
        let parsed: serde_json::Value = serde_json::from_str(raw).expect("capabilities json");
        let permissions = parsed["permissions"].as_array().expect("permissions[]");
        let http = permissions
            .iter()
            .find(|p| p["identifier"] == "http:default")
            .expect("http:default permission");
        assert_eq!(http["allow"][0]["url"], "https://*.pathofexile.com/*");
        // The only other grant is the browser hand-off, one host and trade pages only.
        let opener = permissions
            .iter()
            .find(|p| p["identifier"] == "opener:allow-open-url")
            .expect("opener permission");
        assert_eq!(
            opener["allow"][0]["url"],
            "https://www.pathofexile.com/trade2/*"
        );
    }

    /// Dropping the dev guard fails here, not in a debugging session.
    #[test]
    fn a_dev_build_ignores_the_staged_engine() {
        assert_eq!(super::prefer_bundled(Some("/anywhere".into())), None);
    }
}
