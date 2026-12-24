import { describe, expect, it, vi } from "vitest";

import { type Database, createDatabase } from "@/core/database";
import { resolveEntity } from "@/entities";
import { silentLogger } from "@/logger";
import type { LiveTable } from "../live-tables";
import { applyMigration, changesOf, planMigration } from "../migration";
import { readRequests } from "../requests";
import { toSql } from "../statement";
import { liveTable } from "./live";

const patients = (...columns: string[]) =>
  resolveEntity({ key: "patients", fields: columns.map((key) => ({ key, dbConfig: { type: "varchar" as const } })) });

type Answer = (sql: string, values?: unknown[]) => unknown;
const isCatalog = (sql: string) => sql.includes("FROM pg_class");

/** A pool with one connection. It keeps the SQL it gets, and answers with `answer`, or with the tables it holds. */
const fakePool = (tables: () => LiveTable[], answer: Answer = () => []) => {
  const log: string[] = [];
  const query = async ({ text, values }: { text: string; values?: unknown[] }) => {
    log.push(isCatalog(text) ? "(catalog)" : text);
    return { rows: (isCatalog(text) ? tables() : (answer(text, values) ?? [])) as any[] };
  };
  const client = { query, on: vi.fn(), off: vi.fn(), release: vi.fn() };
  const pool = { query, connect: async () => client, totalCount: 1 };
  return { db: createDatabase(pool, silentLogger) as Required<Database>, log, client };
};

const fail = (code: string, message: string, more: object = {}) => {
  throw Object.assign(new Error(message), { code, ...more });
};

describe("planMigration", () => {
  it("asks the database only what the changes need to know", async () => {
    const { db, log } = fakePool(
      () => [liveTable(patients("name"))],
      () => [{ count: "3" }],
    );
    const [change] = changesOf(await planMigration(db.query, [patients("name", "phone")]));
    expect(change.problem?.reason).toBe("it's required, and the 3 rows there have no value for it");
    expect(log).toEqual(["(catalog)", 'SELECT count(*) AS count FROM "patients"']);
  });

  it("says the first thing that's in the way, whatever else is fine", async () => {
    const entity = (type: "varchar" | "integer") =>
      resolveEntity({ key: "patients", fields: [{ key: "age", dbConfig: { type, unique: true } }] });
    const { db } = fakePool(
      () => [liveTable(entity("varchar"))],
      (sql) => [sql.includes("AS repeated") ? { count: "0" } : { refused: "0", emptied: "2" }],
    );
    const [change] = changesOf(await planMigration(db.query, [entity("integer")]));
    expect(change.checks).toHaveLength(2);
    expect(change.problem?.reason).toBe("it's required, and empty in 2 rows");
  });

  it("takes Postgres's word for values it can't read, and passes other failures on", async () => {
    const entity = resolveEntity({ key: "patients", fields: [{ key: "age", dbConfig: { type: "integer" } }] });
    const live = () => [liveTable(patients("age"))];
    const unreadable = fakePool(live, () => fail("22P02", 'invalid input syntax for type integer: "abc"'));
    const [change] = changesOf(await planMigration(unreadable.db.query, [entity]));
    expect(change.problem).toEqual({
      reason: 'invalid input syntax for type integer: "abc"',
      solutions: ["correct the values like that first", expect.stringContaining("--drop patients.age")],
    });

    // Only the check of the type says so, not the one that looks for repeated values.
    const unique = resolveEntity({
      key: "patients",
      dbConfig: { indexes: [{ fields: ["age"], unique: true }] },
      fields: [{ key: "age", dbConfig: { type: "integer" } }],
    });
    const problems = changesOf(await planMigration(unreadable.db.query, [unique])).map(
      ({ problem }) => problem?.reason,
    );
    expect(problems).toEqual(['invalid input syntax for type integer: "abc"', undefined]);

    const gone = fakePool(live, () => fail("57P01", "terminating connection"));
    await expect(planMigration(gone.db.query, [entity])).rejects.toThrow("terminating connection");
  });
});

