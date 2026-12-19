import type { CaptureGenerateOptions } from "opencode-self-improvement/host";
import type { Api, Model, ModelThinkingLevel } from "@earendil-works/pi-ai";
import { clampThinkingLevel } from "@earendil-works/pi-ai/models";

type Fields = Record<string, unknown>;
type RoutedModel = {
  provider: string;
  id: string;
  api: string;
  compat?: unknown;
  baseUrl?: string;
};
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

const containers = [
  "reasoning",
  "thinking",
  "chat_template_kwargs",
  "chat_template_args",
];

// Pi merges model defaults after native effort translation. Remove competing
// controls *before* translation so Pi still clamps the level, maps it and
// selects the dialect. Restore unrelated siblings under the SDK's result.
export function prepareCapture(
  model: Model<Api>,
  entries: CaptureOptions,
  thinking: ModelThinkingLevel | undefined,
  temp?: number,
) {
  const apply = capturePayload(entries, { temp, thinking });
  if (
    !thinking ||
    !entries.has(`${model.provider}/${model.id}`) ||
    ![
      "openai-completions",
      "openai-responses",
      "azure-openai-responses",
    ].includes(model.api) ||
    (!model.samplingParams && !model.samplingParamsByThinkingLevel)
  )
    return { model, onPayload: apply };

  const copy = structuredClone(model);
  const level = clampThinkingLevel(copy, thinking);
  const defaults = {
    ...copy.samplingParams,
    ...copy.samplingParamsByThinkingLevel?.[level],
  };
  const siblings: Record<string, Fields> = {};
  for (const key of containers) {
    const value = defaults[key];
    if (!object(value)) continue;
    const rest = { ...value };
    for (const name of key.startsWith("chat_template_")
      ? ["reasoning_effort", "enable_thinking", "thinking"]
      : [
          "effort",
          "reasoning_effort",
          "enabled",
          "type",
          "max_tokens",
          "budget_tokens",
        ])
      delete rest[name];
    if (Object.keys(rest).length) siblings[key] = rest;
  }
  for (const params of [
    copy.samplingParams,
    copy.samplingParamsByThinkingLevel?.[level],
  ]) {
    if (!params) continue;
    for (const key of [...containers, "reasoning_effort", "enable_thinking"])
      delete params[key];
  }
  return {
    model: copy,
    onPayload(payload: unknown, routed: RoutedModel) {
      const result = apply(payload, routed);
      if (
        !result ||
        routed.provider !== model.provider ||
        routed.id !== model.id
      )
        return result;
      for (const [key, other] of Object.entries(siblings)) {
        const encoded = result[key];
        if (object(encoded)) result[key] = { ...other, ...encoded };
        else if (encoded === undefined && key.startsWith("chat_template_"))
          result[key] = other;
      }
      return result;
    },
  };
}

function applyEffort(
  body: Fields,
  model: RoutedModel,
  fields: Fields,
  thinking: CaptureGenerateOptions["thinking"],
) {
  // Pi encodes effort differently on e.g. OpenRouter and DeepSeek.
  if (
    [
      "reasoning",
      "thinking",
      "enable_thinking",
      "chat_template_kwargs",
      "chat_template_args",
    ].some((key) => Object.hasOwn(body, key))
  )
    return;
  if (object(model.compat) && model.compat.supportsReasoningEffort === false)
    return;
  if (thinking === undefined && Object.hasOwn(fields, "reasoning_effort"))
    body.reasoning_effort = fields.reasoning_effort;
}

/** Pi calls onPayload after model defaults and before provider serialization. */
export function capturePayload(
  entries: CaptureOptions,
  lock?: CaptureGenerateOptions,
) {
  return (payload: unknown, model: RoutedModel) => {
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
    // Pi omits the output cap for ChatGPT sign-in. Temperature is not a
    // reliable marker because samplingParams can put it back after that.
    if (
      model.api === "openai-responses" &&
      model.provider === "openai" &&
      (model.baseUrl === "https://api.openai.com/v1" || !model.baseUrl) &&
      payload.max_output_tokens === undefined
    ) {
      const clean = { ...payload };
      delete clean.temperature;
      delete clean.top_p;
      return clean;
    }
    if (model.api === "anthropic-messages") {
      const compat = object(model.compat) ? model.compat : {};
      if (
        compat.supportsTemperature === false ||
        compat.supportsMidConvoEffort === true ||
        (object(payload.thinking) && payload.thinking.type !== "disabled")
      )
        return;
    }
    const result = { ...payload };
    for (const key of keys) {
      if (!Object.hasOwn(fields, key)) continue;
      result[key] =
        key === "temperature" && Number.isFinite(lock?.temp)
          ? lock?.temp
          : fields[key];
    }
    if (model.api === "openai-completions")
      applyEffort(result, model, fields, lock?.thinking);
    return result;
  };
}
