//! Hourly snapshots of GGG's currency exchange feed, cached on disk. Prices are built in
//! `src/core/data/economy.ts`. `GET .../poe2/{epoch}` needs an hour-aligned epoch, answers ~1.5 MB.
//! The current hour appears ~5 minutes late, past hours stay up for weeks.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use serde::{Deserialize, Serialize};
// The HTTP plugin already links reqwest, so there is no second dependency or TLS stack.
use tauri::{AppHandle, Manager};
use tauri_plugin_http::reqwest;

const FIREHOSE: &str = "https://web.poecdn.com/api/currency-exchange/poe2";
const USER_AGENT: &str = "OAuth exiletools/0.5.5 (contact: github.com/crimesh/exiletools)";
/// Kept so a restart mid-day still has a recent series.
const KEEP_HOURLY: u64 = 30;
/// One snapshot per day for the week the UI reports on.
const KEEP_DAYS: u64 = 8;

#[derive(Deserialize)]
struct Raw {
    #[serde(default)]
    markets: Vec<RawMarket>,
}

#[derive(Deserialize)]
struct RawMarket {
    league: String,
    market_pair: (String, String),
    #[serde(default)]
    volume_traded: BTreeMap<String, f64>,
    #[serde(default)]
    lowest_stock: BTreeMap<String, f64>,
    #[serde(default)]
    lowest_ratio: BTreeMap<String, f64>,
    #[serde(default)]
    highest_ratio: BTreeMap<String, f64>,
}

/// One market pair reduced to what a price needs: traded volume and the quoted ratio band.
#[derive(Serialize, Deserialize)]
pub struct Market {
    pub league: u16,
    pub a: String,
    pub b: String,
    pub va: f64,
    pub vb: f64,
    pub la: f64,
    pub lb: f64,
    pub ha: f64,
    pub hb: f64,
    /// Stock behind each side: how much of the pair can actually be filled.
    pub sa: f64,
    pub sb: f64,
}

#[derive(Serialize, Deserialize)]
pub struct Snapshot {
    pub epoch: u64,
    pub leagues: Vec<String>,
    pub markets: Vec<Market>,
}

fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn hour_floor(epoch: u64) -> u64 {
    epoch / 3600 * 3600
}

fn cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|err| format!("cache dir: {err}"))?
        .join("economy");
    std::fs::create_dir_all(&dir).map_err(|err| format!("cache dir {}: {err}", dir.display()))?;
    Ok(dir)
}

fn file(dir: &Path, epoch: u64) -> PathBuf {
    dir.join(format!("{epoch}.json.gz"))
}

fn reduce(raw: Raw) -> Snapshot {
    let mut leagues: Vec<String> = Vec::new();
    let mut markets = Vec::with_capacity(raw.markets.len());
    for market in raw.markets {
        let (a, b) = market.market_pair;
        let league = match leagues.iter().position(|id| *id == market.league) {
            Some(index) => index,
            None => {
                leagues.push(market.league.clone());
                leagues.len() - 1
            }
        };
        let get = |map: &BTreeMap<String, f64>, key: &str| map.get(key).copied().unwrap_or(0.0);
        markets.push(Market {
            league: league as u16,
            va: get(&market.volume_traded, &a),
            vb: get(&market.volume_traded, &b),
            la: get(&market.lowest_ratio, &a),
            lb: get(&market.lowest_ratio, &b),
            ha: get(&market.highest_ratio, &a),
            hb: get(&market.highest_ratio, &b),
            sa: get(&market.lowest_stock, &a),
            sb: get(&market.lowest_stock, &b),
            a,
            b,
        });
    }
    Snapshot {
        epoch: 0,
        leagues,
        markets,
    }
}

/// The newest hour the firehose actually serves, walking back a few hours from now.
async fn fetch_latest(client: &reqwest::Client) -> Result<Option<Snapshot>, String> {
    let now = hour_floor(now_epoch());
    // The current hour is usually still being published, so start at the previous full hour.
    for back in 1..=4u64 {
        let epoch = now - back * 3600;
        match fetch(client, epoch).await? {
            Some(mut snapshot) => {
                snapshot.epoch = epoch;
                return Ok(Some(snapshot));
            }
            None => continue,
        }
    }
    Ok(None)
}

async fn fetch(client: &reqwest::Client, epoch: u64) -> Result<Option<Snapshot>, String> {
    let res = client
        .get(format!("{FIREHOSE}/{epoch}"))
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .send()
        .await
        .map_err(|err| format!("firehose {epoch}: {err}"))?;
    if res.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !res.status().is_success() {
        return Err(format!("firehose {epoch}: HTTP {}", res.status()));
    }
    // `.json()` needs reqwest's `json` feature, which the plugin does not enable.
    let text = res
        .text()
        .await
        .map_err(|err| format!("firehose {epoch}: {err}"))?;
    let raw: Raw = serde_json::from_str(&text).map_err(|err| format!("firehose {epoch}: {err}"))?;
    let mut snapshot = reduce(raw);
    snapshot.epoch = epoch;
    Ok(Some(snapshot))
}

