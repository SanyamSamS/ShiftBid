// Pure bidding rules, shared by the server and the screens.

export type LineForRules = { qual: string | null; areas: string[] };
export type BidderForRules = { quals: string[]; restrictions: string[] };

/** Area codes carry a group prefix ("1HBS", "3DOM-CEN"); compare without it. */
export function areaCode(area: string): string {
  return area.replace(/^\d+/, "").toUpperCase().replace(/-/g, "");
}

/** Why this bidder may not take this line, or null if they may. */
export function ineligibleReason(line: LineForRules, b: BidderForRules): string | null {
  if (line.qual && !meetsQual(line.qual, b.quals)) return `needs ${line.qual}`;
  for (const r of b.restrictions) {
    const code = r.toUpperCase().replace(/-/g, "");
    if (line.qual?.toUpperCase().replace(/-/g, "") === code) return `cannot bid ${r} lines`;
    if (line.areas.some((a) => areaCode(a).startsWith(code))) return `cannot bid ${r} lines`;
  }
  return null;
}

/**
 * A line's qualification can list choices split by "/" ("L3/ST SCTR"). The bidder
 * needs one choice; a choice of several words needs every word. ST (trainer) is ignored.
 */
export function meetsQual(lineQual: string, quals: string[]): boolean {
  const have = new Set(quals.flatMap((q) => q.toUpperCase().split(/[\s/,]+/)).filter(Boolean));
  // ST marks trainers, who bid the same lines as everyone else, so it never limits a pick.
  const choices = lineQual
    .toUpperCase()
    .split("/")
    .map((c) => c.trim().split(/\s+/).filter((w) => w && w !== "ST"))
    .filter((c) => c.length);
  return choices.length === 0 || choices.some((words) => words.every((w) => have.has(w)));
}
