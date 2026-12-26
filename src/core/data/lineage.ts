import icons from "./lineage.json";

/** Icons for the gems the trade site's static listing lacks; `pnpm lineage` fills the map. */
const CDN = "https://web.poecdn.com";

export function lineageIcon(name: string): string | undefined {
  const path = (icons as Record<string, string>)[name];
  return path === undefined ? undefined : `${CDN}${path}`;
}
