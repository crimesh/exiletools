//! The game's own client log, tailed. No network, no api.
//! Found under the install directory, so a steam library on another disk works.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

const EVENT: &str = "game-log";

/// Faster than the game writes, slower than a busy loop. The log appends by the line.
const POLL: Duration = Duration::from_millis(250);

/// A stale handle after a game restart is worse than a slower re-check.
const RELOCATE_EVERY: u32 = 40;

/// One line's meaning. Tagged so the frontend switches once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum LogEvent {
    /// An area was generated, under its internal id (`MapCrypt`). Not proof of arrival.
    Zone {
        zone: String,
        level: u32,
    },
    /// The loading screen finished: the player is in the area, under the shown name.
    Arrived {
        zone: String,
    },
    LevelUp {
        name: String,
        class: String,
        level: u32,
    },
    Death {
        name: String,
    },
    /// A passive node was allocated, by the name the tree shows.
    Passive {
        name: String,
    },
    /// The game started, so anything before it is another session.
    Opened,
    /// The game let go of the run: `Closing game gracefully` or a disconnect.
    Ended,
}

/// One event with the log's own clock, so a session replayed from file knows each area's time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Line {
    /// `2026-12-05T12:18:19`, local time. The client writes no offset.
    pub at: String,
    pub event: LogEvent,
}

/// `2026/12/05 12:18:19 57524671 3ef23348 [INFO Client 2804] ...`
fn stamp(line: &str) -> Option<String> {
    let (date, rest) = line.split_once(' ')?;
    let (time, _) = rest.split_once(' ')?;
    let mut parts = date.split('/');
    let (year, month, day) = (parts.next()?, parts.next()?, parts.next()?);
    Some(format!("{year}-{month}-{day}T{time}"))
}

/// `2025/09/11 18:24:03 167830843 3ef232c2 [INFO Client 438888] <message>`
/// Chat lines carry an extra `: ` before the text.
fn message(line: &str) -> Option<&str> {
    let (_, rest) = line.split_once("] ")?;
    Some(rest.strip_prefix(": ").unwrap_or(rest).trim_end())
}

/// `Generating level 65 area "The Ziggurat Refuge" with seed 1234`
fn zone(text: &str) -> Option<LogEvent> {
    let rest = text.strip_prefix("Generating level ")?;
    let (level, rest) = rest.split_once(" area \"")?;
    let (zone, _) = rest.split_once('"')?;
    Some(LogEvent::Zone {
        zone: zone.to_string(),
        level: level.trim().parse().ok()?,
    })
}

/// `[LOADING SCREEN] (Crypt) Duration = 1.92469 seconds`. The only line that proves arrival.
fn arrived(text: &str) -> Option<LogEvent> {
    let rest = text.strip_prefix("[LOADING SCREEN] (")?;
    let (zone, _) = rest.split_once(") Duration")?;
    Some(LogEvent::Arrived {
        zone: zone.to_string(),
    })
}

/// `Kvan_seven (Mercenary) is now level 16`
fn level_up(text: &str) -> Option<LogEvent> {
    let (head, level) = text.rsplit_once(" is now level ")?;
    let (name, class) = head.rsplit_once(" (")?;
    Some(LogEvent::LevelUp {
        name: name.to_string(),
        class: class.trim_end_matches(')').to_string(),
        level: level.trim().parse().ok()?,
    })
}

/// `Kvan_seven has been slain.`
fn death(text: &str) -> Option<LogEvent> {
    let name = text.strip_suffix(" has been slain.")?;
    Some(LogEvent::Death {
        name: name.to_string(),
    })
}

/// `Successfully allocated passive skill id: attack_speed25, name: Skill Speed`
fn passive(text: &str) -> Option<LogEvent> {
    let rest = text.strip_prefix("Successfully allocated passive skill id: ")?;
    let (_, name) = rest.split_once(", name: ")?;
    Some(LogEvent::Passive {
        name: name.to_string(),
    })
}

pub fn parse(line: &str) -> Option<LogEvent> {
    // The one line the client writes without the `] : ` prefix.
    if line.contains("***** LOG FILE OPENING *****") {
        return Some(LogEvent::Opened);
    }
    let text = message(line)?;
    if text.contains("Abnormal disconnect") || text.starts_with("Closing game gracefully") {
        return Some(LogEvent::Ended);
    }
    zone(text)
        .or_else(|| arrived(text))
        .or_else(|| level_up(text))
        .or_else(|| death(text))
        .or_else(|| passive(text))
}

