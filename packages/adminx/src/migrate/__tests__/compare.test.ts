import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { exampleEntities } from "@/__tests__/example-entities";
import { CodeEntity, CounterEntity, EveryTypeEntity, ProductEntity } from "@/__tests__/fixtures";
import { type EntityDefinition, type FieldDefinition, findEntityProblems, resolveEntity } from "@/entities";
import { arbitraryDefinition } from "@/entities/__tests__/arbitrary-definition";
import { type Change, compareTables, namesOf, uniqueConstraintName } from "../compare";
import type { LiveTable } from "../live-tables";
import { type RequestOptions, readRequests } from "../requests";
import { toSql } from "../statement";
import { liveTable } from "./live";

type DbConfig = FieldDefinition["dbConfig"];

const patients = (columns: Record<string, DbConfig>, dbConfig?: EntityDefinition["dbConfig"]) =>
  resolveEntity({
    key: "patients",
    dbConfig,
    fields: Object.entries(columns).map(([key, config]) => ({ key, dbConfig: config })),
  });

/** Compares a table that AdminX made for one definition with another definition. */
const compare = (
  before: ReturnType<typeof patients> | LiveTable,
  after: typeof before,
  options: RequestOptions = {},
) => {
  const entity = after as ReturnType<typeof patients>;
  const live = "kind" in before ? before : liveTable(before);
  const [{ changes, notes }] = compareTables([entity], [live], readRequests([entity], options));
  return {
    changes,
    summaries: changes.map(({ summary }) => summary),
    sql: changes.flatMap(({ statements }) => statements.map(toSql)),
    notes,
  };
};

const problemWith = ({ checks = [] }: Change, counts: Record<string, number>) =>
  checks.flatMap(({ problem }) => problem(counts) ?? [])[0];

const name: DbConfig = { type: "varchar" };
const optional: DbConfig = { type: "varchar", nullable: true };

