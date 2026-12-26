/**
 * The browser build's backend: GGG's exchange feed sends no CORS headers, so a page cannot read it.
 * This caches the hourly document in KV and serves it.
 *
 * Nothing here parses the feed: a 2000-market hour is ~4 ms of `JSON.parse` against the free plan's
 * 10 ms of CPU, so the body is stored and served as text and the page reduces it.
 */

export interface Env {
  SNAPSHOTS: KVNamespace;
  /** `https://web.poecdn.com/api/currency-exchange/poe2`, overridable for tests. */
  FEED?: string;
}

/** Hours kept for the week change and the trend chart. */
const KEEP = 200;

const CORS = { "access-control-allow-origin": "*" };

const json = (body: unknown, status = 200, cache = "public, max-age=600"): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": cache, ...CORS },
  });

/** The feed's own text, so the page reduces it. Past hours never change. */
const feed = (text: string, epoch: number, cache = "public, max-age=600"): Response =>
  new Response(text, {
    headers: {
      "content-type": "application/json",
      "cache-control": cache,
      "x-snapshot-epoch": String(epoch),
      ...CORS,
    },
  });

const hourOf = (at: number): number => Math.floor(at / 3_600_000) * 3600;

const epochsOf = async (env: Env): Promise<number[]> => {
  const listed = await env.SNAPSHOTS.list({ prefix: "hour:", limit: 1000 });
  return listed.keys.map((key) => Number(key.name.slice(5))).toSorted((a, b) => b - a);
};

async function refresh(env: Env, now = Date.now()): Promise<void> {
  const url = env.FEED ?? "https://web.poecdn.com/api/currency-exchange/poe2";
  // The current hour is published a few minutes late, so ask for the last full ones.
  for (const back of [1, 2, 3]) {
    const epoch = hourOf(now) - back * 3600;
    const res = await fetch(`${url}/${epoch}`, {
      headers: { "user-agent": "OAuth exiletools/1.0.1 (contact: github.com/crimesh/exiletools)" },
    });
    if (res.status === 404) continue;
    if (!res.ok) throw new Error(`feed ${epoch}: HTTP ${res.status}`);
    // An hour with no trades is a valid answer and still worth storing: it dates the series.
    await env.SNAPSHOTS.put(`hour:${epoch}`, await res.text());
    const old = (await epochsOf(env)).filter((old) => old < epoch - KEEP * 3600);
    await Promise.all(old.map((old) => env.SNAPSHOTS.delete(`hour:${old}`)));
    return;
  }
}

/** The newest stored hour, exactly as the feed wrote it. */
async function latest(env: Env): Promise<Response> {
  const newest = (await epochsOf(env))[0];
  if (newest === undefined) return json({ error: "no snapshot yet" }, 503);
  const text = await env.SNAPSHOTS.get(`hour:${newest}`);
  if (text === null) return json({ error: "no snapshot yet" }, 503);
  return feed(text, newest);
}

/** One stored hour. Past hours never change, so a browser fetches each one only once. */
async function one(epoch: number, env: Env): Promise<Response> {
  const text = await env.SNAPSHOTS.get(`hour:${epoch}`);
  if (text === null) return json({ error: "no such hour" }, 404, "no-store");
  return feed(text, epoch, "public, max-age=31536000, immutable");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (pathname === "/economy") return latest(env);
    if (pathname === "/economy/hours") return json(await epochsOf(env));
    const hour = /^\/economy\/(\d{10})$/.exec(pathname);
    if (hour !== null) return one(Number(hour[1]), env);

    return json({ error: "not found" }, 404, "no-store");
  },

  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await refresh(env);
  },
};
