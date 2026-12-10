//! Writes a file the user asked for: a backup or the game's `.build`. Frontend builds the JSON.

use std::path::PathBuf;
use tauri::{AppHandle, Manager};

/// Only what is safe in a file name on all three platforms.
fn stem(raw: &str) -> String {
    let kept: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        .take(32)
        .collect();
    if kept.is_empty() {
        "backup".to_string()
    } else {
        kept
    }
}

/// Writes to the OS downloads directory, where a user looks. Returns the path for the UI.
#[tauri::command]
pub fn data_export(app: AppHandle, name: String, json: String) -> Result<String, String> {
    let dir = app
        .path()
        .download_dir()
        .map_err(|err| format!("downloads dir: {err}"))?;
    write(dir.join(format!("exiletools-{}.json", stem(&name))), &json)
}

/// Writes at a path PoB built itself (`BuildExportPoE2.DefaultDir()`), never one from elsewhere.
pub fn write_file(path: &str, json: &str) -> Result<String, String> {
    write(PathBuf::from(path), json)
}

/// Writes beside the target, then renames: no reader sees a half-written backup or build.
fn write(path: PathBuf, json: &str) -> Result<String, String> {
    let dir = path.parent().ok_or_else(|| format!("no dir in {}", path.display()))?;
    std::fs::create_dir_all(dir).map_err(|err| format!("{}: {err}", dir.display()))?;
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, json.as_bytes()).map_err(|err| format!("write {}: {err}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|err| format!("rename {}: {err}", path.display()))?;
    Ok(path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::stem;

    #[test]
    fn a_stem_is_a_file_name_and_nothing_else() {
        assert_eq!(stem("2026-12-03T22-15"), "2026-12-03T22-15");
        // A name from the frontend is a trust boundary: no separators, no parent hops.
        assert_eq!(stem("../../etc/passwd"), "etcpasswd");
        assert_eq!(stem("a b/c"), "abc");
        assert_eq!(stem(""), "backup");
        assert_eq!(stem("///"), "backup");
    }
}
