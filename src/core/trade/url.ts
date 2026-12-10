import type { TradeQuery } from "./query";

/** `/trade2/search/poe2/<league>/<id>` on any language host. */
const PATH = /\/trade2\/search\/poe2\/([^/?#]+)\/([^/?#]+)/;

export interface SearchUrlTarget {
  league: string;
  id: string;
}

export function searchUrlTarget(text: string): SearchUrlTarget | undefined {
  const match = PATH.exec(text);
  const league = match?.[1];
  const id = match?.[2];
  return league === undefined || id === undefined
    ? undefined
    : { league: decodeURIComponent(league), id };
}

/** The id in a trade search URL is the whole query, gzipped and base64url'd. Decoding it locally
 * costs no rate-limit slot, and GET /api/trade2/search/<id> answers 404. */
export async function decodeSearchId(id: string): Promise<TradeQuery["query"]> {
  const base64 = id.replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text()) as TradeQuery["query"];
}

/** A pasted trade site URL → its league and the search body to POST. */
export async function parseSearchUrl(text: string): Promise<{ league: string; query: TradeQuery }> {
  const target = searchUrlTarget(text);
  if (target === undefined)
    throw new Error("not a trade2 search URL, expected /trade2/search/poe2/<league>/<id>");
  return {
    league: target.league,
    query: { query: await decodeSearchId(target.id), sort: { price: "asc" } },
  };
}