describe("applyMigration", () => {
  const entities = [patients("name", "phone")];
  const plan = async (pool: ReturnType<typeof fakePool>) =>
    planMigration(pool.db.query, entities, readRequests(entities, { fill: ["patients.phone=none"] }));

  it("makes every change in one transaction, with values as parameters", async () => {
    const values: unknown[] = [];
    const pool = fakePool(
      () => [liveTable(patients("name"))],
      (_sql, bound) => {
        if (bound) values.push(bound);
      },
    );
    const migration = await plan(pool);
    pool.log.length = 0;
    expect(await applyMigration(pool.db.transaction, migration)).toBe(true);
    expect(pool.log).toEqual([
      "BEGIN",
      "SET LOCAL lock_timeout = '5min'",
      "SELECT pg_advisory_xact_lock($1)",
      "(catalog)",
      "SET LOCAL lock_timeout = '10s'",
      'ALTER TABLE "patients" ADD COLUMN "phone" VARCHAR(255);',
      'UPDATE "patients" SET "phone" = $1 WHERE "phone" IS NULL;',
      'ALTER TABLE "patients" ALTER COLUMN "phone" SET NOT NULL;',
      "COMMIT",
    ]);
    expect(values).toEqual([[expect.any(Number)], ["none"]]);
    expect(pool.client.release).toHaveBeenCalledWith(false);
  });

  it("changes nothing when the tables aren't what they were", async () => {
    let live = [liveTable(patients("name"))];
    const pool = fakePool(() => live);
    const migration = await plan(pool);
    live = [liveTable(patients("name", "phone"))];
    expect(await applyMigration(pool.db.transaction, migration)).toBe(false);
    expect(pool.log.join()).not.toContain("ALTER TABLE");
  });

  it("takes everything back when a statement fails, and says which one", async () => {
    const pool = fakePool(
      () => [liveTable(patients("name"))],
      (sql) => {
        if (sql.includes("SET NOT NULL")) fail("23502", "column contains null values", { hint: "Fill them in." });
      },
    );
    const migration = await plan(pool);
    await expect(applyMigration(pool.db.transaction, migration)).rejects.toThrow(
      'Nothing was changed. Postgres refused this:\n\nALTER TABLE "patients" ALTER COLUMN "phone" SET NOT NULL;\n\ncolumn contains null values\nFill them in.',
    );
    expect(pool.log.at(-1)).toBe("ROLLBACK");
  });

  it("doesn't wait forever for another migration, or for a table that's in use", async () => {
    const timeOut = () => fail("55P03", "canceling statement due to lock timeout");
    for (const [what, message] of [
      ["pg_advisory_xact_lock", "Another migration of this database is running"],
      ["ADD COLUMN", "Something else is using the table"],
    ]) {
      const pool = fakePool(
        () => [liveTable(patients("name"))],
        (sql) => {
          if (sql.includes(what)) timeOut();
        },
      );
      await expect(applyMigration(pool.db.transaction, await plan(pool))).rejects.toThrow(message);
      expect(pool.log.at(-1)).toBe("ROLLBACK");
    }
  });
});

describe("toSql", () => {
  it.each<[unknown, string]>([
    ["it's", "'it''s'"],
    ["a\\b", "E'a\\\\b'"],
    ["$1", "'$1'"],
    ["$&", "'$&'"],
    [-1.5, "-1.5"],
    [true, "true"],
    [new Date("2025-01-31T09:30:00Z"), "'2025-01-31T09:30:00.000Z'"],
    [["a"], `'["a"]'`],
  ])("writes %j into the statement", (value, text) => {
    expect(toSql({ sql: "UPDATE t SET x = $1 WHERE x IS NULL;", values: [value] })).toBe(
      `UPDATE t SET x = ${text} WHERE x IS NULL;`,
    );
  });

  it("writes each value in its own place, and leaves names and texts alone", () => {
    expect(toSql({ sql: 'ALTER TABLE t DROP COLUMN "price$1";' })).toBe('ALTER TABLE t DROP COLUMN "price$1";');
    expect(toSql({ sql: `SELECT $2, "a""$1", '$1''$1', $1;`, values: ["one", 2] })).toBe(
      `SELECT 2, "a""$1", '$1''$1', 'one';`,
    );
  });
});
