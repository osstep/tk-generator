import { zodToJsonSchema as convert } from "zod-to-json-schema";
import type { ZodType } from "zod";

export function zodToJsonSchema(schema: ZodType<unknown, any, any>, name: string): object {
  return convert(schema, { name, target: "openApi3", $refStrategy: "none" }) as object;
}
