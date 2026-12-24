import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { run } from "./child.mjs";
import { guest } from "./guest.mjs";
import { provider } from "./provider.mjs";

test("Pi counts streamed turns once across cancelled preparation and restart", async t => {
  const home = guest(t);
  const streams = [];
  const url = await provider(t, request => {
    streams.push(request.stream);
    return {
      content: "USAGE-DONE",
      usage: {
        prompt_tokens: 111, completion_tokens: 25, total_tokens: 136,
        completion_tokens_details: { reasoning_tokens: 3 },
      },
    };
  });
  for (const phase of ["write", "resume"]) {
    const { stdout, stderr } = await run("Pi usage " + phase, [
      "bun", "--no-install", join(import.meta.dirname, "usage-runner.ts"),
      home.agent, url, phase,
    ], home, 30_000);
    assert.ok(stdout.includes("USAGE-PASS " + phase), stdout + stderr);
    assert.doesNotMatch(stderr, /extension runtime error/);
    assert.deepEqual(streams, [true, true], "Only the two completed prompts should reach the provider");
  }
});
