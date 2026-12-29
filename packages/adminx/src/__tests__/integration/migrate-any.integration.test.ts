import { randomBytes } from "node:crypto";
import * as fc from "fast-check";
import { Client } from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { generateCreateSchema } from "@/core/crud-schema";
import { CrudService } from "@/core/crud-service";
import { type Database, createDatabase } from "@/core/database";
import { syncEntityTables } from "@/core/sync-tables";
import { type IDbColumnType, type OnDelete, resolveEntity } from "@/entities";
import { silentLogger } from "@/logger";
import { REPORTED } from "@/migrate/__tests__/live";
import { isSameDefault } from "@/migrate/defaults";
import { readLiveTables } from "@/migrate/live-tables";
import { applyMigration, changesOf, planMigration } from "@/migrate/migration";
import { readRequests } from "@/migrate/requests";
import { toSql } from "@/migrate/statement";
import { databaseUrl } from "./harness";

const UUID = "3f2504e0-4f89-41d3-9a0c-0305e82c330";
const TEXTS = ["", " ", "a", "12", " 12 ", "-1.5", "true", "2025-01-31", "01/02/2025", `${UUID}1`, '{"a":1}', "row 1"];

/** Values for the rows of a column. Some of them can become another type, and some can't. */
const VALUES: Record<IDbColumnType, unknown[]> = {
  boolean: [true, false],
  char: ["a", "1", "", " "],
  varchar: [...TEXTS, "x".repeat(255)],
  text: [...TEXTS, "x".repeat(300)],
  smallint: [0, 1, 7, -32768],
  integer: [0, 1, 7, 99999],
  float: [0, 0.1, 1e300],
  date: ["2025-01-31", "0001-01-01"],
  timestamp: ["2025-01-31T09:30:00", "2025-06-30T23:59:59.999999"],
  timestamptz: ["2025-01-31T09:30:00Z", "2025-06-30T23:59:59.999999Z"],
  jsonb: ["null", '"a"', "[1]", '{"a":{}}', JSON.stringify("x".repeat(256))],
  uuid: [`${UUID}1`, `${UUID}2`],
};

/** A value of each type for `--fill`, and for a new row. */
const NEW: Record<IDbColumnType, unknown> = {
  boolean: true,
  char: "z",
  varchar: "new",
  text: "new",
  smallint: 5,
  integer: 5,
  float: 5.5,
  date: "2030-01-01",
  timestamp: "2030-01-01T00:00:00",
  timestamptz: "2030-01-01T00:00:00+00:00",
  jsonb: { new: [true] },
  uuid: `${UUID}9`,
};
/** Defaults of each type. Two that look alike have to be told apart, and text has to stay text. */
const DEFAULTS: Record<IDbColumnType, unknown[]> = {
  boolean: [true, false],
  char: ["'", "\\"],
  varchar: ["", 'it\'s "new"', "\\'; DROP TABLE things; --", "$1 $$", "'x'::text", "5"],
  text: ["", "\\\\'", "नयाँ\n\ttext", "now()"],
  smallint: [0, -32768],
  integer: [0, -5],
  float: [0.1, -1e300],
  date: ["2025-01-31", "0001-01-01"],
  timestamp: ["2025-01-31T09:30", "2025-01-31"],
  timestamptz: ["2025-01-31T09:30Z", "2025-01-31T09:30:00-03:30"],
  jsonb: [{ "it's": ["\\", null] }, "text", [], 0, false],
  uuid: [`${UUID}1`, `${UUID}9`],
};
const DATES: readonly IDbColumnType[] = ["date", "timestamp", "timestamptz"];

const COLUMNS = ["a", "b", "c", "d"];
const columnArbitrary = fc.record({
  type: fc.oneof(
    { weight: 3, arbitrary: fc.constantFrom(...(Object.keys(REPORTED) as IDbColumnType[])) },
    { weight: 1, arbitrary: fc.constant<IDbColumnType>("uuid") }, // What most columns with references are.
  ),
  nullable: fc.boolean(),
  unique: fc.nat(3).map((number) => number === 0),
  indexed: fc.boolean(),
  isStamped: fc.nat(3).map((number) => number === 0),
  /** Which of the type's defaults it has, or none. */
  default: fc.option(fc.nat(9), { freq: 2 }),
  references: fc.constantFrom("things", "others", "others", undefined),
  onDelete: fc.constantFrom<OnDelete>("restrict", "cascade", "set-null"),
});
const tableArbitrary = fc.record({
  id: fc.constantFrom<IDbColumnType>("uuid", "uuid", "uuid", "uuid", "integer", "varchar"),
  timestamps: fc.boolean(),
  columns: fc.dictionary(fc.constantFrom(...COLUMNS), columnArbitrary),
  indexes: fc.array(
    fc.record({
      fields: fc.uniqueArray(fc.constantFrom(...COLUMNS), { minLength: 1, maxLength: 2 }),
      unique: fc.boolean(),
    }),
    { maxLength: 2 },
  ),
});
type Table = ReturnType<typeof tableArbitrary.generate>["value"];
type Column = Table["columns"][string];