/// The log sits in `logs/` under the install, whichever launcher put it there.
fn install_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    let home = std::env::var_os("HOME").map(PathBuf::from);
    // Steam records every library, and a second disk is common.
    let mut libraries = Vec::new();
    if let Some(home) = &home {
        libraries.push(home.join("Library/Application Support/Steam"));
        libraries.push(home.join(".local/share/Steam"));
    }
    libraries.push(PathBuf::from("C:/Program Files (x86)/Steam"));
    for library in libraries {
        for steamapps in [library.join("steamapps"), library.clone()] {
            let vdf = steamapps.join("libraryfolders.vdf");
            if let Ok(raw) = fs::read_to_string(vdf) {
                for line in raw.lines() {
                    if let Some(rest) = line.trim().strip_prefix("\"path\"") {
                        let path = rest
                            .trim_start()
                            .trim_start_matches('"')
                            .trim_end_matches('"');
                        roots.push(PathBuf::from(path).join("steamapps/common"));
                    }
                }
            }
            roots.push(steamapps.join("common"));
        }
    }
    if let Some(home) = &home {
        // Standalone installers, gog.
        roots.push(home.join("Applications"));
        roots.push(PathBuf::from("C:/Program Files (x86)/Grinding Gear Games"));
        roots.push(PathBuf::from("C:/Program Files/Grinding Gear Games"));
    }
    roots
}

/// The newest `logs/Client.txt` under any install whose directory names the game.
/// `EXILETOOLS_CLIENT_LOG` skips the search, a dev hook for a log elsewhere.
fn locate() -> Option<PathBuf> {
    if let Ok(file) = std::env::var("EXILETOOLS_CLIENT_LOG") {
        return Some(PathBuf::from(file));
    }
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for root in install_roots() {
        let entries = match fs::read_dir(&root) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if !name.contains("path of exile") {
                continue;
            }
            let log = entry.path().join("logs").join("Client.txt");
            let Ok(meta) = fs::metadata(&log) else {
                continue;
            };
            let modified = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
            if best.as_ref().is_none_or(|(seen, _)| modified > *seen) {
                best = Some((modified, log));
            }
        }
    }
    best.map(|(_, path)| path)
}

/// Session start: the client's opening line, so an app started mid-game sees its run. A log with
/// no opening line has no session, so start at the end.
fn start_offset(path: &Path) -> u64 {
    let Ok(raw) = fs::read(path) else {
        return 0;
    };
    const OPEN: &[u8] = b"***** LOG FILE OPENING *****";
    raw.windows(OPEN.len())
        .rposition(|window| window == OPEN)
        .and_then(|at| raw[..at].iter().rposition(|byte| *byte == b'\n'))
        .map_or(raw.len() as u64, |line| line as u64 + 1)
}

/// Starts at the end: replaying every past death would lie about the session.
fn tail(app: AppHandle, path: &Path, offset: u64) -> u64 {    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(_) => return offset,
    };
    if file.seek(SeekFrom::Start(offset)).is_err() {
        return offset;
    }
    let mut chunk = String::new();
    if file.read_to_string(&mut chunk).is_err() {
        return offset;
    }
    for line in chunk.lines() {
        if let Some((event, at)) = parse(line).zip(stamp(line)) {
            let _ = app.emit(EVENT, Line { at, event });
        }
    }
    file.stream_position().unwrap_or(offset)
}

