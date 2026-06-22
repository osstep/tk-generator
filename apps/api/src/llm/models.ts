export interface ModelCapabilities {
  /** Supports OpenAI-style response_format={type:"json_schema",...} */
  jsonSchema: boolean;
  /** Supports response_format={type:"json_object"} */
  jsonObject: boolean;
  /** Supports vision (image_url parts) */
  vision: boolean;
  /**
   * Hidden chain-of-thought reasoning is counted against max_completion_tokens.
   * Per-stage Math.min(maxTokens, X) caps are bypassed for these models —
   * otherwise the model burns its budget on reasoning and returns empty / truncated JSON.
   * Caller should also configure LLM_MAX_TOKENS high enough (>= 16000).
   */
  reasoning?: boolean;
}

/**
 * Note: aitunnel.ru proxies many providers but currently does NOT pass through
 * `response_format: json_schema` (returns 400). So we never use jsonSchema here
 * — strict JSON shape is enforced via system-prompt instruction + jsonrepair.
 */
const CAPS: Record<string, ModelCapabilities> = {
  "gpt-4.1-mini": { jsonSchema: false, jsonObject: true, vision: true },
  "gpt-4.1": { jsonSchema: false, jsonObject: true, vision: true },
  "gpt-4o-mini": { jsonSchema: false, jsonObject: true, vision: true },
  "gpt-4o": { jsonSchema: false, jsonObject: true, vision: true },
  "gpt-4-turbo": { jsonSchema: false, jsonObject: true, vision: true },
  "gpt-5.4-nano": { jsonSchema: false, jsonObject: true, vision: true, reasoning: true },
  "gpt-5-mini": { jsonSchema: false, jsonObject: true, vision: true, reasoning: true },
  "gpt-5.4-mini": { jsonSchema: false, jsonObject: true, vision: true, reasoning: true },
  "gemini-2.5-flash": { jsonSchema: false, jsonObject: true, vision: true },
  "mimo-v2.5": { jsonSchema: false, jsonObject: true, vision: false },
  "claude-3.5-sonnet": { jsonSchema: false, jsonObject: false, vision: true },
  "claude-3-opus": { jsonSchema: false, jsonObject: false, vision: true },
  "deepseek-r1": { jsonSchema: false, jsonObject: true, vision: false },
  "deepseek-chat": { jsonSchema: false, jsonObject: true, vision: false },
};

export function capabilitiesFor(model: string): ModelCapabilities {
  const normalized = model.toLowerCase();
  for (const [key, caps] of Object.entries(CAPS)) {
    if (normalized.startsWith(key)) return caps;
  }
  // Conservative default: json_object only, no vision.
  return { jsonSchema: false, jsonObject: true, vision: false };
}
