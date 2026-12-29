import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { exampleEntities } from "@/__tests__/example-entities";
import { CodeEntity, CounterEntity, EveryTypeEntity, ProductEntity } from "@/__tests__/fixtures";
import { type Database, createDatabase } from "@/core/database";
import { type EntityDefinition, type FieldDefinition, type IEntity, resolveEntity } from "@/entities";
import { silentLogger } from "@/logger";
import { liveTable } from "@/migrate/__tests__/live";
import { readLiveTables } from "@/migrate/live-tables";
import { applyMigration, changesOf, planMigration } from "@/migrate/migration";
import { type RequestOptions, readRequests } from "@/migrate/requests";
import { TicketEntity, WidgetEntity } from "./entities";
import { createSchema, serve } from "./harness";

type DbConfig = FieldDefinition["dbConfig"];

let schema: Awaited<ReturnType<typeof createSchema>>;
let db: Required<Database>;

beforeAll(async () => {
  // What a migration does can't depend on the settings of the person or the server that runs it.
  schema = await createSchema("-c TimeZone=Asia/Kathmandu -c DateStyle=ISO,DMY");
  db = createDatabase(schema.pool, silentLogger) as Required<Database>;
});

afterAll(async () => {
  await schema?.close();
});

afterEach(async () => {
  const { rows } = await db.query<{ name: string; kind: string }>(
    "SELECT relname AS name, relkind AS kind FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind IN ('r', 'v') ORDER BY relkind DESC",
  );
  for (const { name, kind } of rows) await db.query(`DROP ${kind === "v" ? "VIEW" : "TABLE"} "${name}" CASCADE`);
});

const patients = (columns: Record<string, DbConfig>, dbConfig?: EntityDefinition["dbConfig"]) =>
  resolveEntity({
    key: "patients",
    dbConfig,
    fields: Object.entries(columns).map(([key, config]) => ({ key, dbConfig: config })),
  });

const name: DbConfig = { type: "varchar" };
const optional: DbConfig = { type: "varchar", nullable: true };

/** What `adminx migrate --yes` does: either every change, or none, and then what's in the way. */
const migrate = async (entities: IEntity[], options: RequestOptions = {}) => {
  const migration = await planMigration(db.query, entities, readRequests(entities, options));
  const changes = changesOf(migration);
  const problems = changes.flatMap(({ problem }) => problem?.reason ?? []);
  if (!problems.length) expect(await applyMigration(db.transaction, migration)).toBe(true);
  return { problems, summaries: changes.map(({ summary }) => summary) };
};

const create = async (...entities: IEntity[]) => {
  expect((await migrate(entities)).problems).toEqual([]);
};

const read = async (sql: string) => (await db.query(sql)).rows;
const tableOf = async ({ dbConfig: { tableName } }: IEntity) => (await readLiveTables(db.query, [tableName]))[0];

const start = async (entities: IEntity[]) => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const app = await serve(schema.pool, { entities, logger });
  return { app, warnings: logger.warn.mock.calls.flat() };
};

describe("a table that AdminX made", () => {
  const all = [...exampleEntities, CodeEntity, CounterEntity, EveryTypeEntity, ProductEntity, TicketEntity];

  it("matches its definition", async () => {
    const entities = [...all, WidgetEntity].map((definition) => resolveEntity(definition));
    const { app, warnings } = await start(entities);
    await app.close();
    expect(warnings).toEqual([]);
    // The unit tests compare definitions with what this helper returns.
    for (const entity of entities) expect(await tableOf(entity)).toEqual(liveTable(entity, entities));
    expect(await migrate(entities)).toEqual({ problems: [], summaries: [] });
  });
});

