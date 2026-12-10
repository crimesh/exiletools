//! Trade API budget shared by every window: GGG's limits are per IP, not per webview.

use std::ops::Range;
use std::sync::Mutex;

/// Hit timestamps per policy, and the window a 429 closed.
#[derive(Default)]
pub struct Budget {
    hits: Mutex<Vec<(String, Vec<u64>)>>,
    blocked_until: Mutex<u64>,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl Budget {
    fn hits_for(&self, policy: &str) -> Vec<u64> {
        let hits = self.hits.lock().expect("budget lock");
        hits.iter()
            .find(|(name, _)| name == policy)
            .map(|(_, times)| times.clone())
            .unwrap_or_default()
    }

    fn set_hits(&self, policy: &str, times: Vec<u64>) {
        let mut hits = self.hits.lock().expect("budget lock");
        match hits.iter_mut().find(|(name, _)| name == policy) {
            Some((_, slot)) => *slot = times,
            None => hits.push((policy.to_string(), times)),
        }
    }

    /// Records a hit, returning the ms to wait first. Atomic: two webviews cannot both take a slot.
    pub fn take(&self, policy: &str, windows: &[Range<u64>]) -> u64 {
        let now = now_ms();
        let blocked = self.blocked_ms();
        if blocked > 0 {
            return blocked;
        }

        let mut times = self.hits_for(policy);
        let mut wait = 0;
        for window in windows {
            let span_ms = window.end.saturating_mul(1000);
            let start = now.saturating_sub(span_ms);
            times.retain(|t| *t > start);
            if times.len() as u64 >= window.start {
                // A slot frees when the oldest hit ages out.
                let oldest = *times.first().unwrap_or(&now);
                wait = wait.max((oldest + span_ms).saturating_sub(now).saturating_add(1));
            }
        }
        if wait > 0 {
            self.set_hits(policy, times);
            return wait;
        }
        times.push(now);
        self.set_hits(policy, times);
        0
    }

    fn penalize(&self, seconds: u64) {
        let until = now_ms().saturating_add(seconds.saturating_mul(1000));
        let mut blocked = self.blocked_until.lock().expect("budget lock");
        *blocked = (*blocked).max(until);
    }

    /// Milliseconds left on a penalty, 0 when the trade api is open.
    fn blocked_ms(&self) -> u64 {
        let blocked = *self.blocked_until.lock().expect("budget lock");
        blocked.saturating_sub(now_ms())
    }
}

/// A request may proceed: `wait` is 0 and the hit has been counted.
#[tauri::command]
pub fn budget_take(
    budget: tauri::State<'_, Budget>,
    policy: String,
    windows: Vec<Vec<u64>>,
) -> Result<u64, String> {
    let ranges: Vec<Range<u64>> = windows
        .iter()
        .filter_map(|pair| match pair.as_slice() {
            [count, seconds] => Some(*count..*seconds),
            _ => None,
        })
        .collect();
    Ok(budget.take(&policy, &ranges))
}

/// A 429: nothing may be sent until the penalty expires.
#[tauri::command]
pub fn budget_penalize(budget: tauri::State<'_, Budget>, seconds: u64) {
    budget.penalize(seconds);
}

/// Every recorded hit, per policy. The UI shows what is left from these shared counts.
#[tauri::command]
pub fn budget_snapshot(budget: tauri::State<'_, Budget>) -> std::collections::HashMap<String, Vec<u64>> {
    let hits = budget.hits.lock().expect("budget lock");
    hits.iter().map(|(name, times)| (name.clone(), times.clone())).collect()
}

#[cfg(test)]
mod test {
    use super::*;

    fn windows() -> Vec<Range<u64>> {
        vec![2..10, 10..60]
    }

    #[test]
    fn counts_hits_and_refuses_past_the_tightest_window() {
        let budget = Budget::default();
        assert_eq!(budget.take("search", &windows()), 0);
        assert_eq!(budget.take("search", &windows()), 0);
        // Two per ten seconds: the third waits for the first to age out.
        assert!(budget.take("search", &windows()) > 0);
    }

    #[test]
    fn policies_do_not_share_a_window() {
        let budget = Budget::default();
        assert_eq!(budget.take("search", &windows()), 0);
        assert_eq!(budget.take("search", &windows()), 0);
        // Fetch has its own budget: a spent search allowance is not a spent fetch one.
        assert_eq!(budget.take("fetch", &windows()), 0);
    }

    #[test]
    fn a_penalty_blocks_every_policy() {
        let budget = Budget::default();
        budget.penalize(30);
        assert!(budget.blocked_ms() > 29_000);
        assert!(budget.take("search", &windows()) > 0);
        assert!(budget.take("fetch", &windows()) > 0);
    }

}
