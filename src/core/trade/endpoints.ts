/** GGG trade API endpoints, verified live 2026-11-25. Data is fetched at runtime since leagues
 * and stat ids drift. Lives here, not in core/data, which is game data and knows no hostname. */

/** PoE 2 only, trade2 has no console realms and no `pc`. */
export const REALM = "poe2";

export type Lang = "en" | "pt" | "de" | "fr" | "es" | "ko" | "ru" | "ja";

const HOSTS: Record<Lang, string> = {
  en: "https://www.pathofexile.com",
  pt: "https://br.pathofexile.com",
  de: "https://de.pathofexile.com",
  fr: "https://fr.pathofexile.com",
  es: "https://es.pathofexile.com",
  ru: "https://ru.pathofexile.com",
  ja: "https://jp.pathofexile.com",
  ko: "https://poe.kakaogames.com",
};

export interface TradeContext {
  lang: Lang;
}

function base(ctx: TradeContext): string {
  return `${HOSTS[ctx.lang]}/api/trade2`;
}

export function staticDataUrl(
  ctx: TradeContext,
  kind: "static" | "items" | "stats" | "leagues",
): string {
  return `${base(ctx)}/data/${kind}`;
}

export function searchUrl(ctx: TradeContext, league: string): string {
  return `${base(ctx)}/search/${REALM}/${encodeURIComponent(league)}`;
}

export function fetchUrl(ctx: TradeContext, ids: readonly string[], queryId: string): string {
  return `${base(ctx)}/fetch/${ids.join(",")}?query=${encodeURIComponent(queryId)}`;
}

/** A relative `/gen/image/...` path in static data, i.e. currency icons. */
export function assetUrl(ctx: TradeContext, path: string): string {
  return path.startsWith("http") ? path : `${HOSTS[ctx.lang]}${path}`;
}

export function exchangeUrl(ctx: TradeContext, league: string): string {
  return `${base(ctx)}/exchange/${REALM}/${encodeURIComponent(league)}`;
}

/** The trade site's page for one search. */
export function searchPageUrl(ctx: TradeContext, league: string, id: string): string {
  return `${HOSTS[ctx.lang]}/trade2/search/${REALM}/${encodeURIComponent(league)}/${encodeURIComponent(id)}`;
}
