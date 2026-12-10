/** PoB resolves `Allocates <notable>` on the amulet itself, so anointing rewrites that line.
 *  One anoint per amulet, so the old line is dropped rather than stacked. */
export function withAnoint(text: string, notable: string): string {
  const body = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !line.startsWith("Allocates "))
    .join("\n")
    .trimEnd();
  return `${body}\nAllocates ${notable}\n`;
}