fn read(dir: &Path, epoch: u64) -> Result<Option<Snapshot>, String> {
    let path = file(dir, epoch);
    if !path.is_file() {
        return Ok(None);
    }
    let mut text = String::new();
    GzDecoder::new(
        std::fs::File::open(&path).map_err(|err| format!("read {}: {err}", path.display()))?,
    )
    .read_to_string(&mut text)
    .map_err(|err| format!("read {}: {err}", path.display()))?;
    serde_json::from_str(&text)
        .map(Some)
        .map_err(|err| format!("parse {}: {err}", path.display()))
}

fn write(dir: &Path, snapshot: &Snapshot) -> Result<(), String> {
    let path = file(dir, snapshot.epoch);
    let json = serde_json::to_vec(snapshot).map_err(|err| format!("encode: {err}"))?;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    encoder
        .write_all(&json)
        .map_err(|err| format!("compress: {err}"))?;
    let bytes = encoder.finish().map_err(|err| format!("compress: {err}"))?;
    // Write beside the target and rename, so a half-written snapshot is never read as one.
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|err| format!("write {}: {err}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|err| format!("rename {}: {err}", path.display()))
}

/// Snapshot epochs on disk, newest first.
fn stored(dir: &Path) -> Vec<u64> {
    let mut epochs: Vec<u64> = std::fs::read_dir(dir)
        .map(|dir| {
            dir.filter_map(Result::ok)
                .filter_map(|entry| {
                    let name = entry.file_name().to_string_lossy().to_string();
                    name.strip_suffix(".json.gz")?.parse().ok()
                })
                .collect()
        })
        .unwrap_or_default();
    epochs.sort_unstable_by(|a, b| b.cmp(a));
    epochs
}

/// Keep a month of hourly history at most, then one snapshot per day.
fn prune(dir: &Path, newest: u64) {
    let same_hour = newest % 86_400;
    for epoch in stored(dir) {
        let recent = epoch + KEEP_HOURLY * 3600 >= newest;
        let daily = epoch % 86_400 == same_hour && epoch + KEEP_DAYS * 86_400 >= newest;
        if !recent && !daily {
            let _ = std::fs::remove_file(file(dir, epoch));
        }
    }
}

/// One pass: make sure today's snapshot exists, then fill in any missing daily backfill.
async fn refresh(app: &AppHandle, client: &reqwest::Client) -> Result<usize, String> {
    let dir = cache_dir(app)?;
    let mut written = 0;

    let latest = match fetch_latest(client).await? {
        Some(snapshot) => snapshot,
        None => return Ok(0),
    };
    if read(&dir, latest.epoch)?.is_none() {
        write(&dir, &latest)?;
        written += 1;
    }

    // 7-day change needs one point per day: ask the same hour of earlier days, cold start only.
    let mut have_daily = 0;
    for back in 1..=KEEP_DAYS {
        let epoch = latest.epoch - back * 86_400;
        if read(&dir, epoch)?.is_some() {
            have_daily += 1;
        }
    }
    if have_daily < KEEP_DAYS - 1 {
        for back in 1..=KEEP_DAYS {
            let epoch = latest.epoch - back * 86_400;
            if read(&dir, epoch)?.is_some() {
                continue;
            }
            if let Some(snapshot) = fetch(client, epoch).await? {
                write(&dir, &snapshot)?;
                written += 1;
            }
        }
    }

    prune(&dir, latest.epoch);
    Ok(written)
}

/// rePoe's base item dump, keyed by the metadata path the firehose uses: the only public map
/// from those paths to display names. GGG's `data/static` has names and icons but no paths.
const ITEMS: &str = "https://repoe-fork.github.io/poe2/base_items.json";

#[derive(Deserialize, Debug)]
struct Item {
    name: String,
}

/// Firehose path to display name, for naming markets. Cached for a day, a new league adds items.
fn names(app: &AppHandle) -> Result<BTreeMap<String, String>, String> {
    let path = cache_dir(app)?.join("names.json.gz");
    if path.is_file() {
        let age = std::fs::metadata(&path)
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|at| SystemTime::now().duration_since(at).ok())
            .map(|age| age.as_secs())
            .unwrap_or(u64::MAX);
        if age < 86_400 {
            let mut text = String::new();
            GzDecoder::new(
                std::fs::File::open(&path)
                    .map_err(|err| format!("read {}: {err}", path.display()))?,
            )
            .read_to_string(&mut text)
            .map_err(|err| format!("read {}: {err}", path.display()))?;
            return serde_json::from_str(&text)
                .map_err(|err| format!("parse {}: {err}", path.display()));
        }
    }
    let client = client()?;
    let res = tauri::async_runtime::block_on(async {
        client
            .get(ITEMS)
            .header(reqwest::header::USER_AGENT, USER_AGENT)
            .send()
            .await
    })
    .map_err(|err| format!("items: {err}"))?;
    if !res.status().is_success() {
        return Err(format!("items: HTTP {}", res.status()));
    }
    let text = tauri::async_runtime::block_on(res.text()).map_err(|err| format!("items: {err}"))?;
    let items: BTreeMap<String, Item> =
        serde_json::from_str(&text).map_err(|err| format!("items: {err}"))?;
    // Every base item, not just currency: market paths are whatever GGG's feed names, and a
    // missing name is worse than 100 KB of names nobody reads.
    let map: BTreeMap<String, String> = items
        .into_iter()
        .map(|(path, item)| (path, item.name))
        .collect();
    let json = serde_json::to_vec(&map).map_err(|err| format!("encode: {err}"))?;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    encoder
        .write_all(&json)
        .map_err(|err| format!("compress: {err}"))?;
    std::fs::write(
        &path,
        encoder.finish().map_err(|err| format!("compress: {err}"))?,
    )
    .map_err(|err| format!("write {}: {err}", path.display()))?;
    Ok(map)
}

