// Wire proof: per-call capture sampling must reach the HTTP request body and
// beat the model's own samplingParams (the failure mode opencode hit, where
// the session model's config won over per-call options). Runs the real
// pi-ai openai-completions streamSimple against a local SSE server.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { bindCompletion } from "../src/completion.ts";

const signal = new AbortController().signal;

function sseBody() {
  return [
    'data: {"id":"c1","object":"chat.completion.chunk","created":1,"model":"test-model","choices":[{"index":0,"delta":{"role":"assistant","content":"captured"},"finish_reason":"stop"}]}',
    "",
    "data: [DONE]",
    "",
  ].join("\n");
}

async function startRecorder() {
  const bodies: Array<Record<string, any>> = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      });
      res.end(sseBody());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    bodies,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function testModel(baseUrl: string, extra: Record<string, unknown> = {}) {
  return {
    id: "test-model",
    name: "Test Model",
    api: "openai-completions",
    provider: "test",
    baseUrl,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    reasoning: false,
    contextWindow: 128000,
    maxTokens: 1024,
    ...extra,
  };
}

// The real registry resolves auth at request time and injects the key; the
// fake does the same so pi-ai sees a credentialed request.
function delegatingRegistry() {
  return {
    streamSimple: (model: never, context: never, options: any) =>
      streamSimple(model, context, { ...options, apiKey: "sk-test" }),
  };
}

test("model samplingParams reach the wire when no knob is set", async (t) => {
  const recorder = await startRecorder();
  t.after(recorder.close);
  const binding = bindCompletion(
    {
      model: testModel(recorder.baseUrl, {
        samplingParams: { temperature: 0.9 },
      }),
      modelRegistry: delegatingRegistry(),
    } as never,
    [{ role: "user", content: "hi" }],
  )!;
  const answer = await binding.generateText("p", signal);
  assert.equal(answer, "captured");
  assert.equal(recorder.bodies.length, 1);
  assert.equal(recorder.bodies[0].temperature, 0.9);
});

test("per-call temp beats the model samplingParams on the wire", async (t) => {
  const recorder = await startRecorder();
  t.after(recorder.close);
  const binding = bindCompletion(
    {
      model: testModel(recorder.baseUrl, {
        samplingParams: { temperature: 0.9 },
      }),
      modelRegistry: delegatingRegistry(),
    } as never,
    [{ role: "user", content: "hi" }],
  )!;
  const answer = await binding.generateText("p", signal, { temp: 0 });
  assert.equal(answer, "captured");
  assert.equal(recorder.bodies.length, 1);
  assert.equal(recorder.bodies[0].temperature, 0);
});

test("expressible thinking reaches the wire as reasoning_effort", async (t) => {
  const recorder = await startRecorder();
  t.after(recorder.close);
  const binding = bindCompletion(
    {
      model: testModel(recorder.baseUrl, {
        reasoning: true,
        compat: { supportsReasoningEffort: true },
      }),
      modelRegistry: delegatingRegistry(),
    } as never,
    [{ role: "user", content: "hi" }],
  )!;
  await binding.generateText("p", signal, { thinking: "low" });
  assert.equal(recorder.bodies[0].reasoning_effort, "low");
});

test("thinking off sends no reasoning_effort even on an effort-capable model", async (t) => {
  const recorder = await startRecorder();
  t.after(recorder.close);
  const binding = bindCompletion(
    {
      model: testModel(recorder.baseUrl, {
        reasoning: true,
        compat: { supportsReasoningEffort: true },
      }),
      modelRegistry: delegatingRegistry(),
    } as never,
    [{ role: "user", content: "hi" }],
  )!;
  await binding.generateText("p", signal, { thinking: "off" });
  assert.equal(recorder.bodies[0].reasoning_effort, undefined);
});
