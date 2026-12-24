import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { initNotice } from "../src/runtime.ts";

test("only print mode reports repo-init counts and repeat runs on stderr", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pi-print-init-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const cwd = join(root, "project");
  mkdirSync(cwd);
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "example", scripts: { test: "echo test" } }),
  );
  // Run in a child so the engine's cached SQLite handles close before cleanup.
  const fixture = fileURLToPath(
    new URL("./print-init.fixture.ts", import.meta.url),
  );
  const result = spawnSync(process.execPath, ["--import", "tsx", fixture, root], {
    encoding: "utf8",
    timeout: 30000,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOME: root,
      USERPROFILE: root,
      OPENCODE_MEMORY_DIR: join(root, "memory"),
      NODE_NO_WARNINGS: "1",
    },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  assert.deepEqual(result.stderr.trim().split(/\r?\n/), [
    "/repo-init: written=1, collapsed=0, blocked=0.",
    "/repo-init: already initialized, no changes.",
  ]);
});

test("print summaries omit scripts and never turn warnings into success", () => {
  const counts = "Memories: written=1, collapsed=2, blocked=3";
  const report = `Initialized project (root PRIVATE, head -).\nScripts (1):\n- PRIVATE\n${counts}`;
  assert.equal(
    initNotice(`${report}; stamp=2026-12-24T12:00:00.000Z`),
    "/repo-init: written=1, collapsed=2, blocked=3.",
  );
  for (const result of [
    "Unexpected PRIVATE error",
    `${report}; stamp NOT recorded (PRIVATE)`,
    `${report}; stamp=-\nInjection screen: PRIVATE`,
    "Already initialized for PRIVATE at head - (stamp -). Nothing to do. (stamp migrated from a store row)",
  ]) {
    assert.match(initNotice(result), /--mode json/);
    assert.doesNotMatch(initNotice(result), /PRIVATE|written=|no changes/);
  }
});
