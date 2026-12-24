import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type Database, createDatabase } from "@/core/database";
import { generateSql } from "@/core/table-definition";
import { type FieldDefinition, type IEntity, resolveEntity } from "@/entities";
import { silentLogger } from "@/logger";
import { liveTable } from "@/migrate/__tests__/live";
import { namesOf } from "@/migrate/compare";
import { readLiveTables } from "@/migrate/live-tables";
import { applyMigration, changesOf, planMigration } from "@/migrate/migration";
import { type RequestOptions, readRequests } from "@/migrate/requests";
import { createSchema, serve } from "./harness";

type DbConfig = FieldDefinition["dbConfig"];

let schema: Awaited<ReturnType<typeof createSchema>>;
let db: Required<Database>;

beforeEach(async () => {
  schema = await createSchema();
  db = createDatabase(schema.pool, silentLogger) as Required<Database>;
});

afterEach(async () => {
  await schema?.close();
});

const entity = (key: string, columns: Record<string, DbConfig>, tableName?: string) =>
  resolveEntity({
    key,
    ...(tableName && { dbConfig: { tableName } }),
    fields: Object.entries(columns).map(([name, dbConfig]) => ({ key: name, dbConfig })),
  });
const to = (references: string, more: Partial<DbConfig> = {}): DbConfig => ({ type: "uuid", references, ...more });
const name: DbConfig = { type: "varchar" };

const doctors = entity("doctors", { name });
const visits = (staffId: DbConfig) => entity("visits", { staffId });
const plainVisits = visits({ type: "uuid", nullable: true, indexed: true });

const start = async (entities: IEntity[]) => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const app = await serve(schema.pool, { entities, logger });
  await app.close();
  return logger.warn.mock.calls.flat();
};
const liveTables = (entities: IEntity[]) => readLiveTables(db.query, namesOf(entities));
const read = async (sql: string) => (await db.query(sql)).rows;

/** What `adminx migrate --yes` does: either every change, or none, and then what's in the way. */
const migrate = async (entities: IEntity[], options: RequestOptions = {}) => {
  const migration = await planMigration(db.query, entities, readRequests(entities, options));
  const changes = changesOf(migration);
  const problems = changes.flatMap(({ problem }) => problem ?? []);
  if (!problems.length) expect(await applyMigration(db.transaction, migration)).toBe(true);
  return { problems, summaries: changes.map(({ summary }) => summary) };
};

const expectMatch = async (entities: IEntity[]) => {
  expect(await migrate(entities)).toEqual({ problems: [], summaries: [] });
  expect(await start(entities)).toEqual([]);
};

const UUID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const NOBODY = "3f2504e0-4f89-41d3-9a0c-0305e82c3302";

describe("tables that refer to each other", () => {
  const long = "a".repeat(50);
  const cases: Array<[string, IEntity[]]> = [
    ["whatever their order is", [visits(to("doctors", { onDelete: "cascade" })), doctors]],
    [
      "in a circle",
      [
        entity("teams", { leadId: to("members", { nullable: true, onDelete: "set-null" }) }),
        entity("members", { teamId: to("teams"), buddyId: to("members", { nullable: true }) }),
      ],
    ],
    [
      "with ids of other types",
      [
        entity("codes", { id: { type: "varchar" } }),
        entity("counters", { id: { type: "integer" } }),
        entity("uses", {
          code: { type: "varchar", references: "codes" },
          counterId: { type: "integer", references: "counters", unique: true },
        }),
      ],
    ],
    [
      "with names that are too long for their constraints",
      [
        entity(long, {
          [`${long}1`]: to("doctors"),
          [`${long}2`]: to("doctors"),
          [`${long}3`]: to("tail", { nullable: true }),
        }),
        entity("tail", { headId: to(long, { nullable: true }) }),
        doctors,
      ],
    ],
  ];

  it.each(cases)("are created %s, by the app and by the SQL it generates", async (_, entities) => {
    expect(await start(entities)).toEqual([]);
    const created = await liveTables(entities);
    expect(created.flatMap(({ foreignKeys }) => foreignKeys)).toHaveLength(
      entities.flatMap(({ fields }) => fields.filter(({ dbConfig }) => dbConfig.references)).length,
    );
    await expectMatch(entities);

    await db.query("DROP SCHEMA IF EXISTS generated CASCADE; CREATE SCHEMA generated");
    try {
      const sql = generateSql(entities);
      await db.transaction(async (query) => {
        await query("SET LOCAL search_path = generated");
        await query(sql);
        await query(sql); // It's safe to run again.
        expect(await readLiveTables(query, namesOf(entities))).toEqual(created);
      });
    } finally {
      await db.query("DROP SCHEMA generated CASCADE");
    }
  });

  it("are what the unit tests take them for", async () => {
    const entities = [doctors, visits(to("doctors", { nullable: true, onDelete: "set-null" }))];
    await start(entities);
    const live = await liveTables(entities);
    for (const one of entities) {
      expect(live.find(({ name }) => name === one.dbConfig.tableName)).toEqual(liveTable(one, entities));
    }
  });
});

