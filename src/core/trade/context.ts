import type { Lang, TradeContext } from "./endpoints";

export function defaultContext(lang: Lang = "en"): TradeContext {
  return { lang };
}