describe("compareTables", () => {
  it.each([...exampleEntities, CodeEntity, CounterEntity, EveryTypeEntity, ProductEntity])(
    "finds nothing to change in the table AdminX made for $key",
    (entity) => {
      expect(compareTables([entity], [liveTable(entity)])).toEqual([
        { table: entity.dbConfig.tableName, changes: [], notes: [] },
      ]);
    },
  );

  it("finds nothing to change in the table of any definition", () => {
    fc.assert(
      fc.property(arbitraryDefinition, (definition) => {
        if (findEntityProblems([definition]).length) return;
        const entity = resolveEntity(definition as EntityDefinition);
        expect(compareTables([entity], [liveTable(entity)])[0]).toMatchObject({ changes: [], notes: [] });
      }),
      { numRuns: 1000 },
    );
  });

  it("creates a table that's missing, with its indexes", () => {
    const entity = patients({ name: { type: "varchar", indexed: true } });
    const [{ changes }] = compareTables([entity], []);
    expect(changes).toEqual([
      {
        kind: "add",
        summary: "create the table, with 2 columns",
        automatic: true,
        statements: [
          { sql: expect.stringMatching(/^CREATE TABLE IF NOT EXISTS "patients" \(/) },
          { sql: 'CREATE INDEX IF NOT EXISTS "idx_patients_name" ON "patients" ("name");' },
        ],
      },
    ]);
  });

  it("leaves a view, or anything else that isn't a table, as it is", () => {
    const entity = patients({ name: { type: "varchar", indexed: true } });
    const view = { ...liveTable(patients({})), kind: "v" };
    expect(compare(view, entity)).toMatchObject({
      changes: [],
      notes: ["patients is a view in the database. It stays as it is."],
    });
  });
});

describe("a new column", () => {
  it("is added empty when it may be", () => {
    const { changes, sql, summaries } = compare(patients({ name }), patients({ name, phone: optional }));
    expect(summaries).toEqual(["add the column phone (VARCHAR(255))"]);
    expect(sql).toEqual(['ALTER TABLE "patients" ADD COLUMN "phone" VARCHAR(255);']);
    expect(changes[0].checks).toBeUndefined();
  });

  it("needs a value for the rows that are there when it's required", () => {
    const { changes, sql } = compare(patients({ name }), patients({ name, phone: name }));
    expect(sql).toEqual(['ALTER TABLE "patients" ADD COLUMN "phone" VARCHAR(255) NOT NULL;']);
    expect(changes[0].checks?.[0].sql).toBe('SELECT count(*) AS count FROM "patients"');
    expect(problemWith(changes[0], { count: 0 })).toBeUndefined();
    expect(problemWith(changes[0], { count: 1 })?.reason).toBe("it's required, and the row there has no value for it");
    expect(problemWith(changes[0], { count: 1240 })).toEqual({
      reason: "it's required, and the 1,240 rows there have no value for it",
      solutions: [
        "give them one: --fill patients.phone=<value>",
        "let it be empty: set nullable to true in its dbConfig",
      ],
    });
  });

  it("gets the value of --fill, as a parameter", () => {
    const options = { fill: ["patients.phone=it's unknown"] };
    const { changes, sql, summaries } = compare(patients({ name }), patients({ name, phone: name }), options);
    expect(summaries).toEqual([`add the column phone (VARCHAR(255) NOT NULL), with "it's unknown" in the rows there`]);
    expect(changes[0].checks).toBeUndefined();
    expect(changes[0].statements[1]).toEqual({
      sql: 'UPDATE "patients" SET "phone" = $1 WHERE "phone" IS NULL;',
      values: ["it's unknown"],
    });
    expect(sql).toEqual([
      'ALTER TABLE "patients" ADD COLUMN "phone" VARCHAR(255);',
      `UPDATE "patients" SET "phone" = 'it''s unknown' WHERE "phone" IS NULL;`,
      'ALTER TABLE "patients" ALTER COLUMN "phone" SET NOT NULL;',
    ]);
  });

  it("can't give several rows the same value when it's unique", () => {
    const after = patients({ name, code: { type: "varchar", unique: true } });
    for (const options of [{}, { fill: ["patients.code=x"] }]) {
      const [change] = compare(patients({ name }), after, options).changes;
      expect(problemWith(change, { count: 2 })?.reason).toBe("it has to be different in each of the 2 rows there");
    }
    expect(problemWith(compare(patients({ name }), after).changes[0], { count: 1 })?.solutions[0]).toContain("--fill");
    const filled = compare(patients({ name }), after, { fill: ["patients.code=x"] });
    expect(problemWith(filled.changes[0], { count: 1 })).toBeUndefined();
  });

  it("gets the current time when it's a timestamp that AdminX fills in", () => {
    const { changes, sql } = compare(patients({ name }), patients({ name }, { timestamps: true }));
    expect(sql).toEqual([
      'ALTER TABLE "patients" ADD COLUMN "created_at" TIMESTAMPTZ NOT NULL DEFAULT now();',
      'ALTER TABLE "patients" ADD COLUMN "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now();',
    ]);
    expect(changes[0].summary).toContain("with the current time in the rows there");
    expect(changes.every(({ checks, problem }) => !checks && !problem)).toBe(true);
  });

  it("isn't made at startup, and neither is an index that needs it", () => {
    const { changes } = compare(patients({ name }), patients({ name, phone: { ...optional, indexed: true } }));
    expect(changes.map(({ summary, automatic }) => [summary, automatic ?? false])).toEqual([
      ["add the column phone (VARCHAR(255))", false],
      ["add the index idx_patients_phone", false],
    ]);
  });
});

describe("a column that changed", () => {
  it.each<[string, DbConfig, DbConfig, string[]]>([
    [
      "to a wider type",
      { type: "smallint" },
      { type: "integer" },
      ['ALTER TABLE "patients" ALTER COLUMN "x" TYPE INTEGER;'],
    ],
    [
      "from text to a number",
      { type: "varchar" },
      { type: "float" },
      [`ALTER TABLE "patients" ALTER COLUMN "x" TYPE DOUBLE PRECISION USING NULLIF(btrim("x"), '')::DOUBLE PRECISION;`],
    ],
    [
      "from a date to a time",
      { type: "date" },
      { type: "timestamptz" },
      [`ALTER TABLE "patients" ALTER COLUMN "x" TYPE TIMESTAMPTZ USING "x"::TIMESTAMP AT TIME ZONE 'UTC';`],
    ],
    [
      "to one that may be empty",
      { type: "varchar" },
      { type: "varchar", nullable: true },
      ['ALTER TABLE "patients" ALTER COLUMN "x" DROP NOT NULL;'],
    ],
    [
      "to one that's required",
      { type: "varchar", nullable: true },
      { type: "varchar" },
      ['ALTER TABLE "patients" ALTER COLUMN "x" SET NOT NULL;'],
    ],
    [
      "to one that's unique",
      { type: "varchar" },
      { type: "varchar", unique: true },
      ['ALTER TABLE "patients" ADD UNIQUE ("x");'],
    ],
    [
      "from one that's unique",
      { type: "varchar", unique: true },
      { type: "varchar" },
      ['ALTER TABLE "patients" DROP CONSTRAINT "patients_x_key";'],
    ],
    [
      "from one that's unique to one that's indexed",
      { type: "varchar", unique: true },
      { type: "varchar", indexed: true },
      [
        'ALTER TABLE "patients" DROP CONSTRAINT "patients_x_key";',
        'CREATE INDEX IF NOT EXISTS "idx_patients_x" ON "patients" ("x");',
      ],
    ],
    [
      "to a timestamp that AdminX fills in",
      { type: "timestamptz", nullable: true },
      { type: "timestamptz", autoTimestamp: "create" },
      [
        'ALTER TABLE "patients" ALTER COLUMN "x" SET DEFAULT now();',
        'UPDATE "patients" SET "x" = now() WHERE "x" IS NULL;',
        'ALTER TABLE "patients" ALTER COLUMN "x" SET NOT NULL;',
      ],
    ],
  ])("%s", (_name, before, after, sql) => {
    expect(compare(patients({ x: before }), patients({ x: after })).sql).toEqual(sql);
  });

  it("is allowed what the new definition allows before its type changes, because the values may need that", () => {
    const after = patients({ x: { type: "integer", nullable: true } });
    expect(compare(patients({ x: { type: "varchar", unique: true } }), after).summaries).toEqual([
      "let x be in more than one row",
      "let x be empty",
      "change the type of x from VARCHAR(255) to INTEGER",
    ]);
  });

  it("isn't given the current time any more when the definition doesn't ask for it", () => {
    const before = patients({ x: { type: "timestamptz", autoTimestamp: "create" } });
    expect(compare(before, patients({ x: { type: "timestamptz", nullable: true } }))).toMatchObject({
      summaries: ["stop giving x the current time in new rows", "let x be empty"],
      sql: [
        'ALTER TABLE "patients" ALTER COLUMN "x" DROP DEFAULT;',
        'ALTER TABLE "patients" ALTER COLUMN "x" DROP NOT NULL;',
      ],
    });
    // A default has to go before the type changes: the current time doesn't fit every type.
    expect(compare(before, patients({ x: { type: "text" } })).summaries).toEqual([
      "stop giving x the current time in new rows",
      "change the type of x from TIMESTAMPTZ to TEXT",
    ]);
  });

  it("keeps a type that holds more than the definition asks for", () => {
    const { changes, notes } = compare(patients({ x: { type: "text" } }), patients({ x: name }));
    expect(changes).toEqual([]);
    expect(notes).toEqual(["x stays TEXT, which holds every VARCHAR(255) value."]);
  });

  it("keeps a type that AdminX doesn't make", () => {
    const live = liveTable(patients({ price: { type: "float" } }));
    live.columns[1].type = "numeric(10,2)";
    const { changes, notes } = compare(live, patients({ price: { type: "float" } }));
    expect(changes).toEqual([]);
    expect(notes).toEqual(["price is numeric(10,2), a type that AdminX doesn't use. It stays as it is."]);
  });

  it("says what's wrong with values that can't change", () => {
    const [toDate] = compare(patients({ x: name }), patients({ x: { type: "date" } })).changes;
    expect(problemWith(toDate, { refused: 0, emptied: 0 })).toBeUndefined();
    expect(problemWith(toDate, { refused: 2, emptied: 0 })?.reason).toBe(
      "2 of its values can't be read as a date such as 2025-01-31",
    );
    expect(problemWith(toDate, { refused: 0, emptied: 3 })?.reason).toBe("it's required, and empty in 3 rows");

    const [toOptional] = compare(patients({ x: name }), patients({ x: { type: "date", nullable: true } })).changes;
    expect(problemWith(toOptional, { refused: 0, emptied: 3 })).toBeUndefined();
  });

  it("can't change when that would lose something, except when it's empty or starts over", () => {
    const [before, after] = [patients({ x: { type: "timestamptz" } }), patients({ x: { type: "date" } })];
    const { changes, sql } = compare(before, after);
    expect(changes[0].checks?.[0].sql).toBe('SELECT count("x") AS count FROM "patients"');
    expect(problemWith(changes[0], { count: 1 })).toEqual({
      reason: "AdminX can't turn TIMESTAMPTZ values into DATE ones without losing or guessing something",
      solutions: [
        "keep the old field, and add another one for the new values",
        "delete its values and start with an empty column: --drop patients.x",
      ],
    });
    expect(problemWith(changes[0], { count: 0 })).toBeUndefined();
    // It fails if there's a value after all.
    expect(sql).toEqual([
      `ALTER TABLE "patients" ALTER COLUMN "x" TYPE DATE USING ('Not converted: ' || "x"::TEXT)::DATE;`,
    ]);
    expect(compare(before, after, { drop: ["patients.x"], fill: ["patients.x=2025-01-31"] }).sql).toEqual([
      'ALTER TABLE "patients" DROP COLUMN "x";',
      'ALTER TABLE "patients" ADD COLUMN "x" DATE;',
      `UPDATE "patients" SET "x" = '2025-01-31' WHERE "x" IS NULL;`,
      'ALTER TABLE "patients" ALTER COLUMN "x" SET NOT NULL;',
    ]);
  });

  it("fills in what becomes empty when it changes", () => {
    const [before, after] = [patients({ x: name }), patients({ x: { type: "integer" } })];
    const { changes, sql } = compare(before, after, { fill: ["patients.x=0"] });
    expect(problemWith(changes[0], { refused: 0, emptied: 3 })).toBeUndefined();
    expect(sql).toEqual([
      'ALTER TABLE "patients" ALTER COLUMN "x" DROP NOT NULL;',
      `ALTER TABLE "patients" ALTER COLUMN "x" TYPE INTEGER USING NULLIF(btrim("x"), '')::INTEGER;`,
      'UPDATE "patients" SET "x" = 0 WHERE "x" IS NULL;',
      'ALTER TABLE "patients" ALTER COLUMN "x" SET NOT NULL;',
    ]);
  });
});

describe("the primary key", () => {
  const withId = (type: "uuid" | "integer" | "varchar" | "text" | "smallint") => patients({ id: { type }, name });

  it("keeps its type", () => {
    const { changes } = compare(withId("uuid"), withId("integer"));
    expect(changes).toMatchObject([
      { statements: [], problem: { reason: "it's the primary key, and other tables may refer to its values" } },
    ]);
    expect(compare(withId("smallint"), withId("integer")).changes[0].problem).toBeDefined();
    expect(compare(withId("varchar"), withId("text")).changes[0].problem).toBeUndefined();
  });

  it("is generated from now on when Postgres didn't", () => {
    const live = (type: "uuid" | "integer") => {
      const table = liveTable(withId(type));
      table.columns[0].filled = false;
      return table;
    };
    expect(compare(live("uuid"), withId("uuid")).sql).toEqual([
      'ALTER TABLE "patients" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();',
    ]);
    expect(compare(live("integer"), withId("integer")).sql).toEqual([
      'ALTER TABLE "patients" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY;',
      `SELECT setval(pg_get_serial_sequence('"patients"', 'id'), max("id")) FROM "patients";`,
    ]);
  });

  it("is made of the id column when the table has none, and stays another one", () => {
    const live = liveTable(withId("uuid"));
    live.columns[0].required = false;
    const key = live.indexes[0];
    live.indexes = [];
    const { changes, sql } = compare(live, withId("uuid"));
    expect(sql).toEqual(['ALTER TABLE "patients" ADD PRIMARY KEY ("id");']);
    expect(problemWith(changes[0], { count: 0 })).toBeUndefined();
    expect(problemWith(changes[0], { count: 2 })?.reason).toBe("2 rows have no id, or that of another row");

    live.indexes = [{ ...key, columns: ["name", "id"] }];
    expect(compare(live, withId("uuid"))).toMatchObject({
      changes: [],
      notes: [
        "The primary key is name, id, and stays that. AdminX finds a row by its id, so that has to be different in each.",
      ],
    });
  });

  it("can be a column with another name, and can't be a second one", () => {
    const live = liveTable(withId("uuid"));
    live.columns[0].name = "patient_id";
    live.indexes = live.indexes.map((index) => (index.primary ? { ...index, columns: ["patient_id"] } : index));
    expect(compare(live, withId("uuid")).changes[0].problem).toEqual({
      reason: "the table has another primary key, patient_id",
      solutions: ['use that one: set columnName to "patient_id" in the id\'s dbConfig'],
    });
    expect(compare(live, withId("uuid"), { rename: ["patients.patient_id=id"] }).sql).toEqual([
      'ALTER TABLE "patients" RENAME COLUMN "patient_id" TO "id";',
    ]);
  });

  it("can't be deleted", () => {
    expect(() => compare(withId("uuid"), withId("integer"), { drop: ["patients.id"] })).toThrow(
      "--drop patients.id: AdminX needs the primary key.",
    );
  });
});

describe("a column without a field", () => {
  const before = patients({ name, nickname: name, age: { type: "integer", nullable: true } });

  it("stays, and may be empty in new rows", () => {
    const { sql, summaries, notes } = compare(before, patients({ name }));
    expect(summaries).toEqual(["let nickname be empty in new rows, because the definition doesn't have it"]);
    expect(sql).toEqual(['ALTER TABLE "patients" ALTER COLUMN "nickname" DROP NOT NULL;']);
    expect(notes).toEqual([
      "The definition doesn't have nickname, age. They stay, with their values. To delete one: --drop patients.nickname",
    ]);
  });

  it("goes only when it's asked for", () => {
    const { summaries, sql, notes } = compare(before, patients({ name }), {
      drop: ["patients.nickname", "patients.age"],
    });
    expect(summaries).toEqual(["delete the column nickname and its values", "delete the column age and its values"]);
    expect(sql).toEqual([
      'ALTER TABLE "patients" DROP COLUMN "nickname";',
      'ALTER TABLE "patients" DROP COLUMN "age";',
    ]);
    expect(notes).toEqual([]);
  });

  it("isn't deleted while the definition has it", () => {
    expect(compare(before, before, { drop: ["patients.age", "patients.gone"] })).toMatchObject({
      changes: [],
      notes: [
        "age isn't deleted, because the definition has it. Remove the field first.",
        "There's no column gone to delete.",
      ],
    });
  });

  it("may be a field under its old name", () => {
    const after = patients({ name, phone: optional, code: optional, years: { type: "smallint", nullable: true } });
    const live = patients({
      name,
      code_name: optional,
      phone_number: optional,
      age: { type: "smallint", nullable: true },
    });
    expect(compare(live, after).notes.slice(1)).toEqual([
      "If phone is a new name for phone_number, keep its values: --rename patients.phone_number=phone",
      "If code is a new name for code_name, keep its values: --rename patients.code_name=code",
      "If years is a new name for age, keep its values: --rename patients.age=years",
    ]);
  });
});

describe("a renamed column", () => {
  const before = patients(
    { name, phoneNumber: { type: "varchar", unique: true }, wardCode: { type: "varchar", indexed: true } },
    { indexes: [{ fields: ["name", "phoneNumber"], unique: true }] },
  );
  const after = patients(
    { name, phone: { type: "varchar", unique: true }, ward: { type: "varchar", indexed: true } },
    { indexes: [{ fields: ["name", "phone"], unique: true }] },
  );
  const rename = ["patients.phone_number=phone", "patients.ward_code=ward"];

  it("keeps its values, and its indexes get the names they'd have now", () => {
    const { sql, notes } = compare(before, after, { rename });
    expect(sql).toEqual([
      'ALTER TABLE "patients" RENAME COLUMN "phone_number" TO "phone";',
      'ALTER INDEX "patients_phone_number_key" RENAME TO "patients_phone_key";',
      'ALTER INDEX "uq_patients_name_phone_number" RENAME TO "uq_patients_name_phone";',
      'ALTER TABLE "patients" RENAME COLUMN "ward_code" TO "ward";',
      'ALTER INDEX "idx_patients_ward_code" RENAME TO "idx_patients_ward";',
    ]);
    expect(notes).toEqual([]);
  });

  it("can change in other ways too, and is checked under the name it has", () => {
    const { changes, sql } = compare(patients({ years: name }), patients({ age: { type: "integer", unique: true } }), {
      rename: ["patients.years=age"],
    });
    expect(sql).toEqual([
      'ALTER TABLE "patients" RENAME COLUMN "years" TO "age";',
      `ALTER TABLE "patients" ALTER COLUMN "age" TYPE INTEGER USING NULLIF(btrim("age"), '')::INTEGER;`,
      'ALTER TABLE "patients" ADD UNIQUE ("age");',
    ]);
    const checks = changes.flatMap((change) => change.checks?.map(({ sql: query }) => query) ?? []);
    expect(checks).toHaveLength(2);
    for (const check of checks) {
      expect(check).toContain('"years"');
      expect(check).not.toContain('"age"');
    }
  });

  it("is only noted when it has its new name already, so a deployment can ask each time", () => {
    expect(compare(after, after, { rename })).toMatchObject({
      changes: [],
      notes: [
        "There's no column phone_number to rename. The table has phone already.",
        "There's no column ward_code to rename. The table has ward already.",
      ],
    });
  });

  it("stops everything when it can't be what was meant", () => {
    const refusals: Array<[string, string]> = [
      ["patients.phone_nmber=phone", "the table has no column phone_nmber. Did you mean phone_number?"],
      ["patients.fax=phone", "the table has no column fax. It has id, name, phone_number, ward_code."],
      ["patients.name=phone", "the definition still has name. Rename the field there first."],
      ["patients.phone_number=name", "the table has both columns. Delete the one that's empty yourself first."],
    ];
    for (const [text, message] of refusals) {
      expect(() => compare(before, after, { rename: [text] })).toThrow(`--rename ${text}: ${message}`);
    }
  });
});

describe("indexes", () => {
  const plain = patients({ name, phone: optional });
  const withIndexes = (...indexes: Array<{ fields: string[]; unique?: boolean }>) =>
    patients({ name, phone: optional }, { indexes });

  it("are added at startup when their columns are there", () => {
    const { changes, sql } = compare(plain, withIndexes({ fields: ["name", "phone"], unique: true }));
    expect(sql).toEqual([
      'CREATE UNIQUE INDEX IF NOT EXISTS "uq_patients_name_phone" ON "patients" ("name", "phone");',
    ]);
    expect(changes[0].automatic).toBe(true);
    expect(changes[0].checks?.[0].sql).toBe(
      'SELECT count(*) AS count FROM (SELECT FROM "patients" WHERE "name" IS NOT NULL AND "phone" IS NOT NULL GROUP BY "name", "phone" HAVING count(*) > 1) AS repeated',
    );
    expect(problemWith(changes[0], { count: 2 })?.solutions[0]).toBe(
      'correct those rows first. To find them: SELECT "name", "phone", count(*) FROM "patients" WHERE "name" IS NOT NULL AND "phone" IS NOT NULL GROUP BY "name", "phone" HAVING count(*) > 1;',
    );
  });

  it("are checked for what the rows will have, not for what they have now", () => {
    const definition = (code: DbConfig, more: Record<string, DbConfig> = {}) =>
      patients({ code, ...more }, { indexes: [{ fields: ["code", ...Object.keys(more)], unique: true }] });
    const queries = (changes: Change[]) =>
      changes
        .flatMap(({ checks = [] }) => checks.map(({ sql, values }) => ({ sql, values })))
        .filter((check) => {
          return check.sql.includes("GROUP BY");
        });
    const repeats = (...becomes: string[]) =>
      `SELECT count(*) AS count FROM (SELECT FROM "patients" WHERE ${becomes.map((value) => `${value} IS NOT NULL`).join(" AND ")} GROUP BY ${becomes.join(", ")} HAVING count(*) > 1) AS repeated`;

    // " 7 " and "7" are different texts, and the same number.
    const toNumber = compare(definition(name), definition({ type: "integer" }));
    expect(toNumber.summaries).toEqual(["change the type of code from VARCHAR(255) to INTEGER"]);
    expect(queries(toNumber.changes)).toEqual([{ sql: repeats(`(NULLIF(btrim("code"), '')::INTEGER)`), values: [] }]);

    // Rows without a value get the same one.
    const filled = compare(definition(optional), definition(name), { fill: ["patients.code=none"] });
    expect(queries(filled.changes)).toEqual([{ sql: repeats('COALESCE("code", $1::VARCHAR(255))'), values: ["none"] }]);
    expect(problemWith(filled.changes[0], { count: 1 })).toEqual({
      reason: "1 value would be in more than one row",
      solutions: [expect.stringContaining(`GROUP BY COALESCE("code", 'none'::VARCHAR(255)) HAVING`)],
    });

    // So do all rows in a new column.
    const added = compare(patients({ code: name }), definition(name, { ward: { type: "integer" } }), {
      fill: ["patients.ward=1"],
    });
    expect(queries(added.changes)).toEqual([{ sql: repeats('"code"', "$1::INTEGER"), values: [1] }]);
    // A new column that's empty can't repeat anything.
    const empty = compare(patients({ code: name }), definition(name, { ward: { type: "integer", nullable: true } }));
    expect(queries(empty.changes)).toEqual([]);
  });

  it("don't need the name AdminX gives them", () => {
    const live = liveTable(withIndexes({ fields: ["name"] }, { fields: ["phone"], unique: true }));
    live.indexes = live.indexes.map((index) => (index.primary ? index : { ...index, name: `my_${index.name}` }));
    const wanted = withIndexes({ fields: ["name"] }, { fields: ["phone"], unique: true });
    expect(compare(live, wanted)).toMatchObject({ changes: [], notes: [] });
    // A unique index serves a query as well as any other, and another one doesn't keep values unique.
    expect(compare(live, withIndexes({ fields: ["name"] }, { fields: ["phone"] })).changes).toEqual([]);
    const unique = withIndexes({ fields: ["name"], unique: true }, { fields: ["phone"], unique: true });
    expect(compare(live, unique).summaries).toEqual(["add the unique index uq_patients_name"]);
  });

  it("don't count when they're for some rows, or for something other than whole columns", () => {
    const live = liveTable(withIndexes({ fields: ["name"] }));
    live.indexes = live.indexes.map((index) => (index.primary ? index : { ...index, name: "some_rows", plain: false }));
    expect(compare(live, withIndexes({ fields: ["name"] })).summaries).toEqual(["add the index idx_patients_name"]);
  });

  it("stay when the definition doesn't ask for them, unless they refuse rows that it allows", () => {
    const { sql, notes, summaries } = compare(
      withIndexes({ fields: ["name"] }, { fields: ["phone", "name"], unique: true }),
      plain,
    );
    expect(summaries).toEqual(["let the same phone and name be in more than one row"]);
    expect(sql).toEqual(['DROP INDEX "uq_patients_phone_name";']);
    expect(notes).toEqual([
      'The definition doesn\'t ask for the index idx_patients_name. It stays. To delete it: DROP INDEX "idx_patients_name";',
    ]);
  });

  it("stay when AdminX didn't make them", () => {
    const live = liveTable(patients({ name: { type: "varchar", unique: true }, phone: optional }));
    live.indexes = live.indexes.map((index) => (index.primary ? index : { ...index, name: "one_name_each" }));
    expect(compare(live, plain)).toMatchObject({
      changes: [],
      notes: [
        "one_name_each keeps name unique, which the definition doesn't ask for. It stays, because AdminX didn't make it.",
      ],
    });
  });

  it("get another name when a different index has theirs", () => {
    const entity = (key: string, column: string) =>
      resolveEntity({ key, fields: [{ key: column, dbConfig: { type: "varchar", indexed: true } }] });
    // Both would be idx_a_b_c, and indexes share the schema's names.
    const entities = [entity("a_b", "c"), entity("a", "b_c")];
    const sql = compareTables(entities, []).flatMap(({ changes }) => changes[0].statements.map(toSql));
    expect(sql[1]).toBe('CREATE INDEX IF NOT EXISTS "idx_a_b_c" ON "a_b" ("c");');
    expect(sql[3]).toMatch(/^CREATE INDEX IF NOT EXISTS "idx_a_b_c_[0-9a-f]{10}" ON "a" \("b_c"\);$/);
  });
});

describe("names", () => {
  it("are what Postgres calls a unique constraint, cut to fit", () => {
    expect(uniqueConstraintName("patients", "email")).toBe("patients_email_key");
    expect(uniqueConstraintName("a".repeat(60), "b".repeat(50))).toBe(`${"a".repeat(29)}_${"b".repeat(29)}_key`);
    expect(uniqueConstraintName("a".repeat(60), "c")).toBe(`${"a".repeat(57)}_c_key`);
  });

  it("to look up are the tables' and their indexes'", () => {
    const entity = patients({ name: { type: "varchar", indexed: true }, code: { type: "varchar", unique: true } });
    expect(namesOf([entity, entity])).toEqual(["patients", "idx_patients_name", "patients_code_key"]);
  });

  it("from the database can have any characters, and stay inside their quotes, comments and options", () => {
    const odd = `it's "new"\nDROP TABLE patients; --`;
    const live = liveTable(patients({ name }));
    live.columns.push({ name: odd, type: "text", required: true, filled: false, stamped: false });
    const quoted = `"it's ""new""\nDROP TABLE patients; --"`;

    const kept = compare(live, patients({ name }));
    expect(kept.sql).toEqual([`ALTER TABLE "patients" ALTER COLUMN ${quoted} DROP NOT NULL;`]);
    expect(kept.summaries[0]).not.toContain("\n");
    expect(kept.notes[0]).toContain(`--drop 'patients.it'\\''s "new"`);

    const renamed = compare(live, patients({ name, title: { type: "text" } }), { rename: [`patients.${odd}=title`] });
    expect(renamed.sql).toEqual([`ALTER TABLE "patients" RENAME COLUMN ${quoted} TO "title";`]);
    expect(renamed.summaries[0]).not.toContain("\n");
  });
});
