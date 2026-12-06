/** Spoken/text names for every symbol glyph, so symbols are never told apart by colour (or sight) alone. */
export const SYMBOL_NAMES: Record<string, string> = {
  "☾": "moon",
  "☀": "sun",
  "✦": "star",
  "★": "star",
  "◆": "diamond",
  "▲": "triangle",
  "●": "circle",
  "■": "square",
  "♣": "club",
  "♥": "heart",
  "♠": "spade",
  "✚": "cross",
};

export function symbolName(glyph: string): string {
  return SYMBOL_NAMES[glyph] ?? glyph;
}
