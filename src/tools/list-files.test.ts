import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { listFiles } from "./list-files.js";

let root: string;

before(() => {
  root = mkdtempSync(join(tmpdir(), "repo-sage-list-"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "node_modules"));

  writeFileSync(join(root, "src", "App.ts"), "");
  writeFileSync(join(root, "src", "app.test.ts"), "");
  writeFileSync(join(root, "logo.png"), Buffer.from([0, 1]));
  writeFileSync(join(root, ".env.example"), "");
  for (const hidden of [".env", ".npmrc", "server.pem", "package-lock.json"]) {
    writeFileSync(join(root, hidden), "");
  }
  writeFileSync(join(root, "node_modules", "dep.js"), "");
});

after(() => rmSync(root, { recursive: true, force: true }));

test("lists files, leaving out secrets, lockfiles and dependencies", async () => {
  const { files, truncated } = await listFiles(root);

  assert.deepEqual([...files].sort(), [".env.example", "logo.png", "src/App.ts", "src/app.test.ts"]);
  assert.equal(truncated, false);
});

test("filters by part of the path, ignoring case and slash direction", async () => {
  assert.equal((await listFiles(root, { contains: "SRC\\app" })).files.length, 2);
  assert.deepEqual((await listFiles(root, { contains: ".test." })).files, ["src/app.test.ts"]);
  assert.deepEqual((await listFiles(root, { contains: "pem" })).files, []);
});

test("says when the list was cut off", async () => {
  assert.equal((await listFiles(root, { maxResults: 3 })).truncated, true);
  assert.equal((await listFiles(root, { maxResults: 4 })).truncated, false);
});
