import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { exampleEntities } from "@/__tests__/example-entities";
import { CodeEntity, CounterEntity, EveryTypeEntity, ProductEntity } from "@/__tests__/fixtures";
import { type EntityDefinition, type FieldDefinition, findEntityProblems, resolveEntity } from "@/entities";
import { arbitraryDefinition } from "@/entities/__tests__/arbitrary-definition";
import { type Change, compareTables, inOrder, namesOf } from "../compare";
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

  it("finds nothing to change in the tables it made for the example entities together", () => {
    const live = exampleEntities.map((entity) => liveTable(entity, exampleEntities));
    expect(live.flatMap(({ foreignKeys }) => foreignKeys.map(({ name }) => name))).toEqual([
      "posts_author_id_fkey",
      "insights_created_by_fkey",
      "books_author_id_fkey",
    ]);
    for (const { changes, notes } of compareTables(exampleEntities, live))
      expect({ changes, notes }).toEqual({ changes: [], notes: [] });
  });

  it("finds nothing to change in the table of any definition", () => {
    fc.assert(
      fc.property(arbitraryDefinition, (definition) => {
        if (findEntityProblems([definition], undefined, { partial: true }).length) return;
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

  it("gets the current time where text was empty when it becomes a timestamp that AdminX fills in", () => {
    const after = patients({ x: { type: "date", autoTimestamp: "create" } });
    const filledIn = [
      'ALTER TABLE "patients" ALTER COLUMN "x" SET DEFAULT now();',
      'UPDATE "patients" SET "x" = now() WHERE "x" IS NULL;',
      'ALTER TABLE "patients" ALTER COLUMN "x" SET NOT NULL;',
    ];
    const toDate = expect.stringContaining('ALTER COLUMN "x" TYPE DATE USING');

    const fromOptional = compare(patients({ x: optional }), after);
    expect(fromOptional.sql).toEqual([toDate, ...filledIn]);
    expect(problemWith(fromOptional.changes[0], { refused: 0, emptied: 3 })).toBeUndefined();
    expect(problemWith(fromOptional.changes[0], { refused: 1, emptied: 3 })?.reason).toContain(
      "can't be read as a date",
    );

    const fromRequired = compare(patients({ x: name }), after);
    expect(fromRequired.sql).toEqual(['ALTER TABLE "patients" ALTER COLUMN "x" DROP NOT NULL;', toDate, ...filledIn]);
    expect(problemWith(fromRequired.changes[0], { refused: 0, emptied: 3 })).toBeUndefined();

    // It stays empty when it may be.
    const toOptional = compare(patients({ x: name }), patients({ x: { ...after.fields[1].dbConfig, nullable: true } }));
    expect(toOptional.sql).toEqual(['ALTER TABLE "patients" ALTER COLUMN "x" DROP NOT NULL;', toDate, filledIn[0]]);
    expect(problemWith(toOptional.changes[1], { refused: 0, emptied: 3 })).toBeUndefined();
  });

  it("stays required when no value can become empty", () => {
    const [before, after] = [{ type: "date" }, { type: "timestamptz", autoTimestamp: "create" }] satisfies DbConfig[];
    expect(compare(patients({ x: before }), patients({ x: after })).sql).toEqual([
      `ALTER TABLE "patients" ALTER COLUMN "x" TYPE TIMESTAMPTZ USING "x"::TIMESTAMP AT TIME ZONE 'UTC';`,
      'ALTER TABLE "patients" ALTER COLUMN "x" SET DEFAULT now();',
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

describe("a reference", () => {
  const entity = (key: string, columns: Record<string, DbConfig>, tableName?: string) =>
    resolveEntity({
      key,
      ...(tableName && { dbConfig: { tableName } }),
      fields: Object.entries(columns).map(([column, dbConfig]) => ({ key: column, dbConfig })),
    });
  const doctors = entity("doctors", { name });
  const nurses = entity("nurses", { name });
  const to = (references: string, more: Partial<DbConfig> = {}): DbConfig => ({ type: "uuid", references, ...more });
  const visits = (dbConfig: DbConfig) => entity("visits", { staffId: dbConfig });
  const plain = visits({ type: "uuid", indexed: true });

  /** Compares the tables that AdminX made for some definitions with others. Lists the changes in the order they're made in. */
  const compareAll = (
    before: ReturnType<typeof entity>[],
    after: ReturnType<typeof entity>[],
    options: RequestOptions = {},
    change: (live: LiveTable[]) => void = () => {},
  ) => {
    const live = before.map((one) => liveTable(one, before));
    change(live);
    const tables = compareTables(after, live, readRequests(after, options));
    const ordered = inOrder(tables);
    return {
      changes: ordered.map((one) => one.change),
      summaries: ordered.map((one) => `${one.table}: ${one.change.summary}`),
      sql: ordered.flatMap((one) => one.change.statements.map(toSql)),
      notes: tables.flatMap(({ notes }) => notes),
    };
  };

  it("is made for a column that's there, once its rows refer to nothing else", () => {
    const { changes, sql, summaries, notes } = compareAll([doctors, plain], [doctors, visits(to("doctors"))]);
    expect(summaries).toEqual(["visits: make staff_id refer to doctors"]);
    expect(sql).toEqual(['ALTER TABLE "visits" ADD FOREIGN KEY ("staff_id") REFERENCES "doctors" ("id");']);
    expect(notes).toEqual([]);
    expect(changes[0].automatic).toBeUndefined();
    const stray =
      'FROM (SELECT "staff_id" AS value FROM "visits") AS given WHERE given.value IS NOT NULL AND NOT EXISTS (SELECT FROM "doctors" AS record WHERE record."id" = given.value)';
    expect(changes[0].checks).toEqual([
      { sql: `SELECT count(*) AS count ${stray}`, values: [], problem: expect.any(Function) },
    ]);
    expect(problemWith(changes[0], { count: 0 })).toBeUndefined();
    expect(problemWith(changes[0], { count: 1 })?.reason).toBe("1 row has a staff_id that no row of doctors has");
    expect(problemWith(changes[0], { count: 1200 })).toEqual({
      reason: "1,200 rows have a staff_id that no row of doctors has",
      solutions: [`correct those rows first. To find them: SELECT value, count(*) ${stray} GROUP BY value;`],
    });
  });

  it("can be emptied in the rows that refer to nothing, when it may be", () => {
    const before = visits({ type: "uuid", nullable: true, indexed: true });
    const { changes } = compareAll([doctors, before], [doctors, visits(to("doctors", { nullable: true }))]);
    expect(problemWith(changes[0], { count: 2 })?.solutions[1]).toBe(
      'empty it in those rows first: UPDATE "visits" AS stray SET "staff_id" = NULL WHERE stray."staff_id" IS NOT NULL AND NOT EXISTS (SELECT FROM "doctors" AS record WHERE record."id" = stray."staff_id");',
    );
  });

  it("comes with a new column, and with a new table", () => {
    const { sql, summaries } = compareAll(
      [entity("visits", {})],
      [visits(to("doctors", { nullable: true, onDelete: "set-null" })), doctors],
    );
    // The table that it refers to is created first.
    expect(summaries).toEqual([
      "doctors: create the table, with 2 columns",
      'visits: add the column staff_id (UUID REFERENCES "doctors" ("id") ON DELETE SET NULL)',
      "visits: add the index idx_visits_staff_id",
    ]);
    expect(sql[1]).toBe(
      'ALTER TABLE "visits" ADD COLUMN "staff_id" UUID REFERENCES "doctors" ("id") ON DELETE SET NULL;',
    );

    const created = compareAll([doctors], [visits(to("doctors")), doctors]);
    expect(created.sql[0]).toContain('"staff_id" UUID NOT NULL REFERENCES "doctors" ("id")');
    expect(created.changes[0].automatic).toBe(true);
    expect(created.changes[0].otherwise?.map(({ summary, automatic }) => [summary, automatic])).toEqual([
      ["create the table, with 2 columns", true],
      ["make staff_id refer to doctors", undefined],
    ]);
  });

  it("is checked with the value that a new column is filled with", () => {
    const uuid = "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";
    const options = { fill: [`visits.staff_id=${uuid}`] };
    const { changes, sql } = compareAll([entity("visits", {}), doctors], [visits(to("doctors")), doctors], options);
    expect(sql[0]).toBe('ALTER TABLE "visits" ADD COLUMN "staff_id" UUID REFERENCES "doctors" ("id");');
    expect(changes[0].checks).toEqual([
      expect.objectContaining({
        sql: 'SELECT count(*) AS count FROM (SELECT $1::UUID AS value FROM "visits") AS given WHERE given.value IS NOT NULL AND NOT EXISTS (SELECT FROM "doctors" AS record WHERE record."id" = given.value)',
        values: [uuid],
      }),
    ]);
    // Nobody can be in a table that's created only now.
    const toNew = compareAll([entity("visits", {})], [visits(to("doctors")), doctors], options);
    expect(toNew.changes[1].checks?.[0].sql).toBe(
      'SELECT count(*) AS count FROM (SELECT $1::UUID AS value FROM "visits") AS given WHERE given.value IS NOT NULL',
    );
  });

  it("moves to another table: away from the old one first, and to the new one last", () => {
    const { sql, summaries, changes } = compareAll(
      [doctors, nurses, visits(to("doctors"))],
      [doctors, nurses, visits(to("nurses", { nullable: true }))],
    );
    expect(summaries).toEqual([
      "visits: stop staff_id from referring to doctors",
      "visits: let staff_id be empty",
      "visits: make staff_id refer to nurses",
    ]);
    expect(sql[0]).toBe('ALTER TABLE "visits" DROP CONSTRAINT "visits_staff_id_fkey";');
    expect(changes[2].checks?.[0].sql).toContain('FROM "nurses" AS record');
  });

  it("changes what happens on delete in one step, under the name it has", () => {
    const after = [doctors, visits(to("doctors", { onDelete: "cascade" }))];
    const { sql, summaries, changes } = compareAll([doctors, visits(to("doctors"))], after);
    expect(summaries).toEqual(["visits: change onDelete of staff_id from restrict to cascade"]);
    expect(sql).toEqual([
      'ALTER TABLE "visits" DROP CONSTRAINT "visits_staff_id_fkey", ADD CONSTRAINT "visits_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "doctors" ("id") ON DELETE CASCADE;',
    ]);
    expect(changes[0].automatic).toBeUndefined();
    const renamed = compareAll([doctors, visits(to("doctors"))], after, {}, ([, live]) => {
      live.foreignKeys[0].name = "Visits' staff";
    });
    expect(renamed.sql[0]).toContain(`DROP CONSTRAINT "Visits' staff", ADD CONSTRAINT "Visits' staff" FOREIGN KEY`);
  });

  it("takes RESTRICT for what it is, and names what AdminX doesn't have", () => {
    const definition = [doctors, visits(to("doctors"))];
    const withDelete = (onDelete: string) =>
      compareAll(definition, definition, {}, ([, live]) => {
        live.foreignKeys[0].onDelete = onDelete;
      }).summaries;
    expect(withDelete("r")).toEqual([]);
    expect(withDelete("d")).toEqual(["visits: change onDelete of staff_id from set-default to restrict"]);
  });

  it("stays when the definition doesn't have it, and says how to use it", () => {
    const { changes, notes } = compareAll([doctors, visits(to("doctors"))], [doctors, plain]);
    expect(changes).toEqual([]);
    expect(notes).toEqual([
      'staff_id refers to doctors, which the definition doesn\'t say. It stays. For AdminX to use it, set references to "doctors" in its dbConfig. To stop it: ALTER TABLE "visits" DROP CONSTRAINT "visits_staff_id_fkey";',
    ]);
    // Another app's table, which has no entity.
    const other = compareAll([doctors, visits(to("doctors"))], [doctors, plain], {}, ([, live]) => {
      live.foreignKeys[0].table = "auth.users";
    });
    expect(other.notes).toEqual([
      'staff_id refers to "auth.users", which the definition doesn\'t say. It stays. To stop it: ALTER TABLE "visits" DROP CONSTRAINT "visits_staff_id_fkey";',
    ]);
  });

  it("isn't taken for one over several columns", () => {
    const { summaries, notes } = compareAll(
      [doctors, visits(to("doctors"))],
      [doctors, visits(to("doctors"))],
      {},
      ([, live]) => {
        live.foreignKeys[0].columns = ["staff_id", "id"];
        live.foreignKeys[0].targets = ["id", "name"];
      },
    );
    expect(summaries).toEqual(["visits: make staff_id refer to doctors"]);
    expect(notes).toEqual([]);
  });

  it("follows the columns at both ends when they get another name", () => {
    const people = resolveEntity({
      key: "doctors",
      fields: [{ key: "id", dbConfig: { type: "uuid", columnName: "doctor_no" } }],
    });
    const before = [people, visits(to("doctors"))];
    const after = [entity("doctors", {}), entity("visits", { doctorId: to("doctors") })];
    const options = { rename: ["doctors.doctor_no=id", "visits.staff_id=doctor_id"] };
    const { sql, summaries } = compareAll(before, after, options);
    expect(summaries).toEqual([
      "doctors: rename the column doctor_no to id",
      "visits: rename the column staff_id to doctor_id",
    ]);
    expect(sql).toEqual([
      'ALTER TABLE "doctors" RENAME COLUMN "doctor_no" TO "id";',
      'ALTER TABLE "visits" RENAME COLUMN "staff_id" TO "doctor_id";',
      'ALTER INDEX "idx_visits_staff_id" RENAME TO "idx_visits_doctor_id";',
      'ALTER TABLE "visits" RENAME CONSTRAINT "visits_staff_id_fkey" TO "visits_doctor_id_fkey";',
    ]);
    // One that's made in the same migration finds the id by the name it still has.
    const made = compareAll([people, plain], [entity("doctors", {}), visits(to("doctors"))], {
      rename: options.rename.slice(0, 1),
    });
    expect(made.summaries.at(-1)).toBe("visits: make staff_id refer to doctors");
    expect(made.changes.at(-1)?.checks?.[0].sql).toContain('WHERE record."doctor_no" = given.value');
  });

  it("goes with its column", () => {
    const { sql, notes } = compareAll([doctors, visits(to("doctors"))], [doctors, entity("visits", {})], {
      drop: ["visits.staff_id"],
    });
    expect(sql).toEqual(['ALTER TABLE "visits" DROP COLUMN "staff_id";']);
    expect(notes).toEqual([]);
  });

  it("is made after all other changes, with the values that the column gets", () => {
    const text = visits({ type: "varchar", nullable: true, indexed: true });
    const { summaries, changes } = compareAll([doctors, text], [doctors, visits(to("doctors", { nullable: true }))]);
    expect(summaries).toEqual([
      "visits: change the type of staff_id from VARCHAR(255) to UUID",
      "visits: make staff_id refer to doctors",
    ]);
    const [check] = changes[1].checks ?? [];
    expect(check.sql).toContain(`(SELECT (NULLIF(btrim("staff_id"), '')::UUID) AS value FROM "visits") AS given`);
    // The change of the type says which values can't be read, and emptying them isn't possible before it.
    expect(check.whenUnreadable).toBeUndefined();
    expect(check.problem({ count: 1 })?.solutions).toHaveLength(1);
  });

  it("ends when the column gets another kind of value", () => {
    const { summaries, sql, notes } = compareAll(
      [doctors, visits(to("doctors"))],
      [doctors, visits({ type: "integer", indexed: true })],
    );
    expect(summaries).toEqual([
      "visits: stop staff_id from referring to doctors",
      "visits: change the type of staff_id from UUID to INTEGER",
    ]);
    expect(sql[0]).toBe('ALTER TABLE "visits" DROP CONSTRAINT "visits_staff_id_fkey";');
    expect(notes).toEqual([]);

    // Postgres compares a whole number with a float, and still refuses a foreign key from the float.
    const numbered = resolveEntity({ key: "doctors", fields: [{ key: "id", dbConfig: { type: "integer" } }] });
    const measured = compareAll(
      [numbered, visits({ type: "integer", references: "doctors" })],
      [numbered, visits({ type: "float", indexed: true })],
    );
    expect(measured.summaries).toEqual([
      "visits: stop staff_id from referring to doctors",
      "visits: change the type of staff_id from INTEGER to DOUBLE PRECISION",
    ]);

    // Longer text can still be an id.
    const codes = resolveEntity({ key: "doctors", fields: [{ key: "id", dbConfig: { type: "varchar" } }] });
    const longer = compareAll(
      [codes, visits({ type: "varchar", references: "doctors" })],
      [codes, visits({ type: "text", indexed: true })],
    );
    expect(longer.summaries).toEqual(["visits: change the type of staff_id from VARCHAR(255) to TEXT"]);
    expect(longer.notes[0]).toContain("staff_id refers to doctors, which the definition doesn't say.");
  });

  it("isn't asked about when the ids can't be compared, which has a reason of its own", () => {
    const numbered = resolveEntity({ key: "doctors", fields: [{ key: "id", dbConfig: { type: "integer" } }] });
    const { changes } = compareAll([numbered, plain], [doctors, visits(to("doctors"))]);
    const reference = changes.at(-1);
    expect(reference?.summary).toBe("make staff_id refer to doctors");
    expect(reference?.checks).toEqual([]);
    expect(changes[0].problem?.reason).toContain("it's the primary key");
  });

  it("needs a unique id to refer to, and leaves a view alone", () => {
    const after = [doctors, visits(to("doctors"))];
    const another = compareAll([doctors, plain], after, {}, ([live]) => {
      live.indexes = [{ ...live.indexes[0], columns: ["name"] }];
    });
    expect(another.changes[0].problem).toEqual({
      reason: "the id of doctors isn't unique in the database, so a row can't be found by it",
      solutions: ['make it unique first: ALTER TABLE "doctors" ADD UNIQUE ("id");'],
    });
    // A UNIQUE constraint does, and stays: AdminX finds the rows by it.
    const unique = compareAll([doctors, plain], after, {}, ([live]) => {
      live.indexes.push({ ...live.indexes[0], name: "doctors_id_key", primary: false });
      live.indexes[0].columns = ["name"];
    });
    expect(unique.changes.map(({ summary, problem }) => [summary, problem])).toEqual([
      ["make staff_id refer to doctors", undefined],
    ]);

    const view = compareAll([doctors, plain], after, {}, ([live]) => {
      live.kind = "v";
    });
    expect(view.changes).toEqual([]);
    expect(view.notes).toEqual([
      "doctors is a view in the database. It stays as it is.",
      "Postgres doesn't check staff_id, because doctors is a view.",
    ]);
  });

  it("is made last when tables refer to each other", () => {
    const teams = entity("teams", { leadId: to("members", { nullable: true }) });
    const members = entity("members", { teamId: to("teams") });
    const created = compareAll([], [teams, members]);
    expect(created.summaries).toEqual([
      "members: create the table, with 2 columns",
      "teams: create the table, with 2 columns",
      "members: make team_id refer to teams",
    ]);
    expect(created.sql.at(-1)).toContain('ADD CONSTRAINT "members_team_id_fkey" FOREIGN KEY ("team_id")');
    expect(created.changes.every(({ automatic }) => automatic)).toBe(true);
    expect(compareAll([teams, members], [teams, members])).toMatchObject({ changes: [], notes: [] });
    // Only one of them is new.
    const added = compareAll([entity("teams", {})], [teams, members]);
    expect(added.summaries).toEqual([
      "members: create the table, with 2 columns",
      'teams: add the column lead_id (UUID REFERENCES "members" ("id"))',
      "teams: add the index idx_teams_lead_id",
    ]);
  });

  it("can be to a row of the same table", () => {
    const tree = entity("folders", { parentId: to("folders", { nullable: true, onDelete: "cascade" }) });
    expect(compareAll([], [tree]).sql[0]).toContain('"parent_id" UUID REFERENCES "folders" ("id") ON DELETE CASCADE');
    const added = compareAll([entity("folders", {})], [tree]);
    expect(added.sql[0]).toBe(
      'ALTER TABLE "folders" ADD COLUMN "parent_id" UUID REFERENCES "folders" ("id") ON DELETE CASCADE;',
    );
  });
});

describe("defaults", () => {
  const todo: DbConfig = { type: "varchar", default: "todo" };

  it("are added, changed and compared by what they are, not by how Postgres writes them", () => {
    expect(compare(patients({ status: name }), patients({ status: todo }))).toMatchObject({
      summaries: ["give status the default 'todo' in new rows"],
      sql: [`ALTER TABLE "patients" ALTER COLUMN "status" SET DEFAULT 'todo';`],
    });
    const live = liveTable(patients({ status: todo }));
    live.columns[1].default = "'todo'::character varying";
    expect(compare(live, patients({ status: todo }))).toMatchObject({ changes: [], notes: [] });
    expect(compare(live, patients({ status: { type: "varchar", default: "it's" } })).summaries).toEqual([
      "give status the default 'it''s' in new rows instead of 'todo'::character varying",
    ]);
  });

  it("that only the table has stay, with the SQL to remove them", () => {
    const { changes, notes } = compare(patients({ status: todo }), patients({ status: name }));
    expect(changes).toEqual([]);
    expect(notes).toEqual([
      `status has the default 'todo', which the definition doesn't say. It stays. To remove it: ALTER TABLE "patients" ALTER COLUMN "status" DROP DEFAULT;`,
    ]);
  });

  it("are what the rows there get in a new required column, so nothing has to be asked", () => {
    const { changes, summaries, sql } = compare(patients({}), patients({ status: todo }));
    expect(summaries).toEqual([
      "add the column status (VARCHAR(255) NOT NULL DEFAULT 'todo'), with its default in the rows there",
    ]);
    expect(sql).toEqual([`ALTER TABLE "patients" ADD COLUMN "status" VARCHAR(255) NOT NULL DEFAULT 'todo';`]);
    expect(changes[0].checks).toBeUndefined();
  });

  it("can't make rows collide in a unique index once their field is gone", () => {
    const indexes = [{ fields: ["name", "status"], unique: true }];
    const summariesWith = (status: DbConfig) =>
      compare(patients({ name, status }, { indexes }), patients({ name })).summaries;
    // The column stays, and new rows still get its default. Without one, they leave it empty, and nothing collides.
    expect(summariesWith(todo)).toEqual(["let the same name and status be in more than one row"]);
    // The rows of an import are all of one moment.
    const stamped: DbConfig = { type: "timestamptz", autoTimestamp: "create" };
    expect(summariesWith(stamped)).toEqual(["let the same name and status be in more than one row"]);
    expect(summariesWith(optional)).toEqual([]);
  });

  it.each(["date", "timestamp", "timestamptz"] as const)("give way to the current time in a %s", (type) => {
    const before = patients({ seenOn: { type, default: "2025-01-31" } });
    const after = patients({ seenOn: { type, autoTimestamp: "create" } });
    const { summaries, sql } = compare(before, after);
    expect(summaries).toEqual(["give seen_on the current time in new rows instead of '2025-01-31'"]);
    expect(sql).toEqual(['ALTER TABLE "patients" ALTER COLUMN "seen_on" SET DEFAULT now();']);

    // One that Postgres works out for each row stays: it can be the current time in other words.
    const live = liveTable(before);
    for (const column of live.columns) if (column.name === "seen_on") column.default = "CURRENT_TIMESTAMP";
    expect(compare(live, after).changes).toEqual([]);
  });

  it("give way to --fill in the rows there", () => {
    const { sql } = compare(patients({}), patients({ status: todo }), { fill: ["patients.status=old"] });
    expect(sql).toEqual([
      `ALTER TABLE "patients" ADD COLUMN "status" VARCHAR(255);`,
      `UPDATE "patients" SET "status" = 'old' WHERE "status" IS NULL;`,
      `ALTER TABLE "patients" ALTER COLUMN "status" SET NOT NULL;`,
      `ALTER TABLE "patients" ALTER COLUMN "status" SET DEFAULT 'todo';`,
    ]);
  });

  it("fill the empty rows of a column that becomes required", () => {
    const { changes, sql } = compare(patients({ status: optional }), patients({ status: todo }));
    expect(sql).toEqual([
      `ALTER TABLE "patients" ALTER COLUMN "status" SET DEFAULT 'todo';`,
      `UPDATE "patients" SET "status" = 'todo' WHERE "status" IS NULL;`,
      `ALTER TABLE "patients" ALTER COLUMN "status" SET NOT NULL;`,
    ]);
    expect(changes.flatMap(({ checks = [] }) => checks)).toEqual([]);
  });

  it("go before their column's type changes, which Postgres refuses otherwise", () => {
    const before = patients({ rank: { type: "varchar", default: "1" } });
    const { summaries, sql } = compare(before, patients({ rank: { type: "integer", default: 1 } }));
    expect(summaries[0]).toMatch(/from VARCHAR\(255\) to INTEGER, without its default '1'$/);
    expect(sql[0]).toBe(`ALTER TABLE "patients" ALTER COLUMN "rank" DROP DEFAULT;`);
    expect(sql.at(-1)).toBe(`ALTER TABLE "patients" ALTER COLUMN "rank" SET DEFAULT 1;`);
    const kept = compare(before, patients({ rank: { type: "text", default: "1" } }));
    expect(kept.sql.join()).not.toContain("DEFAULT");
  });
});

describe("names", () => {
  it("to look up are the tables' and their indexes'", () => {
    const entity = patients({ name: { type: "varchar", indexed: true }, code: { type: "varchar", unique: true } });
    expect(namesOf([entity, entity])).toEqual(["patients", "idx_patients_name", "patients_code_key"]);
  });

  it("from the database can have any characters, and stay inside their quotes, comments and options", () => {
    const odd = `it's "new"\nDROP TABLE patients; --`;
    const live = liveTable(patients({ name }));
    live.columns.push({ name: odd, type: "text", required: true, filled: false, stamped: false, default: null });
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
