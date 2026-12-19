import type { CaptureGenerateOptions } from "opencode-self-improvement/host";

type Fields = Record<string, unknown>;
export type CaptureOptions = ReadonlyMap<string, Fields>;

function object(value: unknown): value is Fields {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Parse once. Pi may still route a virtual model to a different provider per call. */
export function parseCaptureOptions(raw: unknown): CaptureOptions {
  const entries = new Map<string, Fields>();
  if (raw === undefined) return entries;
  let invalid = !object(raw);
  for (const [ref, fields] of Object.entries(object(raw) ? raw : {})) {
    const slash = ref.indexOf("/");
    if (
      slash < 1 ||
      !ref.slice(0, slash).trim() ||
      !ref.slice(slash + 1).trim() ||
      !object(fields)
    ) {
      invalid = true;
      continue;
    }
    if (Object.keys(fields).length) entries.set(ref, fields);
  }
  if (invalid) {
    console.warn(
      "[ocsi-pi] captureOptions: expected provider/id keys with sampling objects. Ignored malformed entries.",
    );
  }
  return entries;
}

// Only copy sampling fields. SDK payloads also carry messages, tools and transport options.
const common = ["temperature", "top_p"];
const flat = new Map([
  [
    "openai-completions",
    [
      ...common,
      "top_k",
      "min_p",
      "frequency_penalty",
      "presence_penalty",
      "reasoning_effort",
      "thinking_token_budget",
    ],
  ],
  ["openai-responses", common],
  ["azure-openai-responses", common],
  ["anthropic-messages", [...common, "top_k"]],
]);
const google = [
  "temperature",
  "topP",
  "topK",
  "frequencyPenalty",
  "presencePenalty",
];

/** Pi calls onPayload after model defaults and before provider serialization. */
export function capturePayload(
  entries: CaptureOptions,
  lock?: CaptureGenerateOptions,
) {
  return (
    payload: unknown,
    model: { provider: string; id: string; api: string },
  ) => {
    const fields = entries.get(`${model.provider}/${model.id}`);
    if (!fields || !object(payload)) return;

    if (model.api === "google-generative-ai" || model.api === "google-vertex") {
      // The Google SDK serializes config as generationConfig on the wire.
      if (!object(payload.config)) return;
      const config = { ...payload.config };
      for (const key of google) {
        const path = `generationConfig.${key}`;
        if (Object.hasOwn(fields, path)) config[key] = fields[path];
      }
      if (Number.isFinite(lock?.temp)) config.temperature = lock?.temp;
      const budget = "generationConfig.thinkingConfig.thinkingBudget";
      const thinking = object(config.thinkingConfig)
        ? config.thinkingConfig
        : {};
      if (
        Object.hasOwn(fields, budget) &&
        thinking.thinkingLevel === undefined
      ) {
        config.thinkingConfig = { ...thinking, thinkingBudget: fields[budget] };
      }
      return { ...payload, config };
    }

    const keys = flat.get(model.api);
    if (!keys) return;
    const result = { ...payload };
    for (const key of keys) {
      if (!Object.hasOwn(fields, key)) continue;
      // Keep Pi's translation of the global lock, including omission for "off".
      if (key === "reasoning_effort" && lock?.thinking !== undefined) continue;
      if (key === "temperature" && Number.isFinite(lock?.temp)) continue;
      result[key] = fields[key];
    }
    return result;
  };
}