#[tauri::command]
pub fn economy_names(app: AppHandle) -> Result<BTreeMap<String, String>, String> {
    names(&app)
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|err| format!("no HTTP client: {err}"))
}

/// A thread, not an async task: tokio's `time` feature is off through Tauri.
fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let client = match client() {
            Ok(client) => client,
            Err(err) => {
                eprintln!("economy: {err}");
                return;
            }
        };
        loop {
            if let Err(err) = tauri::async_runtime::block_on(refresh(&app, &client)) {
                // Offline or a GGG hiccup, keep the cache and retry next hour.
                eprintln!("economy: {err}");
            }
            let now = now_epoch();
            // The hour just ended is published a few minutes in.
            let wait = (hour_floor(now) + 3600 + 300).saturating_sub(now);
            std::thread::sleep(Duration::from_secs(wait));
        }
    });
}

#[tauri::command]
pub async fn economy_refresh(app: AppHandle) -> Result<(), String> {
    refresh(&app, &client()?).await.map(|_| ())
}

/// Cached snapshots for one league, newest first: the current hour plus one per day.
#[tauri::command]
pub fn economy_snapshots(app: AppHandle, league: String) -> Result<Vec<Snapshot>, String> {
    let dir = cache_dir(&app)?;
    let mut out = Vec::new();
    for epoch in stored(&dir) {
        if let Some(mut snapshot) = read(&dir, epoch)? {
            // Leagues are a per-snapshot index, find ours before dropping the others.
            let index = snapshot.leagues.iter().position(|id| *id == league);
            snapshot
                .markets
                .retain(|market| Some(market.league as usize) == index);
            if !snapshot.markets.is_empty() {
                out.push(snapshot);
            }
        }
    }
    Ok(out)
}

pub fn setup(app: &AppHandle) {
    spawn(app.clone());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reduces_markets_and_indexes_leagues_once() {
        let raw: Raw = serde_json::from_str(
            r#"{"next_change_id":1,"markets":[
              {"league":"L","market_pair":["A","B"],
               "volume_traded":{"A":10,"B":40},"lowest_stock":{"A":5,"B":7},
               "lowest_ratio":{"A":1,"B":4},"highest_ratio":{"A":1,"B":5}},
              {"league":"L","market_pair":["A","C"],
               "volume_traded":{"A":0,"C":99},"lowest_stock":{},
               "lowest_ratio":{},"highest_ratio":{}}]}"#,
        )
        .unwrap();
        let snapshot = reduce(raw);
        assert_eq!(snapshot.leagues, vec!["L".to_string()]);
        assert_eq!(snapshot.markets.len(), 2);
        let first = &snapshot.markets[0];
        assert_eq!((first.va, first.vb), (10.0, 40.0));
        assert_eq!((first.lb, first.hb), (4.0, 5.0));
        assert_eq!((first.sa, first.sb), (5.0, 7.0));
        // A market with no ratio or stock still round-trips as zeros: zero means "not quoted",
        // and dropping it would lose the volume the caller might want.
        assert_eq!(snapshot.markets[1].league, 0);
    }

    #[test]
    fn snapshot_round_trips_through_gzip() {
        let dir = std::env::temp_dir().join(format!("exiletools-economy-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let snapshot = Snapshot {
            epoch: 1_700_000_000,
            leagues: vec!["Forbidden Rites".into()],
            markets: vec![Market {
                league: 0,
                a: "A".into(),
                b: "B".into(),
                va: 1.0,
                vb: 2.0,
                la: 0.0,
                lb: 0.0,
                ha: 0.0,
                hb: 0.0,
                sa: 3.0,
                sb: 4.0,
            }],
        };
        write(&dir, &snapshot).unwrap();
        let back = read(&dir, snapshot.epoch).unwrap().unwrap();
        assert_eq!(back.epoch, snapshot.epoch);
        assert_eq!(back.markets.len(), 1);
        assert_eq!(back.markets[0].sb, 4.0);

        let kept = stored(&dir);
        assert_eq!(kept, vec![snapshot.epoch]);
        // The same time of day 8 days out is kept as the daily point. A day later it is old.
        prune(&dir, snapshot.epoch + KEEP_DAYS * 86_400);
        assert_eq!(stored(&dir), vec![snapshot.epoch]);
        prune(&dir, snapshot.epoch + (KEEP_DAYS + 1) * 86_400);
        assert!(stored(&dir).is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