describe("a field that's added to a table with rows", () => {
  const before = patients({ name });
  const after = patients({ name, phone: { ...optional, indexed: true } });

  it("works once it's migrated, and nothing is lost", async () => {
    const old = await start([before]);
    for (const patient of ["Asha", "Bibek", "Chandra"]) await old.app.post("/api/patients", { name: patient });
    await old.app.close();

    // The app starts all the same, and says what's missing.
    const { app, warnings } = await start([after]);
    try {
      expect(warnings).toEqual([
        'Table "patients" doesn\'t match its definition. `npx adminx migrate` would add the column phone (VARCHAR(255)); add the index idx_patients_phone.',
      ]);
      expect((await app.post("/api/patients", { name: "Dipa", phone: "555-0199" })).status).toBe(500);

      expect((await migrate([after])).problems).toEqual([]);
      const { body } = await app.get("/api/patients?sort=name");
      expect(body.responseObject.rows).toMatchObject([
        { name: "Asha", phone: null },
        { name: "Bibek", phone: null },
        { name: "Chandra", phone: null },
      ]);
      const asha = `/api/patients/${body.responseObject.rows[0].id}`;
      expect((await app.patch(asha, { phone: "555-0100" })).status).toBe(200);
      const found = await app.get("/api/patients?phone=555-0100");
      expect(found.body.responseObject).toMatchObject({ rows: [{ name: "Asha" }], total: 1 });
    } finally {
      await app.close();
    }
    expect(await tableOf(after)).toEqual(liveTable(after));
  });

  it("gets the value that's asked for, and is required from then on", async () => {
    await create(before);
    await db.query("INSERT INTO patients (name) VALUES ('Asha'), ('Bibek')");
    const required = patients({ name, phone: name }, { timestamps: true });
    expect((await migrate([required])).problems).toEqual(["it's required, and the 2 rows there have no value for it"]);
    expect(await tableOf(before)).toEqual(liveTable(before));

    await migrate([required], { fill: ["patients.phone=it's 'unknown'\\"] });
    expect(await read("SELECT DISTINCT phone, created_at <= now() AS stamped FROM patients")).toEqual([
      { phone: "it's 'unknown'\\", stamped: true },
    ]);
    expect(await tableOf(required)).toEqual(liveTable(required));
  });
});

describe("a renamed field", () => {
  it("keeps its values, and its table can't be told from a new one", async () => {
    const definition = (phone: string, ward: string) =>
      patients(
        { [phone]: { type: "varchar", unique: true }, [ward]: { type: "integer", indexed: true } },
        { indexes: [{ fields: [ward, phone], unique: true }] },
      );
    const [before, after] = [definition("phoneNumber", "wardNo"), definition("phone", "ward")];
    await create(before);
    await db.query("INSERT INTO patients (phone_number, ward_no) VALUES ('555-0100', 3)");

    await migrate([after], { rename: ["patients.phone_number=phone", "patients.ward_no=ward"] });
    expect(await read("SELECT phone, ward FROM patients")).toEqual([{ phone: "555-0100", ward: 3 }]);
    expect(await tableOf(after)).toEqual(liveTable(after));
    // The API reads the column of a repeated value from the constraint's name.
    const { app } = await start([after]);
    const repeated = await app.post("/api/patients", { phone: "555-0100", ward: 4 });
    await app.close();
    expect(repeated.status).toBe(409);
    expect(repeated.body.message).toContain("phone");
  });
});