/** Whether Postgres gives the column the current time. */
const isStamped = ({ type, isStamped }: Column) => isStamped && DATES.includes(type);

/** Another table, for columns to refer to. */
const others = resolveEntity({ key: "others", fields: [{ key: "label", dbConfig: { type: "varchar" } }] });

/** What a column refers to. It has to have the type of the id there. */
const targetOf = ({ id }: Table, { type, references }: Column) =>
  type === (references === "things" ? id : "uuid") ? references : undefined;

/** The column's default, which one that's unique or refers to another table can't have. */
const defaultOf = (table: Table, column: Column): unknown => {
  const { type, unique } = column;
  if (column.default === null || unique || isStamped(column) || targetOf(table, column)) return undefined;
  return DEFAULTS[type][column.default % DEFAULTS[type].length];
};

const entityOf = (table: Table) => {
  const { id, timestamps, columns, indexes } = table;
  return resolveEntity({
    key: "things",
    dbConfig: { timestamps, indexes: indexes.filter(({ fields }) => fields.every((name) => name in columns)) },
    fields: [
      { key: "id", dbConfig: { type: id } },
      ...Object.entries(columns).map(([key, column]) => {
        const { type, nullable, unique, indexed } = column;
        if (isStamped(column)) return { key, dbConfig: { type, indexed, autoTimestamp: "create" as const } };
        const references = targetOf(table, column);
        const value = defaultOf(table, column);
        const onDelete = column.onDelete === "set-null" && !nullable ? "restrict" : column.onDelete;
        return {
          key,
          dbConfig: {
            type,
            nullable,
            unique,
            indexed,
            ...(references && { references, onDelete }),
            ...(value !== undefined && { default: value }),
          },
        };
      }),
    ],
  });
};

let client: Client;

beforeAll(async () => {
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
});

afterAll(async () => {
  await client?.end();
});

/** Takes back what fails, as Postgres does for a query or a transaction of its own. */
const attempt = async <Result>(work: () => Promise<Result>): Promise<Result> => {
  await client.query("SAVEPOINT attempt");
  try {
    return await work();
  } catch (error) {
    await client.query("ROLLBACK TO attempt");
    throw error;
  } finally {
    await client.query("RELEASE attempt");
  }
};

const db: Required<Database> = {
  query: (text, values) => attempt(() => createDatabase(client, silentLogger).query(text, values)),
  transaction: (work) => attempt(() => work(db.query)),
  close: async () => {},
  description: "a transaction that's never kept",
};

/** Works in a new schema, in a transaction that's never kept. */
const inNewSchema = async (work: () => Promise<void>) => {
  const schema = `it_${randomBytes(6).toString("hex")}`;
  await client.query(
    `BEGIN; CREATE SCHEMA ${schema}; SET LOCAL search_path = ${schema}; SET LOCAL TimeZone = 'Asia/Kathmandu'; SET LOCAL DateStyle = 'ISO, DMY';`,
  );
  try {
    await work();
  } finally {
    await client.query("ROLLBACK");
  }
};

type Row = Record<string, unknown>;
const readRows = async () =>
  (await db.query<{ row: Row }>("SELECT to_jsonb(things) AS row FROM things ORDER BY id")).rows.map(({ row }) => row);
const readAll = async () => ({ tables: await readLiveTables(db.query, ["things", "others"]), rows: await readRows() });

/** What these statements make of the table, or undefined when Postgres refuses one. Nothing stays changed. */
const tryOut = async (sql: string) => {
  let outcome: Awaited<ReturnType<typeof readAll>> | undefined;
  await attempt(async () => {
    await client.query(sql);
    outcome = await readAll();
    throw new Error("take it back");
  }).catch(() => {});
  return outcome;
};

