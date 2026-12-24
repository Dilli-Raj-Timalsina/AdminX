import { fileURLToPath } from "node:url";

import Ajv from "ajv/dist/2020";
import * as fc from "fast-check";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { z } from "zod";

import { exampleEntities } from "../../__tests__/example-entities";
import { EveryTypeEntity, ProductEntity } from "../../__tests__/fixtures";
import { resolveEntity } from "../resolve";
import { EXAMPLE_DEFINITION, entityJsonSchema, type entitySchema } from "../schema";
import { checkShape } from "../shape";
import type { EntityDefinition } from "../types";
import { arbitraryDefinition } from "./arbitrary-definition";

const schemaFile = fileURLToPath(new URL("../../../entity.schema.json", import.meta.url));

// An independent validator, as editors use one.
const validate = new Ajv({ allErrors: true }).compile(entityJsonSchema());
const accepts = (definition: unknown) => validate(JSON.parse(JSON.stringify(definition)));

describe("entity.schema.json", () => {
  // To update the file after changing the format, run `pnpm --filter adminxjs test -u`.
  it("is up to date with the format", async () => {
    await expect(`${JSON.stringify(entityJsonSchema(), null, 2)}\n`).toMatchFileSnapshot(schemaFile);
  });

  it("accepts the example entities, as they're written and filled in", () => {
    for (const definition of [...exampleEntities, ProductEntity, EveryTypeEntity, EXAMPLE_DEFINITION]) {
      expect(accepts(definition), `${definition.key}: ${JSON.stringify(validate.errors)}`).toBe(true);
      expect(accepts(resolveEntity(definition as EntityDefinition)), definition.key).toBe(true);
    }
    expect(accepts({ $schema: "../node_modules/adminxjs/entity.schema.json", key: "tasks", fields: [] })).toBe(true);
  });

  it.each<[string, object]>([
    ["an entity name with a space", { key: "blog posts" }],
    ["a table name that isn't an identifier", { dbConfig: { tableName: "posts;" } }],
    ["a name that's too long for Postgres", { key: "a".repeat(64) }],
    ["a field name that starts with a digit", { fields: [{ key: "1st", dbConfig: { type: "varchar" } }] }],
    ["an unknown column type", { fields: [{ key: "title", dbConfig: { type: "string" } }] }],
    ["a field without a type", { fields: [{ key: "title" }] }],
    ["an unknown option", { fields: [{ key: "title", dbConfig: { type: "varchar", uniqe: true } }] }],
    [
      "an unknown input type",
      { fields: [{ key: "title", dbConfig: { type: "varchar" }, inputOptions: { type: "rating" } }] },
    ],
    [
      "a function, which JSON can't hold",
      { fields: [{ key: "title", dbConfig: { type: "varchar" }, saveOptions: { validate: "value > 0" } }] },
    ],
    ["no fields", { fields: undefined }],
  ])("refuses %s", (_, changes) => {
    const definition = { key: "things", fields: [], ...changes };
    expect(accepts(definition)).toBe(false);
    expect(checkShape(definition).problems).not.toEqual([]);
  });

  it("refuses exactly the JSON whose shape AdminX refuses, and relations", () => {
    expect(accepts({ key: "things", fields: [], relations: [] })).toBe(true);
    expect(accepts({ key: "things", fields: [], relations: [{}] })).toBe(false);
    // findEntityProblems says what to write instead of each one, so they aren't a matter of the shape.
    const hasRelations = (definition: any) => Array.isArray(definition?.relations) && definition.relations.length > 0;
    fc.assert(
      fc.property(arbitraryDefinition, (definition) => {
        expect(validate(definition)).toBe(!checkShape(definition).problems.length && !hasRelations(definition));
      }),
      { numRuns: 500 },
    );
  }, 30_000);
});

describe("the format's schema", () => {
  it("has the same properties as the TypeScript types", () => {
    type Schema = z.input<ReturnType<typeof entitySchema>>;
    type Names<T> = keyof NonNullable<T>;
    type Field = EntityDefinition["fields"][number];
    type SchemaField = Schema["fields"][number];

    expectTypeOf<Names<Schema>>().toEqualTypeOf<Names<EntityDefinition>>();
    expectTypeOf<Names<Schema["dbConfig"]>>().toEqualTypeOf<Names<EntityDefinition["dbConfig"]>>();
    expectTypeOf<Names<Schema["display"]>>().toEqualTypeOf<Names<EntityDefinition["display"]>>();
    expectTypeOf<Names<SchemaField>>().toEqualTypeOf<Names<Field>>();
    expectTypeOf<Names<SchemaField["dbConfig"]>>().toEqualTypeOf<Names<Field["dbConfig"]>>();
    expectTypeOf<Names<SchemaField["inputOptions"]>>().toEqualTypeOf<Names<Field["inputOptions"]>>();
    expectTypeOf<Names<SchemaField["saveOptions"]>>().toEqualTypeOf<Names<Field["saveOptions"]>>();
    // And takes the values that TypeScript lets you write.
    expectTypeOf<EntityDefinition["dbConfig"]>().toExtend<Schema["dbConfig"]>();
    expectTypeOf<EntityDefinition["relations"]>().toExtend<Schema["relations"]>();
    expectTypeOf<Field["dbConfig"]>().toExtend<SchemaField["dbConfig"]>();
    expectTypeOf<Field["saveOptions"]>().toExtend<SchemaField["saveOptions"]>();
  });
});
