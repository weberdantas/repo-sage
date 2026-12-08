/**
 * Reads a result of semantic_search, from either agent, and stops the eval when
 * the search did not run as set up: a broken setup is not a bad answer.
 */
export function checkSearch(content: unknown, isError: boolean, mode: "text" | "hybrid"): void {
  const text = Array.isArray(content)
    ? content.map((block) => (block as { text?: string }).text ?? "").join("")
    : String(content);
  const used = isError ? undefined : (JSON.parse(text) as { mode?: string }).mode;
  if (used !== mode) {
    throw new Error(`semantic_search did not run as a ${mode} search: ${text.slice(0, 300)}`);
  }
}