describe("a field that gets another type", () => {
  const selectOptions = [{ label: "New", value: "new" }];
  const [json, manyOptions] = [{ type: "jsonb" as const }, { selectOptions }];

  it.each<[DbConfig["type"], DbConfig["type"], Array<[unknown, unknown]>, FieldDefinition["inputOptions"]?]>([
    ["varchar", "text", [["as it is ", "as it is "]]],
    ["smallint", "integer", [[7, 7]]],
    ["integer", "float", [[2147483647, 2147483647]]],
    [
      "varchar",
      "integer",
      [
        ["12", 12],
        [" 7 ", 7],
        ["", null],
        ["  ", null],
      ],
    ],
    [
      "text",
      "float",
      [
        ["1.50", 1.5],
        ["-3e2", -300],
      ],
    ],
    [
      "varchar",
      "boolean",
      [
        ["true", true],
        ["No", false],
        ["1", true],
      ],
    ],
    [
      "varchar",
      "date",
      [
        ["2025-01-31", "2025-01-31"],
        ["", null],
      ],
    ],
    ["text", "uuid", [["A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11", "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"]]],
    [
      "text",
      "jsonb",
      [
        ['{"a": [1]}', { a: [1] }],
        [" ", null],
      ],
    ],
    [
      "varchar",
      "jsonb",
      [
        ["new", ["new"]],
        ["", null],
      ],
      manyOptions,
    ],
    ["integer", "varchar", [[42, "42"]]],
    ["float", "text", [[0.1, "0.1"]]],
    ["boolean", "varchar", [[true, "true"]]],
    ["date", "varchar", [["2025-01-31", "2025-01-31"]]],
    ["timestamp", "varchar", [["2025-01-31T09:30:00", "2025-01-31T09:30:00"]]],
    ["timestamptz", "text", [["2025-01-31T09:30:00.123456Z", "2025-01-31T09:30:00.123456Z"]]],
    [
      "jsonb",
      "text",
      [
        ['"hi"', "hi"],
        ["[1, 2]", "[1, 2]"],
        ["null", null],
      ],
    ],
    ["integer", "jsonb", [[5, 5]]],
    ["timestamptz", "jsonb", [["2025-01-31T09:30:00Z", "2025-01-31T09:30:00Z"]]],
    ["date", "timestamptz", [["2025-01-31", new Date("2025-01-31T00:00:00Z")]]],
    ["timestamp", "timestamptz", [["2025-01-31T09:30:00", new Date("2025-01-31T09:30:00Z")]]],
  ])("turns %s into %s", async (from, to, cases, inputOptions) => {
    const definition = (type: DbConfig["type"], input?: FieldDefinition["inputOptions"]) =>
      resolveEntity({
        key: "patients",
        fields: [
          { key: "place", dbConfig: { type: "integer" } },
          { key: "x", dbConfig: { type, nullable: true }, inputOptions: input },
        ],
      });
    const [before, after] = [definition(from), definition(to, inputOptions)];
    await create(before);
    const values = [...cases, [null, null]];
    for (const [place, [value]] of values.entries()) {
      await db.query("INSERT INTO patients (place, x) VALUES ($1, $2)", [place, value]);
    }

    expect(await migrate([after])).toMatchObject({ problems: [] });
    const rows = await read("SELECT x FROM patients ORDER BY place");
    expect(rows.map(({ x }) => x)).toEqual(values.map(([, becomes]) => becomes));
    expect(await tableOf(after)).toEqual(liveTable(after));
  });

  it("reads a time as UTC when it loses its zone", async () => {
    await create(patients({ x: { type: "timestamptz" } }));
    await db.query("INSERT INTO patients (x) VALUES ('2025-01-31T09:30:00Z')");
    await migrate([patients({ x: { type: "timestamp" } })]);
    expect(await read("SELECT to_json(x) AS x FROM patients")).toEqual([{ x: "2025-01-31T09:30:00" }]);
  });

  it.each<[string, DbConfig, Array<string | null>]>([
    ["may be empty", optional, ["2025-01-31", "", "  ", null]],
    ["is required", name, ["2025-01-31", "", "  "]],
    ["is unique", { type: "char", nullable: true, unique: true }, [" ", null]],
  ])(
    "gets the current time for empty text that becomes a timestamp, when the text %s",
    async (_name, before, values) => {
      const after = patients({ x: { type: "date", autoTimestamp: "create" } });
      await create(patients({ x: before }));
      for (const value of values) await db.query("INSERT INTO patients (x) VALUES ($1)", [value]);

      expect(await migrate([after])).toMatchObject({ problems: [] });
      const [{ today }] = await read("SELECT current_date::TEXT AS today");
      const rows = await read("SELECT x::TEXT FROM patients ORDER BY x");
      expect(rows.map(({ x }) => x)).toEqual(values.map((value) => (value?.trim() ? value : today)));
      expect(await tableOf(after)).toEqual(liveTable(after));
      expect((await migrate([after])).summaries).toEqual([]);
    },
  );

  it("gets the current time in new rows once a fixed default gives way to it", async () => {
    const after = patients({ code: name, x: { type: "date", autoTimestamp: "create" } });
    await create(patients({ code: name, x: { type: "date", default: "2025-01-31" } }));
    await db.query("INSERT INTO patients (code) VALUES ('a')");

    expect(await migrate([after])).toMatchObject({ problems: [] });
    await db.query("INSERT INTO patients (code) VALUES ('b')");
    const [{ today }] = await read("SELECT current_date::TEXT AS today");
    expect(await read("SELECT x::TEXT FROM patients ORDER BY code")).toEqual([{ x: "2025-01-31" }, { x: today }]);
    expect(await tableOf(after)).toEqual(liveTable(after));
    expect((await migrate([after])).summaries).toEqual([]);
  });

  it("stops being a reference when a whole number becomes a float, which Postgres lets refer to none", async () => {
    const wards = resolveEntity({ key: "wards", fields: [{ key: "id", dbConfig: { type: "integer" } }] });
    const after = patients({ ward: { type: "float", indexed: true } });
    await create(wards, patients({ ward: { type: "integer", references: "wards" } }));
    await db.query("INSERT INTO wards DEFAULT VALUES");
    await db.query("INSERT INTO patients (ward) VALUES (1)");

    expect(await migrate([wards, after])).toEqual({
      problems: [],
      summaries: ["stop ward from referring to wards", "change the type of ward from INTEGER to DOUBLE PRECISION"],
    });
    expect(await read("SELECT ward FROM patients")).toEqual([{ ward: 1 }]);
    expect(await tableOf(after)).toEqual(liveTable(after));
  });

  it("leaves empty text empty in a timestamp that may be", async () => {
    const after = patients({ x: { type: "date", autoTimestamp: "create", nullable: true } });
    await create(patients({ x: name }));
    await db.query("INSERT INTO patients (x) VALUES ('2025-01-31'), ('')");

    expect(await migrate([after])).toMatchObject({ problems: [] });
    expect(await read("SELECT x::TEXT FROM patients ORDER BY x")).toEqual([{ x: "2025-01-31" }, { x: null }]);
    expect(await tableOf(after)).toEqual(liveTable(after));
  });

  it.each<[string, DbConfig, DbConfig, unknown[], string]>([
    ["text that isn't a number", name, { type: "integer" }, ["12", "abc"], "invalid input syntax for type integer"],
    ["a number that's too big", name, { type: "smallint" }, ["99999"], "out of range for type smallint"],
    [
      "a date in another notation",
      name,
      { type: "date" },
      ["2025-01-31", "01/02/2025", "today"],
      "2 of its values can't be read as a date such as 2025-01-31",
    ],
    [
      "a date in another notation, next to empty text that would get the current time",
      optional,
      { type: "date", autoTimestamp: "create" },
      ["", "01/02/2025"],
      "1 of its values can't be read as a date such as 2025-01-31",
    ],
    ["a day that doesn't exist", name, { type: "date" }, ["2025-02-31"], "out of range"],
    [
      "text that's too long",
      json,
      name,
      [JSON.stringify("x".repeat(255)), JSON.stringify("x".repeat(256))],
      "1 of its values would be longer than 255 characters",
    ],
    [
      "a required value that would be empty",
      name,
      { type: "integer" },
      ["1", "", " "],
      "it's required, and empty in 2 rows",
    ],
  ])("changes nothing because of %s", async (_name, before, after, values, reason) => {
    await create(patients({ x: before }));
    for (const value of values) await db.query("INSERT INTO patients (x) VALUES ($1)", [value]);
    const { problems } = await migrate([patients({ x: after, y: optional })]);
    expect(problems).toEqual([expect.stringContaining(reason)]);
    expect(await tableOf(patients({}))).toEqual(liveTable(patients({ x: before })));
  });
});