describe("a reference to rows that aren't there", () => {
  it("is refused until they're corrected, with SQL that finds and empties them", async () => {
    await start([doctors, plainVisits]);
    await db.query(`INSERT INTO doctors (id, name) VALUES ('${UUID}', 'Asha')`);
    await db.query(`INSERT INTO visits (staff_id) VALUES ('${UUID}'), ('${NOBODY}'), ('${NOBODY}'), (NULL)`);
    const after = [doctors, visits(to("doctors", { nullable: true }))];

    // The app starts all the same, and changes nothing about what can be deleted.
    expect(await start(after)).toEqual([
      'Table "visits" doesn\'t match its definition. `npx adminx migrate` would make staff_id refer to doctors.',
    ]);
    const { problems } = await migrate(after);
    expect(problems.map(({ reason }) => reason)).toEqual(["2 rows have a staff_id that no row of doctors has"]);

    const [find, empty] = problems[0].solutions.map((solution) => solution.slice(solution.indexOf(": ") + 2));
    expect(await read(find)).toEqual([{ value: NOBODY, count: "2" }]);
    await db.query(empty);
    expect(await read("SELECT staff_id, count(*) FROM visits GROUP BY 1 ORDER BY 1")).toEqual([
      { staff_id: UUID, count: "1" },
      { staff_id: null, count: "3" },
    ]);
    expect(await migrate(after)).toEqual({ problems: [], summaries: ["make staff_id refer to doctors"] });
    await expectMatch(after);
    await expect(db.query(`INSERT INTO visits (staff_id) VALUES ('${NOBODY}')`)).rejects.toThrow("foreign key");
  });

  it("isn't confused by tables and columns with the names that the check uses", async () => {
    const names = entity("record", { value: { type: "uuid", nullable: true, indexed: true }, stray: name });
    const given = entity("given", { value: name });
    await start([names, given]);
    await db.query(`INSERT INTO given (id, value) VALUES ('${UUID}', 'x')`);
    await db.query(`INSERT INTO record (value, stray) VALUES ('${UUID}', 'fine'), ('${NOBODY}', 'stray')`);
    const after = [entity("record", { value: to("given", { nullable: true }), stray: name }), given];
    const { problems } = await migrate(after);
    expect(problems.map(({ reason }) => reason)).toEqual(["1 row has a value that no row of given has"]);
    const [find, empty] = problems[0].solutions.map((solution) => solution.slice(solution.indexOf(": ") + 2));
    expect(await read(find)).toEqual([{ value: NOBODY, count: "1" }]);
    await db.query(empty);
    expect(await read("SELECT value, stray FROM record ORDER BY stray")).toEqual([
      { value: UUID, stray: "fine" },
      { value: null, stray: "stray" },
    ]);
    expect((await migrate(after)).problems).toEqual([]);
  });

  it("is refused for the value that a new column is filled with", async () => {
    const [before, after] = [
      [doctors, entity("visits", {})],
      [doctors, visits(to("doctors"))],
    ];
    await start(before);
    await db.query(`INSERT INTO doctors (id, name) VALUES ('${UUID}', 'Asha')`);
    await db.query("INSERT INTO visits DEFAULT VALUES");
    const nobody = await migrate(after, { fill: [`visits.staff_id=${NOBODY}`] });
    expect(nobody.problems.map(({ reason }) => reason)).toEqual(["1 row has a staff_id that no row of doctors has"]);
    expect((await migrate(after, { fill: [`visits.staff_id=${UUID}`] })).problems).toEqual([]);
    expect(await read("SELECT staff_id FROM visits")).toEqual([{ staff_id: UUID }]);
    await expectMatch(after);
  });

  it("is refused for text that becomes an id, and made when each is one", async () => {
    await start([doctors, visits({ type: "varchar", nullable: true, indexed: true })]);
    await db.query(`INSERT INTO doctors (id, name) VALUES ('${UUID}', 'Asha')`);
    await db.query(`INSERT INTO visits (staff_id) VALUES (' ${UUID} '), (''), ('${NOBODY}')`);
    const after = [doctors, visits(to("doctors", { nullable: true }))];
    expect((await migrate(after)).problems.map(({ reason }) => reason)).toEqual([
      "1 row has a staff_id that no row of doctors has",
    ]);
    await db.query(`DELETE FROM visits WHERE staff_id = '${NOBODY}'`);
    expect((await migrate(after)).problems).toEqual([]);
    expect(await read("SELECT staff_id FROM visits ORDER BY 1")).toEqual([{ staff_id: UUID }, { staff_id: null }]);
    await expectMatch(after);
  });
});

