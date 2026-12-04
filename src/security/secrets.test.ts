import assert from "node:assert/strict";
import { test } from "node:test";
import { isSecretFile } from "./secrets.js";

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
