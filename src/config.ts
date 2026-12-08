/**
 * Shared configuration for every agent in this project.
 * Values come from environment variables (see .env.example).
 */

export const DEFAULT_MODEL = "claude-sonnet-5-5";

export function getModel(): string {
  return process.env.AGENT_MODEL?.trim() || DEFAULT_MODEL;
}

/** Fail early with a friendly message instead of a cryptic SDK error. */
export function assertApiKey(): void {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) {
    console.error(
      "ANTHROPIC_API_KEY is not set.\n" +
        "Copy .env.example to .env, add your key, and run through an npm script, which loads it.",
    );
    process.exit(1);
  }
}
