import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type EntityDefinition, resolveEntity } from "@/entities";
import { liveTable } from "@/migrate/__tests__/live";
import type { LiveTable } from "@/migrate/live-tables";
import { type MigrateOptions, migrate } from "../migrate";

const name = { key: "name", dbConfig: { type: "varchar" as const } };
const phone = { key: "phone", dbConfig: { type: "varchar" as const, nullable: true } };
const tableOf = (...fields: EntityDefinition["fields"]) => liveTable(resolveEntity({ key: "patients", fields }));

let dir: string;
let live: LiveTable[];
/** The statements that ran in a transaction. */
let ran: string[];
let rows: number;

const query = async ({ text }: { text: string }) => {
  if (text.includes("FROM pg_class")) return { rows: live };
  return { rows: text.includes("count(*)") ? [{ count: String(rows) }] : [] };
};
const client = {
  query: async (config: { text: string }) => {
    if (/^(ALTER|CREATE|UPDATE)/.test(config.text)) ran.push(config.text);
    return query(config);
  },
  on: () => {},
  off: () => {},
  release: () => {},
};
const pool = {
  query,
  connect: async () => client,
  totalCount: 0,
  options: { host: "db", port: 5432, database: "clinic" },
};

/** Runs the command in a project with these fields, and returns what it printed. */
const run = async (
  fields: EntityDefinition["fields"],
  options: MigrateOptions,
  confirm?: (question: string) => Promise<boolean>,
  database: unknown = pool,
) => {
  Object.assign(globalThis, { testDatabase: database });
  const entities = JSON.stringify([{ key: "patients", fields }]);
  writeFileSync(
    join(dir, "adminx.config.ts"), // Node keeps an .mjs file it has imported, and some tests run the command twice.
    `export default { entities: ${entities}, database: globalThis.testDatabase, logger: false };`,
  );
  const [log, error] = [vi.spyOn(console, "log"), vi.spyOn(console, "error")];
  for (const spy of [log, error]) spy.mockReset().mockImplementation(() => {});
  const code = await migrate(dir, options, confirm);
  return { code, log: log.mock.calls.flat().join("\n"), error: error.mock.calls.flat().join("\n") };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "adminx-migrate-"));
  live = [tableOf(name)];
  ran = [];
  rows = 0;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("adminx migrate", () => {
  it("shows the changes and their SQL, asks about the database by name, and applies them", async () => {
    const confirm = vi.fn(async () => true);
    const { code, log } = await run([name, phone], {}, confirm);
    expect(code).toBe(0);
    expect(confirm).toHaveBeenCalledExactlyOnceWith("Apply this change to db:5432/clinic?");
    expect(ran).toEqual(['ALTER TABLE "patients" ADD COLUMN "phone" VARCHAR(255);']);
    expect(log).toBe(`
patients
  + Add the column phone (VARCHAR(255))

  ALTER TABLE "patients" ADD COLUMN "phone" VARCHAR(255);

✓ Made 1 change on db:5432/clinic.`);
  });

  it("changes nothing when the answer is no, or when there's nobody to ask", async () => {
    const no = await run([name, phone], {}, async () => false);
    expect(no).toMatchObject({ code: 1, log: expect.stringMatching(/Nothing was changed\.$/) });

    const alone = await run([name, phone], {}, undefined);
    expect(alone.code).toBe(1);
    expect(alone.log).toContain(
      "Nothing was changed on db:5432/clinic. Check the changes above, then apply them with --yes.",
    );
    expect(ran).toEqual([]);
  });

  it("doesn't ask with --yes", async () => {
    const confirm = vi.fn(async () => false);
    expect((await run([name, phone], { yes: true }, confirm)).code).toBe(0);
    expect(confirm).not.toHaveBeenCalled();
    expect(ran).toHaveLength(1);
  });

  it("says so when there's nothing to do", async () => {
    const { code, log } = await run([name], {}, undefined);
    expect({ code, log }).toEqual({ code: 0, log: "✓ The tables on db:5432/clinic match the definitions." });
  });

  it("changes nothing at all while one change can't be made, even with --yes", async () => {
    rows = 2;
    const required = { key: "code", dbConfig: { type: "varchar" as const } };
    const { code, log, error } = await run([name, phone, required], { yes: true });
    expect({ code, log, ran }).toEqual({ code: 1, log: "", ran: [] });
    expect(error).toBe(`
patients
  + Add the column phone (VARCHAR(255))
  x Add the column code (VARCHAR(255) NOT NULL)
      It's required, and the 2 rows there have no value for it. Either:
      - give them one: --fill patients.code=<value>
      - let it be empty: set nullable to true in its dbConfig

Nothing was changed on db:5432/clinic: 1 change can't be made yet.`);
  });

  it("writes the SQL instead, with nothing else on standard output", async () => {
    const write = vi.fn(() => "migrations/2.sql");
    const { code, log, error } = await run([name, phone], { write, yes: true });
    expect({ code, log, ran }).toEqual({ code: 0, log: "", ran: [] });
    expect(write).toHaveBeenCalledExactlyOnceWith(
      '-- patients: add the column phone (VARCHAR(255))\nALTER TABLE "patients" ADD COLUMN "phone" VARCHAR(255);\n',
    );
    expect(error).toContain("Nothing was changed on db:5432/clinic. Wrote the SQL to migrations/2.sql.");

    write.mockClear();
    expect((await run([name], { write })).code).toBe(0);
    expect(write).not.toHaveBeenCalled();
  });

  it("compares again when the database changed while it asked", async () => {
    const confirm = vi.fn(async () => {
      live = [tableOf(name, phone)]; // Someone else was faster.
      return true;
    });
    const { code, log } = await run([name, phone], {}, confirm);
    expect({ code, ran }).toEqual({ code: 0, ran: [] });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(log).toMatch(/changed in the meantime.*\n✓ The tables on db:5432\/clinic match the definitions\.$/s);
  });

  it("stops at an option it can't follow, before it reads the database", async () => {
    await expect(run([name], { fill: ["patients.nmae=x"] })).rejects.toThrow(
      "--fill patients.nmae=x: the definition has no field nmae. Did you mean name?",
    );
  });

  it("only writes SQL for a database that can't run a transaction", async () => {
    const wrapper = { query };
    await expect(run([name, phone], { yes: true }, undefined, wrapper)).rejects.toThrow("--dry-run prints the SQL");
    const write = vi.fn(() => undefined);
    expect((await run([name, phone], { write }, undefined, wrapper)).code).toBe(0);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("says which database it couldn't read, and why", async () => {
    const down = { ...pool, query: async () => Promise.reject(new Error("connect ECONNREFUSED")) };
    await expect(run([name], {}, undefined, down)).rejects.toThrow(
      "Could not read the database tables on db:5432/clinic: connect ECONNREFUSED",
    );
  });
});