/// Owns the poll loop for the life of the app.
pub fn setup(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut path: Option<PathBuf> = None;
        let mut offset = 0;
        let mut ticks = 0;
        loop {
            sleep(POLL);
            ticks += 1;
            if (path.is_none() || ticks % RELOCATE_EVERY == 0)
                && path.as_ref().is_none_or(|current| !current.is_file())
            {
                path = locate();
                // The game may already be running: pick the session up where it started, or
                // nothing shows until the next zone loads.
                offset = path.as_ref().map_or(0, |file| start_offset(file));
            }
            let Some(current) = path.clone() else {
                continue;
            };
            let size = fs::metadata(&current).map(|meta| meta.len()).unwrap_or(0);
            if size < offset {
                // Rotated or truncated by the game, read it from the top.
                offset = 0;
            }
            offset = tail(app.clone(), &current, offset);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Chat lines carry an extra `: `.
    const PREFIX: &str = "2026/12/05 12:18:19 57524671 3ef23348 [INFO Client 2804] : ";
    /// A system line, as the client writes it.
    const SYSTEM: &str = "2026/12/05 12:17:53 57498359 2caa22f9 [DEBUG Client 2804] ";

    fn line(text: &str) -> String {
        format!("{PREFIX}{text}")
    }

    fn system(text: &str) -> String {
        format!("{SYSTEM}{text}")
    }

    #[test]
    fn zone_carries_the_area_level() {
        let raw = system(r#"Generating level 65 area "MapCrypt" with seed 1234"#);
        assert_eq!(
            parse(&raw),
            Some(LogEvent::Zone {
                zone: "MapCrypt".into(),
                level: 65
            })
        );
    }

    #[test]
    fn level_up_splits_name_and_class() {
        assert_eq!(
            parse(&line("Kvan_seven_abyss (Mercenary) is now level 16")),
            Some(LogEvent::LevelUp {
                name: "Kvan_seven_abyss".into(),
                class: "Mercenary".into(),
                level: 16
            })
        );
    }

    #[test]
    fn death_is_the_slain_line() {
        assert_eq!(
            parse(&line("Kvan_seven_abyss has been slain.")),
            Some(LogEvent::Death {
                name: "Kvan_seven_abyss".into()
            })
        );
    }

    #[test]
    fn a_passive_is_read_by_the_name_the_tree_shows() {
        assert_eq!(
            parse(&system(
                "Successfully allocated passive skill id: attack_speed25, name: Skill Speed"
            )),
            Some(LogEvent::Passive {
                name: "Skill Speed".into()
            })
        );
        // A node with no display name is not a passive we can show.
        assert_eq!(
            parse(&system("Successfully allocated passive skill id: attack_speed25")),
            None
        );
    }

    #[test]
    fn arrival_is_the_end_of_the_loading_screen() {
        assert_eq!(
            parse(&system("[LOADING SCREEN] (Crypt) Duration = 1.92469 seconds")),
            Some(LogEvent::Arrived {
                zone: "Crypt".into()
            })
        );
    }

    #[test]
    fn the_run_boundaries_are_read() {
        // No `] : ` prefix: the client writes this line whole.
        assert_eq!(
            parse("2026/12/05 12:06:21 ***** LOG FILE OPENING *****"),
            Some(LogEvent::Opened)
        );
        assert_eq!(
            parse(&system(
                "Abnormal disconnect: An unexpected disconnection occurred."
            )),
            Some(LogEvent::Ended)
        );
        assert_eq!(
            parse(&system("Closing game gracefully")),
            Some(LogEvent::Ended)
        );
    }

    #[test]
    fn prose_and_other_systems_are_none() {
        assert_eq!(parse(&line("You cannot use a portal at this time.")), None);
        assert_eq!(parse("no prefix at all"), None);
        assert_eq!(parse(&line("Kvan_seven is now level nope")), None);
        // Chat and dialogue are noise: no event, and nothing that looks like one.
        assert_eq!(parse(&line("#Kvan_seven: anyone buying chaos?")), None);
        assert_eq!(parse(&line("Navali: The tournament is over.")), None);
        assert_eq!(parse(&system("Connecting to instance server at 1.2.3.4:6112 ")), None);
        assert_eq!(parse(&system("[SCENE] Set Source [Crypt]")), None);
        assert_eq!(parse(&system("Tile hash: 1879106631")), None);
    }

    /// A log with two sessions in it: an app started mid-run must read the newer one whole.
    fn log(yesterday: &str, today: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "exiletools-gamelog-{}-{today}.txt",
            std::process::id()
        ));
        let body = format!(
            "{yesterday}\n{}\n{}\n{}\n{}\n",
            system("***** LOG FILE OPENING *****"),
            line("someone has been slain."),
            line("Kvan_seven (Mercenary) is now level 16"),
            system("Closing game gracefully"),
        );
        fs::write(&path, body).expect("temp file");
        path
    }

    #[test]
    fn starts_at_the_newest_session_not_the_newest_byte() {
        let path = log(
            &line("An_old_run (Mercenary) is now level 90"),
            "mid-run",
        );
        let start = start_offset(&path);
        let raw = fs::read_to_string(&path).expect("read back");
        let reread = &raw[start as usize..];
        // The new session, from its opening line: the app launched after the game logged in.
        assert!(reread.contains("LOG FILE OPENING"), "got {reread:?}");
        assert!(reread.contains("has been slain"), "got {reread:?}");
        // The previous run is behind the offset.
        assert!(!reread.contains("level 90"), "got {reread:?}");
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn a_log_without_an_opening_line_starts_at_the_end() {
        let path = std::env::temp_dir().join(format!(
            "exiletools-gamelog-empty-{}.txt",
            std::process::id()
        ));
        fs::write(&path, format!("{}\n", line("someone has been slain."))).expect("temp file");
        // Nothing to say whose session this is, so past lines stay past.
        assert_eq!(start_offset(&path), fs::metadata(&path).unwrap().len());
        let _ = fs::remove_file(&path);
    }
}
