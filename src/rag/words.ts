/**
 * How code becomes searchable words. The full-text engine splits `read_snippet`
 * by itself, but sees `readSnippet` as a single word.
 */
const TOKEN = /[\p{L}\p{N}]+/gu;
const BOUNDARY =
  /(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u;

const MAX_QUERY_TERMS = 64;

function tokens(text: string): string[] {
  return text.normalize("NFC").match(TOKEN) ?? [];
}

/** The parts of every compound identifier in the text: `readSnippet` → `read`, `Snippet`. */
export function identifierParts(text: string): string {
  return tokens(text)
    .flatMap((token) => {
      const parts = token.split(BOUNDARY);
      return parts.length > 1 ? parts : [];
    })
    .join(" ");
}

/**
 * A full-text query matching any word of a free-form question. Only letters and
 * digits survive, each word quoted, so no input is read as query syntax.
 */
export function matchExpression(query: string): string | undefined {
  const terms = new Set(
    tokens(query)
      .flatMap((token) => [token, ...token.split(BOUNDARY)])
      .map((term) => term.toLowerCase()),
  );
  if (terms.size === 0) return undefined;
  return [...terms]
    .slice(0, MAX_QUERY_TERMS)
    .map((term) => `"${term}"`)
    .join(" OR ");
}
