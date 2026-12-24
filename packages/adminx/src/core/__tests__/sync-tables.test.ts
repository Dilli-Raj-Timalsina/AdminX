import { describe, expect, it, vi } from "vitest";

import { resolveEntity } from "@/entities";
import { liveTable } from "@/migrate/__tests__/live";
import type { LiveTable } from "@/migrate/live-tables";
import { syncEntityTables } from "../sync-tables";

const entity = (key: string, fields: Parameters<typeof resolveEntity>[0]["fields"]) => resolveEntity({ key, fields });
const patients = entity("patients", [{ key: "name", dbConfig: { type: "varchar" } }]);

/** Syncs a database that has these tables. Returns the statements that ran, and what was logged. */
const sync = async (
  entities: Parameters<typeof syncEntityTables>[1],
  live: LiveTable[],
  run: (sql: string) => void = () => {},
) => {
  const statements: string[] = [];
  const query = async (sql: string) => {
    if (sql.includes("FROM pg_class")) return { rows: live as any[] };
    statements.push(sql);
    run(sql);
    return { rows: [] };
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  await syncEntityTables({ query }, entities, logger);
  return { statements, warnings: logger.warn.mock.calls.flat(), info: logger.info.mock.calls.flat() };
};

describe("syncEntityTables", () => {
  it("creates only what's missing", async () => {
    const doctors = entity("doctors", [{ key: "name", dbConfig: { type: "varchar", indexed: true } }]);
    const { statements, warnings, info } = await sync([patients, doctors], [liveTable(patients)]);
    expect(statements).toEqual([
      expect.stringMatching(/^CREATE TABLE IF NOT EXISTS "doctors"/),
      'CREATE INDEX IF NOT EXISTS "idx_doctors_name" ON "doctors" ("name");',
    ]);
    expect(warnings).toEqual([]);
    expect(info).toEqual(["Database tables ready: patients, doctors"]);
  });

  it("adds an index to a table that exists", async () => {
    const indexed = entity("patients", [{ key: "name", dbConfig: { type: "varchar", indexed: true } }]);
    const { statements, warnings } = await sync([indexed], [liveTable(patients)]);
    expect(statements).toEqual(['CREATE INDEX IF NOT EXISTS "idx_patients_name" ON "patients" ("name");']);
    expect(warnings).toEqual([]);
  });

  it("goes on when another server has just created the same table", async () => {
    const collide = vi.fn().mockImplementationOnce(() => {
      const message = 'duplicate key value violates unique constraint "pg_type_typname_nsp_index"';
      throw Object.assign(new Error(message), { code: "23505", schema: "pg_catalog" });
    });
    const { statements, warnings } = await sync([patients], [], collide);
    expect(statements).toEqual(Array(2).fill(expect.stringMatching(/^CREATE TABLE IF NOT EXISTS "patients"/)));
    expect(warnings).toEqual([]);
  });

  it("leaves the columns to `adminx migrate`, and says what it would do", async () => {
    // The index needs the new column, so it has to wait too. Creating it used to stop the app from starting.
    const changed = entity("patients", [
      { key: "name", dbConfig: { type: "varchar" } },
      { key: "phone", dbConfig: { type: "varchar", indexed: true } },
    ]);
    const { statements, warnings } = await sync([changed], [liveTable(patients)]);
    expect(statements).toEqual([]);
    expect(warnings).toEqual([
      'Table "patients" doesn\'t match its definition. `npx adminx migrate` would add the column phone (VARCHAR(255) NOT NULL); add the index idx_patients_phone.',
    ]);
  });

  it("starts without a unique index that the rows don't allow, and stops for any other failure", async () => {
    const unique = resolveEntity({
      key: "patients",
      dbConfig: { indexes: [{ fields: ["name"], unique: true }] },
      fields: [{ key: "name", dbConfig: { type: "varchar" } }],
    });
    const failWith = (code: string, message: string) => () => {
      throw Object.assign(new Error(message), { code });
    };
    const { statements, warnings } = await sync(
      [unique],
      [liveTable(patients)],
      failWith("23505", "could not create unique index"),
    );
    expect(statements).toHaveLength(1); // It takes a while on a large table, so it isn't tried again.
    expect(warnings).toEqual([
      'Table "patients" doesn\'t match its definition. `npx adminx migrate` would add the unique index uq_patients_name.',
    ]);
    await expect(sync([unique], [liveTable(patients)], failWith("42501", "must be owner"))).rejects.toThrow(
      "must be owner",
    );
  });
});
