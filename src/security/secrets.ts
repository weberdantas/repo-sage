/**
 * Which files are secrets, kept away from the agent.
 *
 * A prompt saying "don't read .env" is not a security control. What enforces it:
 *   1. Our MCP tools, which are the agent's only way to read files.
 *   2. Permission deny rules in the SDK, as a second layer. Don't rely on them
 *      alone: they match path text and miss Windows short names.
 *
 * `.env.example` stays readable: it is a template with no real values.
 */

/** Gitignore-style patterns. Order matters: the "!" carve-out must come after `.env.*`. */
export const SECRET_DENY_RULES = [
  "Read(*.env)", // .env, prod.env... at any depth under the working directory
  "Read(.env.*)", // .env.local, .env.production...
  "Read(!.env.example)",
  "Read(//**/*.env)", // the same, anywhere on the filesystem
  "Read(.npmrc)",
  "Read(*.pem)",
  "Read(*.key)",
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
