import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { z } from "zod";

import { errorMap } from "@/core/zod-error";

extendZodWithOpenApi(z);

type JsonSchema = Record<string, unknown>;

/**
 * The JSON Schema of a Zod schema, from the same zod-to-openapi conversion that produces the API docs.
 * OpenAPI 3.1 schemas are JSON Schema 2020-12, the dialect MCP tool schemas use by default.
 */
export const toJsonSchema = (schema: z.ZodType): JsonSchema => {
  const registry = new OpenAPIRegistry();
  registry.register("Schema", schema);
  const { components } = new OpenApiGeneratorV31(registry.definitions).generateComponents();
  return components?.schemas?.Schema as JsonSchema;
};

/**
 * Adapt a Zod schema to the Standard Schema interfaces the MCP SDK takes for tool input. The SDK
 * reads JSON Schema from `jsonSchema` to advertise the tool, and calls `validate` on every call, so
 * tool arguments go through the entity's own Zod rules (trim, validate, transform) exactly as REST
 * request bodies do.
 *
 * Zod 4.2+ schemas implement both interfaces themselves, but not with this module's error wording
 * (`errorMap`) or with the OpenAPI generator's JSON Schema, so the adapter stays.
 */
export const toolSchema = <T extends z.ZodType>(schema: T): StandardSchemaWithJSON<z.input<T>, z.output<T>> => {
  const jsonSchema = toJsonSchema(schema);
  return {
    "~standard": {
      version: 1,
      vendor: "adminx",
      validate: (value) => {
        const result = schema.safeParse(value, { error: errorMap });
        return result.success
          ? { value: result.data }
          : { issues: result.error.issues.map(({ message, path }) => ({ message, path })) };
      },
      jsonSchema: {
        input: () => structuredClone(jsonSchema),
        output: () => structuredClone(jsonSchema),
      },
    },
  };
};
