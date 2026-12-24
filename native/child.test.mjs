import assert from "node:assert/strict";
import test from "node:test";
import { run } from "./child.mjs";
import { guest } from "./guest.mjs";

function probe(t, source, allowance = 10_000) {
  return run("fixture shutdown", [process.execPath, "-e", source], guest(t), allowance);
}

test("a successful exit disarms the deadline", async t => {
  const { stdout } = await probe(t, 'console.log("PASS")');
  assert.equal(stdout.trim(), "PASS");
});

test("exit 143 alone is a genuine failure", async t => {
  await assert.rejects(probe(t, 'console.error("failed"); process.exitCode = 143'), error => {
    assert.match(error.message, /fixture shutdown: .*exit 143/);
    assert.match(error.message, /failed/);
    assert.doesNotMatch(error.message, /watchdog/);
    return true;
  });
});

// Allow the tiny Node probe two seconds to start even on busy runners.
// It cannot exit naturally. A PASS marker must not defeat the watchdog.
for (const marker of ["", "PASS", "failure during teardown"]) {
  test("watchdog preserves diagnostics for a hung child: " + (marker || "silent"), async t => {
    const source = (marker ? "console.error(" + JSON.stringify(marker) + ");" : "") +
      "setInterval(() => {}, 1000)";
    await assert.rejects(probe(t, source, 2_000), error => {
      assert.match(error.message, /watchdog exceeded 2000 ms allowance: fixture shutdown/);
      assert.match(error.message, /\d+ ms elapsed, exit .+, signal .+/);
      assert.ok(error.message.includes(marker), error.message);
      return true;
    });
  });
}
