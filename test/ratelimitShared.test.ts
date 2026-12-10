import { describe, expect, it } from "vite-plus/test";
import { FETCH_LIMITS, RateLimiter, TRADE_LIMITS, type Store } from "../src/core/trade";

/** A stand-in for the Rust budget: same policy semantics, kept in one object. */
function sharedStore(): { store: Store; hits: Record<string, number[]> } {
  const hits: Record<string, number[]> = {};
  return {
    hits,
    store: {
      take: async (policy, windows) => {
        const now = Date.now();
        const times = (hits[policy] ??= []);
        let wait = 0;
        for (const window of windows) {
          const start = now - window.seconds * 1000;
          for (let i = times.length - 1; i >= 0; i--)
            if ((times[i] as number) <= start) times.splice(i, 1);
          if (times.length >= window.count) {
            wait = Math.max(wait, (times[0] as number) + window.seconds * 1000 - now + 1);
          }
        }
        if (wait > 0) return wait;
        times.push(now);
        return 0;
      },
      penalize: (seconds) => {
        const until = Date.now() + seconds * 1000;
        for (const key of Object.keys(hits))
          hits[key] = Array.from({ length: 99 }, () => until - 1);
      },
      snapshot: async () => hits,
    },
  };
}

describe("a limiter backed by the shared store", () => {
  it("records its hits where the other window can see them", async () => {
    const { store, hits } = sharedStore();
    const limiter = new RateLimiter(TRADE_LIMITS, Date.now, store, "search");
    await limiter.acquire();
    await limiter.acquire();
    expect(hits.search).toHaveLength(2);
  });

  it("shares one allowance between two limiters, the overlay's case", async () => {
    const { store } = sharedStore();
    // A one-second window keeps the test quick. The counting is what is under test.
    const limits = [{ count: 2, seconds: 1 }];
    // One store, two limiters: what two webviews on one IP are.
    const main = new RateLimiter(limits, Date.now, store, "search");
    const overlay = new RateLimiter(limits, Date.now, store, "search");
    await main.acquire();
    await overlay.acquire();
    const started = Date.now();
    // Two per second is the whole IP's allowance, not each window's, so this one queues.
    await main.acquire();
    expect(Date.now() - started).toBeGreaterThan(800);
  });

  it("keeps searches and fetches on separate budgets", async () => {
    const { store, hits } = sharedStore();
    const search = new RateLimiter(TRADE_LIMITS, Date.now, store, "search");
    const fetch = new RateLimiter(FETCH_LIMITS, Date.now, store, "fetch");
    for (let i = 0; i < 5; i++) await search.acquire();
    // The search budget is spent. The fetch one is untouched.
    await fetch.acquire();
    expect(hits.search).toHaveLength(5);
    expect(hits.fetch).toHaveLength(1);
  });

  it("does not sleep out a penalty, it says how long", async () => {
    const { store } = sharedStore();
    const limiter = new RateLimiter(TRADE_LIMITS, Date.now, store, "search");
    await limiter.acquire();
    limiter.penalize(1800);
    await expect(limiter.acquire()).rejects.toThrow(/retry in/);
  });
});
