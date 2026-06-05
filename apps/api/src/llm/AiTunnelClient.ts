import OpenAI, { APIError } from "openai";
import { jsonrepair } from "jsonrepair";
import { zodToJsonSchema } from "./zodToJsonSchema.js";
import { capabilitiesFor } from "./models.js";
import type { LLMClient, LLMMessage, GenerateStructuredOptions } from "./LLMClient.js";

export interface AiTunnelOptions {
  apiKey: string;
  baseURL: string;
  defaultModel: string;
  defaultMaxTokens: number;
}

export class AiTunnelClient implements LLMClient {
  private openai: OpenAI;
  private defaultModel: string;
  private defaultMaxTokens: number;

  constructor(opts: AiTunnelOptions) {
    this.openai = new OpenAI({ apiKey: opts.apiKey, baseURL: opts.baseURL });
    this.defaultModel = opts.defaultModel;
    this.defaultMaxTokens = opts.defaultMaxTokens;
  }

  async generateStructured<T>(opts: GenerateStructuredOptions<T>): Promise<T> {
    const model = opts.model ?? this.defaultModel;
    const maxTokens = opts.maxTokens ?? this.defaultMaxTokens;
    const caps = capabilitiesFor(model);
    const jsonSchema = zodToJsonSchema(opts.schema, opts.schemaName);

    const messages = opts.messages.map((m) => toOpenAIMessage(m, caps.vision));

    let response_format: OpenAI.Chat.Completions.ChatCompletionCreateParams["response_format"];
    if (caps.jsonSchema) {
      response_format = {
        type: "json_schema",
        json_schema: {
          name: opts.schemaName,
          schema: jsonSchema as Record<string, unknown>,
          strict: false,
        },
      };
    } else if (caps.jsonObject) {
      response_format = { type: "json_object" };
    }

    let completion: OpenAI.Chat.Completions.ChatCompletion;
    try {
      completion = await this.openai.chat.completions.create({
        model,
        messages: messages as OpenAI.Chat.Completions.ChatCompletionMessageParam[],
        max_tokens: maxTokens,
        temperature: opts.temperature ?? 0.3,
        ...(response_format ? { response_format } : {}),
      });
    } catch (err) {
      if (err instanceof APIError) {
        const body = JSON.stringify(err.error ?? null);
        throw new Error(
          `LLM ${err.status} ${err.code ?? ""}: ${err.message} | body=${body}`,
        );
      }
      throw err;
    }

    if (opts.onUsage && completion.usage) {
      opts.onUsage({
        promptTokens: completion.usage.prompt_tokens ?? 0,
        completionTokens: completion.usage.completion_tokens ?? 0,
        totalTokens: completion.usage.total_tokens ?? 0,
      });
    }

    const raw = completion.choices[0]?.message?.content ?? "";
    const text = stripCodeFence(raw);

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      try {
        parsed = JSON.parse(jsonrepair(text));
      } catch (err) {
        throw new Error(
          `LLM response is not valid JSON after repair attempt: ${(err as Error).message}\nRaw: ${text.slice(0, 500)}`,
        );
      }
    }

    return opts.schema.parse(parsed);
  }
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i;
  const m = trimmed.match(fence);
  return m ? (m[1] ?? trimmed) : trimmed;
}

function toOpenAIMessage(m: LLMMessage, vision: boolean): unknown {
  if (m.role === "system") {
    // System messages must be plain text in OpenAI schema.
    const text = m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n");
    return { role: "system", content: text };
  }
  if (!vision) {
    const text = m.content
      .map((p) => (p.type === "text" ? p.text : "[image omitted: model has no vision]"))
      .join("\n");
    return { role: m.role, content: text };
  }
  const parts = m.content.map((p) => {
    if (p.type === "text") return { type: "text", text: p.text };
    return { type: "image_url", image_url: { url: p.dataUrl } };
  });
  return { role: m.role, content: parts };
}