const insertRows = async ({ id, columns }: Table, count: number, pick: fc.GeneratorValue) => {
  const names = Object.keys(columns);
  for (let row = 1; row <= count; row++) {
    const values = Object.values(columns).map((column) => {
      const canBeEmpty = column.nullable && !isStamped(column);
      return pick(fc.constantFrom<unknown[]>, ...VALUES[column.type], ...(canBeEmpty ? [null] : []));
    });
    const into = ["id", ...names].map((name) => `"${name}"`).join(", ");
    // These ids are also among the values, so that some rows refer to others.
    const ids = { varchar: `'row ${row}'`, uuid: `'${UUID}${row}'` };
    const places = [ids[id as keyof typeof ids] ?? "DEFAULT", ...names.map((_name, index) => `$${index + 1}`)];
    await db
      .query(`INSERT INTO things (${into}) VALUES (${places.join(", ")})`, values)
      // Another row has the same value, or none has the id that it refers to.
      .catch(({ code }: { code?: string }) => expect(["23505", "23503"]).toContain(code));
  }
};

const optionText = (value: unknown) => (typeof value === "object" ? JSON.stringify(value) : String(value));

/** Some of what a person could ask for. */
const pickRequests = (before: Table, after: Table, pick: fc.GeneratorValue) => {
  const [rename, drop, fill] = [new Map<string, string>(), new Set<string>(), new Map<string, unknown>()];
  const added = Object.keys(after.columns).filter((name) => !(name in before.columns));
  for (const name of Object.keys(before.columns)) {
    const what = pick(fc.constantFrom<string[]>, "keep", "drop", "rename");
    if (what === "drop") drop.add(name);
    if (what === "rename" && !(name in after.columns) && added.length) rename.set(name, added.shift() as string);
  }
  for (const [name, column] of Object.entries(after.columns)) {
    if (!isStamped(column) && pick(fc.boolean)) fill.set(name, NEW[column.type]);
  }
  const options = {
    rename: [...rename].map(([from, to]) => `things.${from}=${to}`),
    drop: [...drop].map((name) => `things.${name}`),
    fill: [...fill].map(([name, value]) => `things.${name}=${optionText(value)}`),
  };
  return { rename, drop, fill, options };
};

const runs = Number(process.env.MIGRATE_RUNS ?? 200);

