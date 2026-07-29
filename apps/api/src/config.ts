import { config as loadDotenv } from "dotenv";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { z } from "zod";

// Load apps/api/.env first (if present), then fall back to monorepo root .env.
// dotenv doesn't override variables already set, so the local file wins.
loadDotenv();
const __filename = fileURLToPath(import.meta.url);
loadDotenv({ path: resolve(dirname(__filename), "../../../.env") });

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  LOG_LEVEL: z.string().default("info"),

  DATABASE_URL: z.string().min(1),

  AITUNNEL_KEY: z.string().min(1),
  AITUNNEL_BASE_URL: z.string().url().default("https://api.aitunnel.ru/v1/"),
  // The pipeline hardcodes the model pair in generation.service.ts
  // (PLAN_MODEL=gpt-5.4-mini, WORK_MODEL=gpt-5.4-nano), so LLM_MODEL is no
  // longer a config knob. Default LLM_MAX_TOKENS is 16000 because both models
  // are reasoning models — their hidden chain-of-thought tokens count against
  // the per-call budget, and 8000 is not enough.
  LLM_MODEL: z.string().optional(),
  LLM_MAX_TOKENS: z.coerce.number().int().positive().default(16000),

  JIRA_BASE_URL: z.string().url().optional(),
  JIRA_EMAIL: z.string().optional(),
  JIRA_TOKEN: z.string().optional(),

  CONFLUENCE_BASE_URL: z.string().url().optional(),
  CONFLUENCE_EMAIL: z.string().optional(),
  CONFLUENCE_TOKEN: z.string().optional(),

  FIGMA_TOKEN: z.string().optional(),
  FIGMA_MAX_WIDTH: z.coerce.number().int().positive().default(2048),

  // Max request body size (bytes). Base64-encoded uploaded mockup images can be
  // large, so the default Fastify 1 MB limit is raised. Default: 25 MB.
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(25 * 1024 * 1024),

  // GitLab merge-request analysis (optional source). Self-hosted GitLab base
  // URL + a Personal Access Token with read_api scope. GITLAB_MAX_DIFF_CHARS
  // caps the total diff text carried into the change-map / digest stage.
  GITLAB_BASE_URL: z.string().url().optional(),
  GITLAB_TOKEN: z.string().optional(),
  GITLAB_MAX_DIFF_CHARS: z.coerce.number().int().positive().default(60000),

  ALLURE_BASE_URL: z.string().url().optional(),
  ALLURE_TOKEN: z.string().optional(),
  ALLURE_PROJECT_ID: z.coerce.number().int().positive().optional(),
  ALLURE_CF_COMPONENT: z.string().default("Component"),
  ALLURE_CF_PAGE: z.string().default("Page"),
  ALLURE_CF_FEATURE: z.string().default("Feature"),
});

export type Config = z.infer<typeof ConfigSchema>;

let cached: Config | null = null;

export function loadConfig(): Config {
  if (cached) return cached;
  const parsed = ConfigSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("Invalid environment configuration:");
    console.error(parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  cached = parsed.data;
  return cached;
}
