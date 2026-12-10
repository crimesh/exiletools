import { describe, expect, it } from "vite-plus/test";
import { RateLimiter, TRADE_LIMITS } from "../ratelimit";

/** Controllable clock so the tests do not sleep. */
function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe("RateLimiter.state", () => {
  it("reports what each window has left, tightest limited first", async () => {
    const c = clock();
    const limiter = new RateLimiter(
      [
        { count: 3, seconds: 10 },
        { count: 10, seconds: 60 },
      ],
      c.now,
    );
    expect(limiter.state()).toEqual([
      { limit: { count: 3, seconds: 10 }, left: 3, resetMs: 0 },
      { limit: { count: 10, seconds: 60 }, left: 10, resetMs: 0 },
    ]);
    await limiter.acquire();
    await limiter.acquire();
    const [tight] = limiter.state();
    expect(tight?.left).toBe(1);
    // Under the limit nothing is waiting.
    expect(tight?.resetMs).toBe(0);
  });

  it("counts down the oldest hit in a full window, and reading it is not a hit", async () => {
    const c = clock();
    const limiter = new RateLimiter([{ count: 2, seconds: 4 }], c.now);
    await limiter.acquire();
    c.advance(1000);
    await limiter.acquire();
    const [full] = limiter.state();
    expect(full).toEqual({ limit: { count: 2, seconds: 4 }, left: 0, resetMs: 3000 });
    // Polling the budget must not consume it.
    limiter.state();
    expect(limiter.state()[0]?.left).toBe(0);
    // The second hit is 3 s younger, so the window is still not empty.
    c.advance(3000);
    expect(limiter.state()[0]).toMatchObject({ left: 1, resetMs: 0 });
    c.advance(1000);
    expect(limiter.state()[0]).toMatchObject({ left: 2, resetMs: 0 });
  });
});

describe("RateLimiter", () => {
  it("allows requests up to the tightest window, then waits", async () => {
    const c = clock();
    const limiter = new RateLimiter(TRADE_LIMITS, c.now);
    const burst = TRADE_LIMITS[0]!.count; // 5 per 10 s for the search policy
    for (let i = 0; i < burst; i++) {
      expect(limiter.delayMs()).toBe(0);
      await limiter.acquire();
    }
    expect(limiter.delayMs()).toBeGreaterThan(0);
  });

  it("waits out the tightest window then allows more", async () => {
    const c = clock();
    const limiter = new RateLimiter([{ count: 2, seconds: 4 }], c.now);
    await limiter.acquire();
    await limiter.acquire();
    expect(limiter.delayMs()).toBe(4001);
    c.advance(4001);
    expect(limiter.delayMs()).toBe(0);
    await limiter.acquire();
  });

  it("refuses a long ban instead of sleeping the click out", async () => {
    // A real 429 during development carried `retry-after: 1061`. Sleeping that out left both
    // price-check windows spinning with nothing on screen to explain why.
    const c = clock();
    const limiter = new RateLimiter(TRADE_LIMITS, c.now);
    limiter.penalize(1061);
    await expect(limiter.acquire()).rejects.toThrow(/retry in 18m/);
  });

  it("still waits out a short penalty, which is a queue and not a ban", () => {
    const c = clock();
    const limiter = new RateLimiter(TRADE_LIMITS, c.now);
    limiter.penalize(60);
    expect(limiter.delayMs()).toBe(60_000);
  });

  it("blocks for Retry-After after a 429", () => {
    const c = clock();
    const limiter = new RateLimiter(TRADE_LIMITS, c.now);
    limiter.penalize(60);
    expect(limiter.delayMs()).toBe(60_000);
    c.advance(60_000);
    expect(limiter.delayMs()).toBe(0);
  });

  it("reads the server state header as hits, not as the policy", () => {
    const c = clock();
    const limiter = new RateLimiter(TRADE_LIMITS, c.now);
    // Real state header (2026-11-25): 1 hit in the 10s window, 1 in 60s, 2 in 300s, 2 in 6h.
    limiter.observeHeader("1:10:0,1:60:0,2:300:0,2:21600:0");
    expect(limiter.delayMs()).toBe(0); // 1/5 hits: still room, no penalty
  });

  it("honours the penalty field of the state header", () => {
    const c = clock();
    const limiter = new RateLimiter(TRADE_LIMITS, c.now);
    limiter.observeHeader("5:10:42,15:60:0,30:300:0,600:21600:0");
    expect(limiter.delayMs()).toBe(42_000);
  });

  it("uses the search policy by default, because it is the tighter one", () => {
    // A price check is one search plus one fetch. Windows sized for the 12/4s fetch policy
    // earned two 300 s bans during development.
    expect(TRADE_LIMITS[0]).toEqual({ count: 5, seconds: 10 });
    const seconds = TRADE_LIMITS.map((w) => w.seconds);
    expect(seconds).toEqual(seconds.toSorted((a, b) => a - b));
  });

  it("ignores a malformed header instead of throwing", () => {
    const limiter = new RateLimiter(TRADE_LIMITS, clock().now);
    expect(() => limiter.observeHeader("garbage")).not.toThrow();
    expect(() => limiter.observeHeader(null)).not.toThrow();
    expect(() => limiter.observeHeader("")).not.toThrow();
  });
});
