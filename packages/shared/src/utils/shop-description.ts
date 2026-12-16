import { SITE_VARIABLE_NAMES } from "./site-variables.js";

/** Both callers already use Marked. Keep the parser out of unrelated shared bundles. */
interface DescriptionToken {
  type: string;
  tokens?: DescriptionToken[];
  items?: DescriptionToken[];
  task?: boolean;
}

const allowed = new Set([
  "space",
  "paragraph",
  "text",
  "escape",
  "br",
  "strong",
  "em",
  "list",
  "list_item",
]);

function supported(tokens: DescriptionToken[]): boolean {
  return tokens.every(
    (token) =>
      allowed.has(token.type) &&
      !token.task &&
      (!token.items || supported(token.items)) &&
      (!token.tokens || supported(token.tokens)),
  );
}

export const SHOP_DESCRIPTION_ERROR =
  "Bitte verwende in der Beschreibung nur Text, Fett- oder Kursivschrift, Unterstreichungen und Listen. Links, Bilder, Tabellen und HTML sind nicht erlaubt.";

/** Validate and render the same token tree, including nested list items and emphasis. */
export function shopDescriptionTokens<T extends DescriptionToken[]>(
  source: string,
  parser: { lexer: (source: string) => T },
): T | null {
  // Unresolved references and site shortcodes can look like plain text to Marked.
  if (/\[\[|\[\^|\]\[[^\]\n]*\]/.test(source)) return null;
  if (source.includes("{") && SITE_VARIABLE_NAMES.some((name) => source.includes("{" + name + "}")))
    return null;
  // Saving trims outer whitespace. Check both forms so a newly exposed
  // heading or an indented code block cannot slip through.
  const trimmed = source.trim();
  if (source !== trimmed && !shopDescriptionTokens(trimmed, parser)) return null;
  try {
    const tokens = parser.lexer(source);
    return supported(tokens) ? tokens : null;
  } catch {
    // Excessively nested markup can exhaust the parser's recursion limit.
    return null;
  }
}
