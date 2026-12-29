import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { EveryTypeEntity, SignupEntity } from "@/__tests__/fixtures";
import { generateCreateSchema } from "@/core/crud-schema";
import { type FieldDefinition, findEntityProblems, resolveEntity } from "..";
import { defaultProblem } from "../defaults";
import { getPrimaryKeyField } from "../utils";

const problemsOf = (field: Omit<FieldDefinition, "key">, key = "field") =>
  findEntityProblems([{ key: "things", fields: [{ key, ...field }] }]).map(({ path, message }) => {
    expect(path).toEqual(["fields", 0, "dbConfig", "default"]);
    return message;
  });

const options = [
  { label: "To do", value: "todo" },
  { label: "Done", value: "done" },
];

describe("a default", () => {
  it.each<Omit<FieldDefinition, "key">>([
    { dbConfig: { type: "varchar", default: "todo" }, inputOptions: { selectOptions: options } },
    { dbConfig: { type: "jsonb", default: ["done", "todo"] }, inputOptions: { selectOptions: options } },
    { dbConfig: { type: "jsonb", default: [] }, inputOptions: { selectOptions: options } },
    { dbConfig: { type: "varchar", default: "" } },
    { dbConfig: { type: "text", default: 'It\'s "new" \\ $1', nullable: true } },
    { dbConfig: { type: "smallint", default: 0 }, saveOptions: { min: 0 } },
    { dbConfig: { type: "float", default: -0.5 } },
    { dbConfig: { type: "boolean", default: false } },
    { dbConfig: { type: "date", default: "2025-01-31" } },
    { dbConfig: { type: "timestamp", default: "2025-01-31T09:30" } },
    { dbConfig: { type: "timestamptz", default: "2025-01-31T09:30:00+05:45" } },
    { dbConfig: { type: "uuid", default: "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b" } },
    { dbConfig: { type: "jsonb", default: { a: [null, "x"] } } },
  ])("can be $dbConfig.default in a $dbConfig.type column", (field) => {
    expect(problemsOf(field)).toEqual([]);
  });

  it.each<[Omit<FieldDefinition, "key">, RegExp]>([
    [{ dbConfig: { type: "boolean", default: "false" } }, /^must be true or false in a boolean column, not "false"$/],
    [{ dbConfig: { type: "integer", default: "0" } }, /^must be a number in an integer column, not "0"$/],
    [{ dbConfig: { type: "integer", default: 1.5 } }, /^must be a whole number/],
    [{ dbConfig: { type: "smallint", default: 40_000 } }, /doesn't fit in a smallint column/],
    [{ dbConfig: { type: "float", default: Number.NaN } }, /^must be a number/],
    [{ dbConfig: { type: "varchar", default: 5 } }, /^must be text in a varchar column, not 5$/],
    [{ dbConfig: { type: "varchar", default: "x".repeat(256) } }, /^"x{79}… doesn't fit in a varchar column/],
    [{ dbConfig: { type: "varchar", default: "a\0b" } }, /NUL/],
    [{ dbConfig: { type: "jsonb", default: { a: ["\0"] } } }, /NUL/],
    [{ dbConfig: { type: "jsonb", default: () => 1 } }, /JSON can hold/],
    [{ dbConfig: { type: "date", default: "31/01/2025" } }, /^must be a date like 2025-01-31$/],
    [{ dbConfig: { type: "timestamptz", default: "2025-01-31T09:30:00" } }, /^needs a time with an offset/],
    [{ dbConfig: { type: "timestamptz", default: "2025-01-31" } }, /^needs a time with an offset/],
    [{ dbConfig: { type: "timestamptz", default: "now()" } }, /set autoTimestamp to "create" instead/],
    [{ dbConfig: { type: "date", default: "CURRENT_DATE" } }, /set autoTimestamp to "create" instead/],
    [{ dbConfig: { type: "uuid", default: "x" } }, /^"x" isn't a uuid$/],
    [{ dbConfig: { type: "varchar", default: null, nullable: true } }, /^can't be null\. Leave it out/],
    [{ dbConfig: { type: "varchar", default: "a", unique: true } }, /which unique refuses/],
    [{ dbConfig: { type: "varchar", default: "" }, inputOptions: { required: true } }, /^can't be empty/],
    [
      { dbConfig: { type: "varchar", default: "open" }, inputOptions: { selectOptions: options } },
      /^"open" isn't one of the options, which are "todo", "done"$/,
    ],
    [{ dbConfig: { type: "jsonb", default: "todo" }, inputOptions: { selectOptions: options } }, /\["todo"\]$/],
    [{ dbConfig: { type: "jsonb", default: ["x"] }, inputOptions: { selectOptions: options } }, /^"x" isn't one of/],
    [{ dbConfig: { type: "jsonb", default: ["todo", "todo"] }, inputOptions: { selectOptions: options } }, /than once/],
    [
      { dbConfig: { type: "integer", default: 0 }, saveOptions: { min: 1 } },
      /^0 breaks the field's own rules: Field must be at least 1$/,
    ],
    [
      { dbConfig: { type: "varchar", default: "a" }, saveOptions: { validate: () => ({ error: "Too short" }) } },
      /own rules: Too short$/,
    ],
  ])("can't be %j", (field, message) => {
    expect(problemsOf(field)).toEqual([expect.stringMatching(message)]);
  });

  it("can't be that of an id, a reference or a time that the database sets", () => {
    expect(problemsOf({ dbConfig: { type: "varchar", default: "a" } }, "id")).toEqual([
      "the id is different in each record, so it can't have a default",
    ]);
    expect(problemsOf({ dbConfig: { type: "uuid", references: "things", default: "x" } })).toEqual([
      expect.stringMatching(/^doesn't work with references/),
    ]);
    expect(problemsOf({ dbConfig: { type: "date", autoTimestamp: "create", default: "2025-01-31" } })).toEqual([
      expect.stringMatching(/^does nothing with autoTimestamp/),
    ]);
  });

  it("is found under the names that other tools give it", () => {
    const field = { key: "a", dbConfig: { type: "varchar" }, defaultValue: "x" };
    expect(findEntityProblems([{ key: "things", fields: [field] }]).map(({ message }) => message)).toEqual([
      "unknown property. Use dbConfig.default instead.",
    ]);
  });

  it("is accepted only when the API would accept it as a value too", () => {
    const texts = ["", "a", "draft", "live", "2025-01-31", "2025-01-31T09:30Z", "ada@example.com", "ABC-123", "\0"];
    const value = fc.oneof(
      fc.constantFrom<unknown>(...texts, 0, 1, -1, 1.5, 1e10, true, false, ["new"], ["new", "new"], ["x"], [], {}),
      fc.jsonValue(),
      fc.string(),
      fc.uuid(),
      fc.integer(),
    );
    const accepted = new Set<string>();
    for (const entity of [EveryTypeEntity, SignupEntity]) {
      const { shape } = generateCreateSchema(entity);
      for (const field of entity.fields) {
        const { columnName, autoTimestamp, references, unique } = field.dbConfig;
        if (autoTimestamp || references || unique || field === getPrimaryKeyField(entity)) continue;
        fc.assert(
          fc.property(value, (candidate) => {
            const withDefault = { ...field, dbConfig: { ...field.dbConfig, default: candidate } };
            if (defaultProblem(withDefault)) return;
            accepted.add(columnName);
            expect(shape[columnName].safeParse(candidate).error).toBeUndefined();
          }),
        );
      }
    }
    expect(accepted.size).toBeGreaterThan(12);
  });

  it("stays when an entity is resolved, also when it's false or 0", () => {
    const fields: FieldDefinition[] = [
      { key: "a", dbConfig: { type: "boolean", default: false } },
      { key: "b", dbConfig: { type: "integer", default: 0 } },
    ];
    const entity = resolveEntity({ key: "things", fields });
    expect(entity.fields.map(({ dbConfig }) => dbConfig.default)).toEqual([undefined, false, 0]);
    expect(resolveEntity(entity)).toEqual(entity);
  });
});
