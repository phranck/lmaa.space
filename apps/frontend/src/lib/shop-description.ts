import { Marked, type Token } from "marked";

import { shopDescriptionTokens } from "@lmaa/shared";

// No site variables, shortcodes, footnotes or global Marked extensions here.
const markdown = new Marked({ breaks: true });

export function descriptionTokens(source: string) {
  return shopDescriptionTokens(source, markdown);
}

// Require word boundaries outside and non-whitespace content inside the pair.
const underline = /(?<![\p{L}\p{M}\p{N}+])\+\+(?!\s)([^+\r\n]+)(?<!\s)\+\+(?![\p{L}\p{M}\p{N}+])/gu;

// Match within one inline level. Nested emphasis is an indivisible span,
// so underline can enclose it but can never cross an emphasis boundary.
function underlineInline(tokens: Token[]) {
  const parts = tokens.map((token) =>
    token.type === "text" ? token.text : token.type === "br" ? "\n" : "*",
  );
  const markers = new Map<number, string>();
  for (const match of parts.join("").matchAll(underline)) {
    markers.set(match.index, "<u>");
    markers.set(match.index + match[0].length - 2, "</u>");
  }
  if (!markers.size) return tokens;
  let offset = 0;
  return tokens.flatMap((token, index): Token[] => {
    const start = offset;
    const text = parts[index];
    offset += text.length;
    if (token.type !== "text") return [token];
    const result: Token[] = [];
    let cursor = 0;
    for (const match of text.matchAll(/\+\+/g)) {
      const tag = markers.get(start + match.index);
      if (!tag) continue;
      const before = text.slice(cursor, match.index);
      result.push({ ...token, raw: before, text: before });
      // Only these two fixed tags bypass Marked's normal text escaping.
      result.push({ type: "text", raw: "++", text: tag, escaped: true });
      cursor = match.index + 2;
    }
    const rest = text.slice(cursor);
    result.push({ ...token, raw: rest, text: rest });
    return result;
  });
}

function formattedTokens(source: string) {
  const tokens = descriptionTokens(source);
  if (!tokens) return null;
  if (source.includes("++")) {
    void markdown.walkTokens(tokens, (token) => {
      if (
        "tokens" in token &&
        token.tokens &&
        ["paragraph", "text", "em", "strong"].includes(token.type)
      )
        token.tokens = underlineInline(token.tokens);
    });
  }
  return tokens;
}

export function renderShopDescription(source: string) {
  const tokens = formattedTokens(source);
  return tokens ? markdown.parser(tokens) : null;
}

export function withoutUnderline(source: string) {
  if (!source.includes("++")) return source;
  const tokens = formattedTokens(source);
  if (!tokens) return source;

  // Preserve the original Markdown for stripMarkdown. Advance past literal
  // plus signs in document order, removing only the renderer's paired markers.
  let cursor = 0;
  let kept = 0;
  let result = "";
  void markdown.walkTokens(tokens, (token) => {
    if (token.type !== "text" && token.type !== "escape") return;
    if (("tokens" in token && token.tokens) || !token.raw.includes("+")) return;
    const start = source.indexOf(token.raw, cursor);
    if (start < 0) return;
    cursor = start + token.raw.length;
    if (token.raw === "++" && (token.text === "<u>" || token.text === "</u>")) {
      result += source.slice(kept, start);
      kept = cursor;
    }
  });
  return result + source.slice(kept);
}
