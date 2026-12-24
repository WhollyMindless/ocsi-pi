import assert from "node:assert/strict";
import { join } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { createPiMemory } from "../src/extension.ts";
import { captureLagLines } from "../node_modules/opencode-self-improvement/src/status/metrics.ts";
import { summarizeHarnessActivity } from "../node_modules/opencode-self-improvement/src/status/harness-stats.ts";
import { openSession } from "./session.ts";

const [agentDir, baseUrl, phase] = process.argv.slice(2);
const manifest = join(agentDir, "usage-session.json");
const saved = phase === "resume" ? await Bun.file(manifest).json() : undefined;
let updates = 0;
let cancel = false;
const entered = Promise.withResolvers<void>();
const release = Promise.withResolvers<void>();
const probe: ExtensionFactory = async (pi) => {
  await createPiMemory({ options: { autoCapture: false } })(pi);
  pi.on("message_update", async () => { updates++; });
  pi.on("before_agent_start", async () => {
    if (cancel) {
      entered.resolve();
      await release.promise;
    }
  });
};
const { session, runtime } = await openSession(process.cwd(), agentDir, baseUrl, {
  extensions: [probe],
  persistent: true,
  sessionFile: saved?.file,
});
const stats = async () =>
  summarizeHarnessActivity(await captureLagLines(), []).harnesses.find(
    (group) => group.harness === "pi",
  )?.usage;

try {
  if (phase === "write") {
    assert.equal(await stats(), null);
    for (let turn = 1; turn <= 2; turn++) {
      updates = 0;
      await session.prompt("USAGE::turn finish this response");
      assert.ok(updates > 0, "Expected streamed message updates");
      const usage = await stats();
      assert.equal(usage?.sessions, 1);
      assert.equal(usage?.input, 111 * turn);
      assert.equal(usage?.output, 22 * turn);
      assert.equal(usage?.reasoning, 3 * turn);
    }
    const before = await stats();
    cancel = true;
    const prompting = session.prompt("USAGE::turn cancel before sending");
    await Promise.race([
      entered.promise,
      prompting.then(() => assert.fail("Prompt finished before preparation")),
    ]);
    const aborting = session.abort();
    release.resolve();
    await Promise.all([prompting, aborting]);
    assert.deepEqual(await stats(), before);
    await Bun.write(manifest, JSON.stringify({
      file: session.sessionManager.getSessionFile(),
      id: session.sessionManager.getSessionId(),
      stats: before,
    }));
  } else {
    assert.equal(session.sessionManager.getSessionId(), saved.id);
    const completed = session.messages.filter(
      m => m.role === "assistant" && m.stopReason === "stop",
    );
    assert.equal(completed.length, 2);
    assert.deepEqual(await stats(), saved.stats);
    await session.prompt("/memory-report");
    const report = session.messages.at(-1);
    assert.ok(report?.role === "custom" && report.customType === "memory-report");
    assert.match(
      String(report.content),
      /pi: credited retrievals.*\n\s*reported session tokens: input 222\b.*output 44 \/ reasoning 6\b/,
    );
  }
} finally {
  release.resolve();
  await runtime.dispose();
}
console.log(`USAGE-PASS ${phase}`);
