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

const uuid = { type: "uuid" } as const;
const visits = entity("visits", [{ key: "patientId", dbConfig: { ...uuid, references: "patients" } }]);
const failWith =
  (code: string, message = code) =>
  () => {
    throw Object.assign(new Error(message), { code });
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

  it("creates a table after the ones it refers to, new or not", async () => {
    const { statements, warnings } = await sync([visits, patients], []);
    expect(statements.map((sql) => sql.split("\n")[0])).toEqual([
      'CREATE TABLE IF NOT EXISTS "patients" (',
      'CREATE TABLE IF NOT EXISTS "visits" (',
      'CREATE INDEX IF NOT EXISTS "idx_visits_patient_id" ON "visits" ("patient_id");',
    ]);
    expect(warnings).toEqual([]);
    const added = await sync([visits, patients], [liveTable(patients)]);
    expect(added.statements[0]).toContain('"patient_id" UUID NOT NULL REFERENCES "patients" ("id")');
  });

  it("adds the last foreign keys once all tables are there, when they refer to each other", async () => {
    const teams = entity("teams", [{ key: "leadId", dbConfig: { ...uuid, nullable: true, references: "members" } }]);
    const members = entity("members", [{ key: "teamId", dbConfig: { ...uuid, references: "teams" } }]);
    const add =
      'ALTER TABLE "members" ADD CONSTRAINT "members_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams" ("id");';
    const { statements, warnings } = await sync([teams, members], []);
    expect(statements.at(-1)).toBe(add);
    expect(warnings).toEqual([]);

    // Another server that starts at the same time has added it, or holds the table that this one waits for.
    const duplicate = await sync([teams, members], [], (sql) => sql === add && failWith("42710")());
    expect(duplicate.warnings).toEqual([]);
    let deadlocks = 0;
    const retried = await sync([teams, members], [], (sql) => sql === add && ++deadlocks < 3 && failWith("40P01")());
    expect(retried.statements.filter((sql) => sql === add)).toHaveLength(3);
    expect(retried.warnings).toEqual([]);
    await expect(sync([teams, members], [], failWith("40P01", "deadlock detected"))).rejects.toThrow("deadlock");
  });

  it("creates a table without what Postgres doesn't let it refer to, and says so", async () => {
    // The other table can belong to someone else.
    const refuse = (sql: string) =>
      sql.includes("REFERENCES") && failWith("42501", "permission denied for table patients")();
    const { statements, warnings } = await sync([patients, visits], [liveTable(patients)], refuse);
    expect(statements.slice(1).map((sql) => sql.split("\n")[0])).toEqual([
      'CREATE TABLE IF NOT EXISTS "visits" (',
      'CREATE INDEX IF NOT EXISTS "idx_visits_patient_id" ON "visits" ("patient_id");',
    ]);
    expect(statements[1]).not.toContain("REFERENCES");
    expect(warnings).toEqual([
      'Table "visits" doesn\'t match its definition. `npx adminx migrate` would make patient_id refer to patients.',
    ]);
    // Only that is worth going on without.
    await expect(sync([patients, visits], [], failWith("53100", "disk full"))).rejects.toThrow("disk full");
  });

  it("never adds a foreign key to a table that exists", async () => {
    // It would change what deleting a patient does, and the rows may not allow it.
    const plain = entity("visits", [{ key: "patientId", dbConfig: { ...uuid, indexed: true } }]);
    const { statements, warnings } = await sync([patients, visits], [liveTable(patients), liveTable(plain)]);
    expect(statements).toEqual([]);
    expect(warnings).toEqual([
      'Table "visits" doesn\'t match its definition. `npx adminx migrate` would make patient_id refer to patients.',
    ]);
  });
});
