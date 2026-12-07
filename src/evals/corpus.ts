/**
 * Writes the files of a git ref into a directory. The evals run on that copy, so
 * their expected lines stay valid while the project changes, and the dataset
 * with the answers is never part of what gets searched.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const MAX_FILE_BUFFER = 16 * 1024 * 1024;

export function extractRef(repository: string, ref: string, destination: string): void {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repository, maxBuffer: MAX_FILE_BUFFER });

  let names: string[];
  try {
    names = git("ls-tree", "-r", "-z", "--name-only", ref).toString("utf8").split("\0").filter(Boolean);
  } catch {
    throw new Error(`git ref ${ref} is not available; fetch it with: git fetch --tags`);
  }

  // Contents as stored in git, so line endings are the same on every system.
  for (const name of names) {
    const target = join(destination, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, git("cat-file", "blob", `${ref}:${name}`));
  }
}