describe("a reference that changes", () => {
  it("goes to another table, does something else on delete, and gets another name", async () => {
    const nurses = entity("nurses", { name });
    await start([doctors, nurses, visits(to("doctors"))]);
    const toNurses = [doctors, nurses, visits(to("nurses", { onDelete: "cascade" }))];
    expect((await migrate(toNurses)).summaries).toEqual([
      "stop staff_id from referring to doctors",
      "make staff_id refer to nurses (onDelete: cascade)",
    ]);
    await expectMatch(toNurses);

    const restricted = [doctors, nurses, visits(to("nurses"))];
    expect((await migrate(restricted)).summaries).toEqual(["change onDelete of staff_id from cascade to restrict"]);
    await expectMatch(restricted);

    const renamed = [doctors, nurses, entity("visits", { nurseId: to("nurses") })];
    expect((await migrate(renamed, { rename: ["visits.staff_id=nurse_id"] })).summaries).toEqual([
      "rename the column staff_id to nurse_id",
    ]);
    // It can't be told from a table that's created like this.
    const [table] = (await liveTables(renamed)).filter(({ name }) => name === "visits");
    expect(table).toEqual(liveTable(renamed[2], renamed));
    await expectMatch(renamed);
  });

  it("stays as it is when a person made it, and the definition says nothing", async () => {
    await start([doctors, plainVisits]);
    await db.query('ALTER TABLE visits ADD CONSTRAINT "Our own" FOREIGN KEY (staff_id) REFERENCES doctors (id)');
    const { tables } = await planMigration(db.query, [doctors, plainVisits]);
    expect(tables.flatMap(({ changes }) => changes)).toEqual([]);
    const [note] = tables.flatMap(({ notes }) => notes);
    expect(note).toContain('set references to "doctors" in its dbConfig');
    // It keeps its name when the definition changes what it does.
    const after = [doctors, visits(to("doctors", { nullable: true, onDelete: "set-null" }))];
    expect((await migrate(after)).problems).toEqual([]);
    const [table] = (await liveTables(after)).filter(({ name }) => name === "visits");
    expect(table.foreignKeys).toMatchObject([{ name: "Our own", onDelete: "n" }]);
    // And the SQL in the note removes it.
    await db.query(note.slice(note.lastIndexOf(": ") + 2));
    expect((await migrate(after)).summaries).toEqual(["make staff_id refer to doctors (onDelete: set-null)"]);
  });
});

describe("a table that can't be referred to as it is", () => {
  const after = [doctors, visits(to("doctors", { nullable: true }))];

  it("doesn't keep the app from starting", async () => {
    // Postgres refuses this one for a reason that AdminX doesn't look at: rows of an unlogged table can disappear.
    await db.query("CREATE UNLOGGED TABLE doctors (id UUID PRIMARY KEY, name VARCHAR(255) NOT NULL)");
    const [first, ...others] = await start(after);
    expect(first).toContain('Table "doctors" doesn\'t match its definition.');
    expect(others).toEqual([
      'Table "visits" doesn\'t match its definition. `npx adminx migrate` would make staff_id refer to doctors.',
    ]);
    const live = await liveTables(after);
    expect(live.find(({ name }) => name === "visits")).toMatchObject({ foreignKeys: [], indexes: [{}, {}] });
  });

  it("is a view, whose rows nobody can check, or has no unique id yet", async () => {
    await db.query("CREATE VIEW doctors AS SELECT gen_random_uuid() AS id, 'Asha'::varchar(255) AS name");
    expect(await start(after)).toEqual([]);
    const { tables } = await planMigration(db.query, after);
    expect(tables.flatMap(({ notes }) => notes)).toContain(
      "Postgres doesn't check staff_id, because doctors is a view.",
    );
    await db.query("DROP VIEW doctors; DROP TABLE visits");

    await db.query(
      "CREATE TABLE doctors (no INTEGER PRIMARY KEY, id UUID NOT NULL DEFAULT gen_random_uuid(), name VARCHAR(255) NOT NULL)",
    );
    expect(await start(after)).toContainEqual(expect.stringContaining("make staff_id refer to doctors"));
    const { problems } = await migrate(after);
    expect(problems.map(({ reason }) => reason)).toEqual([
      "the id of doctors isn't unique in the database, so a row can't be found by it",
    ]);
    const [solution] = problems[0].solutions;
    await db.query(solution.slice(solution.indexOf(": ") + 2));
    expect((await migrate(after)).problems).toEqual([]);
    expect((await migrate(after)).summaries).toEqual([]);
  });

  it("can be one with partitions, and is then listed once", async () => {
    await db.query(
      "CREATE TABLE doctors (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), name VARCHAR(255) NOT NULL) PARTITION BY HASH (id)",
    );
    for (const part of [0, 1]) {
      await db.query(
        `CREATE TABLE doctors_${part} PARTITION OF doctors FOR VALUES WITH (MODULUS 2, REMAINDER ${part})`,
      );
    }
    expect(await start(after)).toEqual([]);
    const live = await liveTables(after);
    expect(live.find(({ name }) => name === "visits")?.foreignKeys).toEqual([
      { name: "visits_staff_id_fkey", columns: ["staff_id"], table: "doctors", targets: ["id"], onDelete: "a" },
    ]);
    await expectMatch(after);
  });
});
