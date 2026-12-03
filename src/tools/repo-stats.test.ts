import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { collectRepoStats } from "./repo-stats.js";

let root: string;

before(() => {
  root = mkdtempSync(join(tmpdir(), "repo-sage-stats-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "node_modules", "dep"), { recursive: true });

  writeFileSync(join(root, "src", "a.ts"), "one\ntwo\nthree\n");
  writeFileSync(join(root, "src", "b.ts"), "one");
  writeFileSync(join(root, "README.md"), "# title\ntext\n");
  // Everything below must be ignored.
  writeFileSync(join(root, ".env"), "SECRET=1\n".repeat(50));
  writeFileSync(join(root, "package-lock.json"), "{}\n".repeat(50));
  writeFileSync(join(root, "image.bin"), Buffer.from([0, 1, 2, 0]));
  writeFileSync(join(root, "node_modules", "dep", "index.js"), "x\n".repeat(50));
});

after(() => rmSync(root, { recursive: true, force: true }));

test("totals files and lines by language", async () => {
  const stats = await collectRepoStats(root);

  assert.equal(stats.totalFiles, 3);
  assert.equal(stats.totalLines, 6);
  assert.deepEqual(stats.languages, [
    { language: "TypeScript", files: 2, lines: 4 },
    { language: "Markdown", files: 1, lines: 2 },
  ]);
  assert.equal(stats.truncated, false);
});

test("never lists secrets, dependencies, lockfiles or binaries", async () => {
  const stats = await collectRepoStats(root, { top: 20 });

  assert.deepEqual(
    stats.largestFiles.map((file) => file.path),
    ["src/a.ts", "README.md", "src/b.ts"],
  );
});

test("respects the top and file limits", async () => {
  assert.equal((await collectRepoStats(root, { top: 1 })).largestFiles.length, 1);

  const partial = await collectRepoStats(root, { maxFiles: 2 });
  assert.equal(partial.totalFiles, 2);
  assert.equal(partial.truncated, true);
});
