import type { ZodType } from "zod";

export type LLMTextPart = { type: "text"; text: string };
export type LLMImagePart = { type: "image"; dataUrl: string };
export type LLMPart = LLMTextPart | LLMImagePart;

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: LLMPart[];
}

export interface GenerateStructuredOptions<T> {
  schema: ZodType<T, any, any>;
  schemaName: string;
  messages: LLMMessage[];
  model?: string;
  maxTokens?: number;
  temperature?: number;
}

export interface LLMClient {
  generateStructured<T>(opts: GenerateStructuredOptions<T>): Promise<T>;
}
