/**
 * Keeps secret files (.env and friends) away from the agent.
 *
 * Two layers, because a prompt saying "don't read .env" is not a security control:
 *   1. Permission deny rules, enforced by the SDK. They also apply (best-effort)
 *      to directory-wide searches made with Grep.
 *   2. A PreToolUse hook with our own check, which we can unit test.
 *
 * `.env.example` can be opened with Read: it is a template with no real values.
 * Directory-wide Grep still skips it (seen in `npm run check:secrets`). We accept
 * that: loosening the `.env.*` rule would risk exposing a real secret file.
 */
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";

/** Gitignore-style patterns. Order matters: the "!" carve-out must come after `.env.*`. */
export const SECRET_DENY_RULES = [
  "Read(*.env)", // .env, prod.env... at any depth under the working directory
  "Read(.env.*)", // .env.local, .env.production...
  "Read(!.env.example)",
  "Read(//**/*.env)", // the same, anywhere on the filesystem
];

export function isSecretFile(filePath: string): boolean {
  const name = (filePath.split(/[\\/]/).pop() ?? "")
    .toLowerCase()
    .replace(/::\$data$/, "") // Windows alternate data stream syntax
    .replace(/[. ]+$/, ""); // Windows ignores trailing dots and spaces

  if (name === ".env.example") return false;
  if (name === ".npmrc") return true; // may hold registry tokens
  if (name.endsWith(".pem") || name.endsWith(".key")) return true; // certificates and private keys
  return name.endsWith(".env") || name.startsWith(".env.");
}

/** True when a Grep `glob` filter explicitly selects env files. */
function globTargetsSecrets(glob: string): boolean {
  if (glob.startsWith("!")) return false; // exclusion filter
  return glob.replaceAll(".env.example", "").toLowerCase().includes(".env");
}

export const protectSecrets: HookCallback = async (input) => {
  if (input.hook_event_name !== "PreToolUse") return {};

  const args = (input.tool_input ?? {}) as Record<string, unknown>;
  const targetsPath = [args.file_path, args.path].some(
    (value) => typeof value === "string" && isSecretFile(value),
  );
  const targetsGlob = typeof args.glob === "string" && globTargetsSecrets(args.glob);

  if (!targetsPath && !targetsGlob) return {};

  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Access to secret files (.env) is blocked.",
    },
  };
};