describe("rows that a stricter definition refuses", () => {
  it("are counted, and stop the migration until they're corrected", async () => {
    await create(patients({ email: optional, code: optional }));
    await db.query(
      "INSERT INTO patients (email, code) VALUES ('a@x', 'a'), ('a@x', 'b'), ('b@x', NULL), ('b@x', NULL), (NULL, NULL), (NULL, NULL)",
    );
    const after = patients(
      { email: { ...optional, unique: true }, code: name },
      { indexes: [{ fields: ["email", "code"], unique: true }] },
    );
    expect(await migrate([after])).toEqual({
      summaries: ["make code required", "make email unique", "add the unique index uq_patients_email_code"],
      problems: ["it's empty in 4 rows", "2 values would be in more than one row"],
    });

    await db.query("UPDATE patients SET email = NULL WHERE code IS NULL OR code = 'b'");
    expect((await migrate([after], { fill: ["patients.code=none"] })).problems).toEqual([]);
    expect(await tableOf(after)).toEqual(liveTable(after));
    expect(await read("SELECT count(*)::int AS count FROM patients WHERE code = 'none'")).toEqual([{ count: 4 }]);
  });

  it("are accepted again once the definition does", async () => {
    const strict = patients({ code: { ...name, unique: true } }, { indexes: [{ fields: ["code"], unique: true }] });
    await create(strict);
    await migrate([patients({ code: optional })]);
    await db.query("INSERT INTO patients (code) VALUES ('a'), ('a'), (NULL)");
    expect(await tableOf(strict)).toEqual(liveTable(patients({ code: optional })));
  });
});