it(
  "turns the table of any definition into that of any other, or changes nothing",
  {
    timeout: 10_000 + runs * 400,
  },
  async () => {
    const seen = { migrated: 0, refused: 0, referring: 0, defaults: 0 };

    const check = async (before: Table, after: Table, count: number, pick: fc.GeneratorValue) => {
      const [old, wanted] = [entityOf(before), entityOf(after)];
      // Now and then, the other table is as new as what refers to it.
      const isReferredTo = old.fields.some(({ dbConfig }) => dbConfig.references === "others");
      if (isReferredTo || pick(fc.nat, 3)) {
        await syncEntityTables(db, [others], silentLogger);
        await db.query(`INSERT INTO others (id, label) VALUES ('${UUID}1', 'one'), ('${UUID}9', 'nine')`);
      }
      await syncEntityTables(db, isReferredTo ? [old, others] : [old], silentLogger);
      await insertRows(before, count, pick);
      const { rename, drop, fill, options } = pickRequests(before, after, pick);
      const entities = [wanted, others];
      const requests = readRequests(entities, options);

      const unchanged = await readAll();
      const migration = await planMigration(db.query, entities, requests);
      expect(await readAll()).toEqual(unchanged);
      const changes = changesOf(migration);
      const problems = changes.flatMap(({ problem, statements }) => (problem ? [{ ...problem, statements }] : []));
      const outcome = await tryOut(changes.flatMap(({ statements }) => statements.map(toSql)).join("\n"));
      if (problems.length) {
        seen.refused++;
        expect(problems.filter(({ reason, solutions }) => !reason || !solutions.length)).toEqual([]);
        // The SQL is safe on its own, for people who run it elsewhere: it fails for the same rows.
        if (problems.every(({ statements }) => statements.length)) expect(outcome).toBeUndefined();
        return;
      }

      seen.migrated++;
      if (wanted.fields.some(({ dbConfig }) => dbConfig.references)) seen.referring++;
      expect(await applyMigration(db.transaction, migration)).toBe(true);
      const migrated = await readAll();
      expect(migrated).toEqual(outcome);

      // Nothing is left to do, also when a deployment asks for the same again.
      expect(changesOf(await planMigration(db.query, entities))).toEqual([]);
      expect(changesOf(await planMigration(db.query, entities, requests))).toEqual([]);
      const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      await syncEntityTables(db, entities, logger);
      expect(logger.warn).not.toHaveBeenCalled();

      // Every row is still there, with the values it had.
      expect(migrated.rows.map(({ id }) => id)).toEqual(unchanged.rows.map(({ id }) => id));
      for (const [name, { type }] of Object.entries(before.columns)) {
        const now = rename.get(name) ?? name;
        const field = after.columns[now];
        if (field ? field.type !== type : drop.has(name)) continue;
        const isStampedNow = field && isStamped(field);
        const given = fill.get(now) ?? (field && defaultOf(after, field));
        const filled = isStampedNow || type.startsWith("timestamp") ? expect.any(String) : given;
        const wasEmpty = !field || (field.nullable && !isStampedNow) ? [null] : [filled];
        if (type === "jsonb") wasEmpty.push(null); // JSON has a null of its own, which is a value.
        for (const [index, row] of unchanged.rows.entries()) {
          expect(row[name] === null ? wasEmpty : [row[name]]).toContainEqual(migrated.rows[index][now]);
        }
      }

      // The API works with it. It takes a new row, unless another row has the same value.
      const service = new CrudService(db);
      const given = Object.entries(after.columns).filter(([, column]) => !isStamped(column));
      const defaults = given.filter(([, column]) => defaultOf(after, column) !== undefined && pick(fc.boolean));
      const isLeftOut = (name: string) => defaults.some(([other]) => other === name);
      const record = Object.fromEntries(
        given.filter(([name]) => !isLeftOut(name)).map(([name, { type }]) => [name, NEW[type]]),
      );
      if (after.id === "varchar") record.id = "new";
      const created = await service.create(wanted, generateCreateSchema(wanted).parse(record));
      const isUnique = given.some(([, { unique }]) => unique) || wanted.dbConfig.indexes?.some(({ unique }) => unique);
      // Also by a foreign key that only the old definition asked for: it stays.
      const isReferring = migrated.tables.some(({ name, foreignKeys }) => name === "things" && foreignKeys.length);
      expect(isUnique || isReferring ? [201, 409] : [201]).toContain(created.statusCode);
      if (created.statusCode !== 201) return;
      const row = (await readRows()).find(({ id }) => id === (created.responseObject as Row).id) as Row;
      const recently = Date.now() - 2 * 86_400_000; // Whatever the time zone.
      for (const [name, column] of Object.entries(after.columns)) {
        if (isStamped(column)) expect(new Date(String(row[name])).getTime()).toBeGreaterThan(recently);
      }
      for (const [name, column] of defaults) {
        seen.defaults++;
        const value = defaultOf(after, column);
        expect(isSameDefault(column.type, row[name], value), `${row[name]} is ${value}`).toBe(true);
      }
      if (created.statusCode !== 201 || after.id === "varchar" || isUnique) return;

      // Whatever else writes to the table gets the same defaults, from Postgres.
      const required = given.filter(([name, { nullable }]) => !isLeftOut(name) && !nullable);
      const columns = required.map(([name]) => `"${name}"`);
      const values = required.map(([, { type }]) => (type === "jsonb" ? JSON.stringify(NEW[type]) : NEW[type]));
      const places = values.map((_value, index) => `$${index + 1}`);
      const insert = columns.length ? `(${columns.join(", ")}) VALUES (${places.join(", ")})` : "DEFAULT VALUES";
      const written = await db.query<{ row: Row }>(
        `INSERT INTO things ${insert} RETURNING to_jsonb(things) AS row`,
        values,
      );
      for (const [name] of defaults) expect(written.rows[0].row[name]).toEqual(row[name]);
    };

    await fc.assert(
      fc.asyncProperty(tableArbitrary, tableArbitrary, fc.nat(3), fc.gen(), (before, after, count, pick) =>
        inNewSchema(() => check(before, after, count, pick)),
      ),
      { numRuns: runs },
    );
    // Otherwise this wouldn't prove much. The cases are random, so these are well below what 200 usually give:
    // about 55, 145 and 25.
    expect(seen.migrated).toBeGreaterThan(runs / 10);
    expect(seen.refused).toBeGreaterThan(runs / 10);
    expect(seen.referring).toBeGreaterThan(runs / 40);
    expect(seen.defaults).toBeGreaterThan(runs / 40);
  },
);
