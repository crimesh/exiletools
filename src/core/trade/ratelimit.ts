/** Per-IP limits from `x-rate-limit-ip` (2026-11-25), search 5/10s, 15/60s, 30/300s, 600/6h and
 * fetch 12/4s, 16/12s, 50/300s, 1000/6h. `observeHeader` re-syncs from every response, since a
 * stale constant is how two 300s bans happened. */

/** One advertised limit and how much of it is left. */
export interface WindowState {
  limit: LimitWindow;
  /** Requests still allowed in the window as of `now`. */
  left: number;
  /** Milliseconds until the window frees one more slot. 0 = now. */
  resetMs: number;
}

/** What the client needs. Tests fake this. */
export interface Limiter {
  acquire(): Promise<void>;
  /** Absent unless the counts live outside this webview. */
  snapshot?(): Promise<Record<string, number[]>>;
  adopt?(times: readonly number[]): void;
  delayMs(): number;
  penalize(retryAfterSeconds: number): void;
  observeHeader(header: string | null): void;
  /** Absent on fakes that do not track anything. */
  state?(): readonly WindowState[];
}

export interface LimitWindow {
  count: number;
  seconds: number;
}

/** A wait past this is a ban, not a queue. Sleeping a few seconds is fine, a long penalty
 * just looks hung, so it is reported instead. */
export const MAX_WAIT_MS = 60_000;

/** The same coarsening the budget shows, so the message and the counter agree. */
function readable(ms: number): string {
  if (ms < 60_000) return `${Math.ceil(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.ceil(ms / 60_000)}m`;
  return `${Math.ceil(ms / 3_600_000)}h`;
}

/** Tightest first. */
export const TRADE_LIMITS: readonly LimitWindow[] = [
  { count: 5, seconds: 10 },
  { count: 15, seconds: 60 },
  { count: 30, seconds: 300 },
  { count: 600, seconds: 6 * 3600 },
];

/** Fetch policy. A price check does one search plus one fetch per 10 ids. */
export const FETCH_LIMITS: readonly LimitWindow[] = [
  { count: 12, seconds: 4 },
  { count: 16, seconds: 12 },
  { count: 50, seconds: 300 },
  { count: 1000, seconds: 6 * 3600 },
];

/** Where the counts live. The overlay is a second webview in the same process, so a local limiter
 * would be a second budget on one IP. `shared` keeps the counts in Rust instead. */
export interface Store {
  /** Records a hit. Resolves with the milliseconds to wait first, or the hit when 0. */
  take(policy: string, windows: readonly LimitWindow[]): Promise<number>;
  penalize(seconds: number): void;
  /** Every hit in the shared counts, so a per-window display does not claim a full budget. */
  snapshot(): Promise<Record<string, number[]>>;
}

export class RateLimiter implements Limiter {
  private readonly windows: Array<{ limit: LimitWindow; hits: number[] }>;
  private blockedUntil = 0;

  constructor(
    private readonly limits: readonly LimitWindow[] = TRADE_LIMITS,
    private readonly now: () => number = Date.now,
    /** Absent: count in this webview. */
    private readonly store?: Store,
    /** Names the policy in the shared store, so searches and fetches keep separate budgets. */
    policy = "search",
  ) {
    this.policy = policy;
    this.windows = limits.map((limit) => ({ limit, hits: [] }));
  }

  private readonly policy: string;

  /** Milliseconds to wait before the next request may be sent. 0 = go now. */
  delayMs(): number {
    const now = this.now();
    if (now < this.blockedUntil) return this.blockedUntil - now;

    let wait = 0;
    for (const { limit, hits } of this.windows) {
      const windowStart = now - limit.seconds * 1000;
      const inWindow = hits.filter((t) => t > windowStart);
      hits.length = 0;
      hits.push(...inWindow);
      if (inWindow.length >= limit.count) {
        const oldest = inWindow[0] as number;
        wait = Math.max(wait, oldest + limit.seconds * 1000 - now + 1);
      }
    }
    return wait;
  }

  /** Replaces the local counters with the shared ones. Display only, `acquire` asks the store. */
  adopt(times: readonly number[]): void {
    for (const window of this.windows) {
      window.hits.length = 0;
      window.hits.push(...times);
    }
  }

  /** Remaining budget, tightest window first. Read only, so it never counts as a hit. */
  state(): WindowState[] {
    const now = this.now();
    return this.windows.map(({ limit, hits }) => {
      const windowStart = now - limit.seconds * 1000;
      const inWindow = hits.filter((t) => t > windowStart);
      const oldest = inWindow[0];
      return {
        limit,
        left: Math.max(0, limit.count - inWindow.length),
        // A window frees a slot when its oldest hit expires, not when it empties.
        resetMs:
          inWindow.length >= limit.count && oldest !== undefined
            ? Math.max(0, oldest + limit.seconds * 1000 - now)
            : 0,
      };
    });
  }

  /** Call this immediately before issuing a request. Applies a pre-sleep if needed. */
  async acquire(): Promise<void> {
    if (this.store !== undefined) {
      // The store decides and records in one step, so two windows cannot both take the last slot.
      // Its answer is authoritative, local counters would disagree.
      for (;;) {
        const delay = await this.store.take(this.policy, this.limits);
        if (delay <= 0) return;
        // Same rule as below: a short wait is a queue, a long one is a ban worth reporting.
        if (delay > MAX_WAIT_MS)
          throw new Error(`trade api is rate limiting us: retry in ${readable(delay)}`);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    for (;;) {
      const delay = this.delayMs();
      if (delay <= 0) break;
      // A 429 penalty can be half an hour. Hanging the search says nothing, the error says when.
      if (delay > MAX_WAIT_MS)
        throw new Error(`trade api is rate limiting us: retry in ${readable(delay)}`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    const now = this.now();
    for (const window of this.windows) window.hits.push(now);
  }

  /** 429 handling: block everything until the server says we may retry. */
  penalize(retryAfterSeconds: number): void {
    this.blockedUntil = this.now() + Math.max(0, retryAfterSeconds) * 1000;
    this.store?.penalize(Math.max(0, retryAfterSeconds));
  }

  /** Re-sync from `x-rate-limit-ip-state`, "1:10:0,1:60:0,2:21600:0" being
   * `hits:windowSeconds:penaltySecondsLeft` in limit order. Not `x-rate-limit-ip`: that one is
   * the policy, and its first field as a hit count parks the limiter for the largest window. */
  observeHeader(header: string | null): void {
    if (!header) return;
    const now = this.now();
    const parts = header.split(",").map((part) => part.split(":").map(Number));
    for (const [index, part] of parts.entries()) {
      const target = this.windows[index];
      if (!target || !part || part.length < 3) continue;
      const [hits = 0, seconds = 0, penalty = 0] = part;
      if (seconds !== target.limit.seconds) continue; // another policy or window order
      // Hits we cannot timestamp count as just-now, so we may wait slightly longer, never shorter.
      target.hits.length = 0;
      for (let i = 0; i < hits; i++) target.hits.push(now);
      if (penalty > 0) this.blockedUntil = Math.max(this.blockedUntil, now + penalty * 1000);
    }
  }
}