describe("a field that's gone from the definition", () => {
  it("keeps its values, and is deleted when that's asked for", async () => {
    await create(patients({ name, nickname: name }));
    await db.query("INSERT INTO patients (name, nickname) VALUES ('Asha', 'Ash')");
    const after = patients({ name });
    await migrate([after]);
    const { app } = await start([after]);
    expect((await app.post("/api/patients", { name: "Bibek" })).status).toBe(201);
    await app.close();
    expect(await read("SELECT name, nickname FROM patients ORDER BY name")).toEqual([
      { name: "Asha", nickname: "Ash" },
      { name: "Bibek", nickname: null },
    ]);

    await migrate([after], { drop: ["patients.nickname"] });
    expect(await tableOf(after)).toEqual(liveTable(after));
    // A deployment that asks again finds nothing to do.
    expect(await migrate([after], { drop: ["patients.nickname"] })).toEqual({ problems: [], summaries: [] });
  });
});

describe("a table that somebody else made", () => {
  it("gets what AdminX needs, and keeps the rest", async () => {
    await db.query(`CREATE TABLE patients (
      id integer PRIMARY KEY,
      name varchar(100) NOT NULL,
      weight numeric(5, 2) NOT NULL,
      "home ""address""" text NOT NULL,
      CONSTRAINT one_name_each UNIQUE (name)
    )`);
    await db.query("CREATE INDEX tall_names ON patients (upper(name)) WHERE id > 5");
    await db.query("INSERT INTO patients VALUES (3, 'Asha', 61.25, 'Patan'), (7, 'Bibek', 70, 'Bhaktapur')");
    const entity = patients({ id: { type: "integer" }, name, weight: { type: "float" } });
    expect(await migrate([entity])).toEqual({
      problems: [],
      summaries: [
        "generate the id of new rows",
        "change the type of name from VARCHAR(100) to VARCHAR(255)",
        'let "home \\"address\\"" be empty in new rows, because the definition doesn\'t have it',
      ],
    });

    const { app, warnings } = await start([entity]);
    const added = await app.post("/api/patients", { name: "Chandra", weight: 55.5 });
    await app.close();
    expect(warnings).toEqual([]);
    expect(added.body.responseObject).toMatchObject({ id: 8, name: "Chandra" });
    expect((await tableOf(entity)).indexes.map((index) => index.name)).toEqual([
      "one_name_each",
      "patients_pkey",
      "tall_names",
    ]);
  });

  it("can have indexes that do the work of AdminX's, and others that don't", async () => {
    await create(patients({ name, phone: optional }));
    await db.query("CREATE INDEX some_names ON patients (name) WHERE phone IS NULL");
    await db.query("CREATE INDEX hashed_phones ON patients USING hash (phone)");
    const indexed = patients({ name: { ...name, indexed: true }, phone: { ...optional, indexed: true } });
    expect((await migrate([indexed])).summaries).toEqual([
      "add the index idx_patients_name",
      "add the index idx_patients_phone",
    ]);

    // The phone is only stored along with the name. The names are what's unique.
    await db.query("CREATE UNIQUE INDEX one_name_each ON patients (name) INCLUDE (phone)");
    const unique = (...fields: string[]) =>
      patients({ name, phone: optional }, { indexes: [{ fields, unique: true }] });
    expect((await migrate([unique("name")])).summaries).toEqual([]);
    expect((await migrate([unique("name", "phone")])).summaries).toEqual([
      "add the unique index uq_patients_name_phone",
    ]);
  });

  it("counts ids from 1 when it's empty", async () => {
    await db.query("CREATE TABLE patients (id smallint PRIMARY KEY, name varchar(255) NOT NULL)");
    await migrate([patients({ id: { type: "smallint" }, name })]);
    expect(await read("INSERT INTO patients (name) VALUES ('Asha') RETURNING id")).toEqual([{ id: 1 }]);
  });

  it("can be a view, which stays as it is", async () => {
    await db.query("CREATE VIEW patients AS SELECT gen_random_uuid() AS id, 'Asha'::varchar(255) AS name");
    const { app, warnings } = await start([patients({ name: { ...name, indexed: true } })]);
    const { body } = await app.get("/api/patients");
    await app.close();
    expect(warnings).toEqual([]);
    expect(body.responseObject.rows).toMatchObject([{ name: "Asha" }]);
  });
});

