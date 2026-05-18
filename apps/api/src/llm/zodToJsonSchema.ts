import { zodToJsonSchema as convert } from "zod-to-json-schema";
import type { ZodSchema } from "zod";

export function zodToJsonSchema(schema: ZodSchema<unknown>, name: string): object {
  return convert(schema, { name, target: "openApi3", $refStrategy: "none" }) as object;
}
