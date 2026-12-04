import assert from "node:assert/strict";
import { test } from "node:test";
import { isSecretFile, protectSecrets } from "./secrets.js";

test("flags env files, including Windows paths and tricks", () => {
  for (const path of [
    ".env",
    "C:\\projects\\app\\.env",
    "/home/me/app/.ENV",
    ".env.local",
    "config/prod.env",
    ".env.",
    ".env::$DATA",
  ]) {
    assert.equal(isSecretFile(path), true, path);
  }
});

test("flags certificates, private keys and registry credentials", () => {
  for (const path of ["certs/server.pem", "C:\\keys\\TLS.KEY", ".npmrc", "home/.NPMRC."]) {
    assert.equal(isSecretFile(path), true, path);
  }
  for (const path of ["src/keys.ts", "docs/pem.md", "keyboard.json"]) {
    assert.equal(isSecretFile(path), false, path);
  }
});

test("leaves ordinary files and the template readable", () => {
  for (const path of [".env.example", "src/config.ts", "docs/environment.md", "."]) {
    assert.equal(isSecretFile(path), false, path);
  }
});

async function decide(toolName: string, toolInput: Record<string, unknown>) {
  const input = { hook_event_name: "PreToolUse", tool_name: toolName, tool_input: toolInput };
  const output = await protectSecrets(input as never, undefined, {
    signal: new AbortController().signal,
  });
  return JSON.stringify(output).includes('"deny"') ? "deny" : "pass";
}

test("hook denies direct reads and targeted searches", async () => {
  assert.equal(await decide("Read", { file_path: "/app/.env" }), "deny");
  assert.equal(await decide("Grep", { pattern: "KEY", path: ".env" }), "deny");
  assert.equal(await decide("Grep", { pattern: "KEY", glob: "**/.env*" }), "deny");
});

test("hook lets normal exploration through", async () => {
  assert.equal(await decide("Read", { file_path: "/app/.env.example" }), "pass");
  assert.equal(await decide("Grep", { pattern: "\\.env", path: "src" }), "pass");
  assert.equal(await decide("Grep", { pattern: "x", glob: "!**/.env" }), "pass");
});