describe("a migration", () => {
  it("is made as a whole, or not at all", async () => {
    await create(patients({ name, age: { type: "smallint" } }));
    await db.query("INSERT INTO patients (name, age) VALUES ('Asha', 34)");
    await db.query("CREATE VIEW ages AS SELECT age FROM patients");
    const before = await tableOf(patients({}));

    const after = patients({ age: { type: "integer" }, phone: optional });
    const failed = migrate([after], { rename: ["patients.name=phone"] });
    await expect(failed).rejects.toThrow(
      /^Nothing was changed\. Postgres refused this:\n\nALTER TABLE "patients" ALTER COLUMN "age" TYPE INTEGER;\n\ncannot alter type of a column used by a view or rule\nrule _RETURN on view ages/,
    );
    expect(await tableOf(patients({}))).toEqual(before);
    expect(await read("SELECT name, age FROM patients")).toEqual([{ name: "Asha", age: 34 }]);
  });

  it("is made once when two people run it at the same time", async () => {
    await create(patients({ name }));
    const after = [patients({ name, phone: optional })];
    const plans = await Promise.all([1, 2, 3].map(() => planMigration(db.query, after)));
    const made = await Promise.all(plans.map((plan) => applyMigration(db.transaction, plan)));
    expect(made.filter(Boolean)).toHaveLength(1);
    expect(await migrate(after)).toEqual({ problems: [], summaries: [] });
  });
});

describe("AdminX's start", () => {
  const unique = patients({ code: optional }, { indexes: [{ fields: ["code"], unique: true }] });

  it("adds an index that's missing, and goes on without a unique one that the rows don't allow", async () => {
    await create(patients({ code: optional }));
    await db.query("INSERT INTO patients (code) VALUES ('a'), ('a')");
    const first = await start([unique]);
    expect((await first.app.get("/api/patients")).body.responseObject.total).toBe(2);
    await first.app.close();
    expect(first.warnings).toEqual([expect.stringContaining("would add the unique index uq_patients_code.")]);

    await db.query("UPDATE patients SET code = NULL");
    const second = await start([unique]);
    await second.app.close();
    expect(second.warnings).toEqual([]);
    expect(await tableOf(unique)).toEqual(liveTable(unique));
  });

  it("can be that of several servers at once", async () => {
    const started = await Promise.all([1, 2, 3, 4].map(() => start(exampleEntities)));
    for (const { app } of started) await app.close();
    expect(started.flatMap(({ warnings }) => warnings)).toEqual([]);
    expect(await migrate(exampleEntities)).toEqual({ problems: [], summaries: [] });
  });

  it("gives each of two indexes with the same usual name one of its own", async () => {
    const indexed = (key: string, column: string) =>
      resolveEntity({ key, fields: [{ key: column, dbConfig: { type: "varchar", indexed: true } }] });
    const entities = [indexed("a_b", "c"), indexed("a", "b_c")];
    for (const _start of ["first", "second"]) {
      const { app, warnings } = await start(entities);
      await app.close();
      expect(warnings).toEqual([]);
    }
    expect(await migrate(entities)).toEqual({ problems: [], summaries: [] });
    expect((await tableOf(entities[1])).indexes).toHaveLength(2);
  });
});
