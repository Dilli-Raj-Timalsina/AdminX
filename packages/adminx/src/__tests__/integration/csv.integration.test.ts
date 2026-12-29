import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { adminx } from "@/adminx";
import { EXPORT_BATCH } from "@/core/crud-service";
import { parseCsv } from "@/core/csv";
import { type EntityDefinition, defineEntity } from "@/entities";
import { TicketEntity, WidgetEntity } from "./entities";
import { createSchema } from "./harness";

/** A row for each number, with ties and empty values in the columns it's sorted by. */
const NumberEntity = defineEntity({
  key: "numbers",
  fields: [
    { key: "id", dbConfig: { type: "integer" } },
    { key: "tens", dbConfig: { type: "integer", nullable: true } },
    { key: "word", dbConfig: { type: "varchar", nullable: true } },
    { key: "seenAt", dbConfig: { type: "timestamptz", nullable: true } },
  ],
});

let schema: Awaited<ReturnType<typeof createSchema>>;
let close: () => Promise<unknown>;
let api: string;

beforeAll(async () => {
  // A time zone other than UTC, to notice a time that moves by it.
  schema = await createSchema("-c TimeZone=Asia/Kathmandu");
  const handler = adminx({
    database: schema.pool,
    logger: false,
    entities: [WidgetEntity, TicketEntity, NumberEntity],
  });
  await handler.ready();
  const server = express().use(handler).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  close = async () => {
    await new Promise((resolve) => server.close(resolve));
    await handler.close();
    await schema.close();
  };
});

afterAll(() => close?.());
afterEach(() => vi.unstubAllEnvs());

const exported = async (path: string) => {
  const response = await fetch(`${api}/${path}`);
  expect(response.status).toBe(200);
  return (await response.text()).replace(/^\uFEFF/, "");
};
const load = async (path: string, body: string) => {
  const response = await fetch(`${api}/${path}`, { method: "POST", headers: { "content-type": "text/csv" }, body });
  return { status: response.status, body: (await response.json()) as any };
};
const rowsOf = async (table: string) => (await schema.pool.query(`SELECT * FROM ${table} ORDER BY id`)).rows;

const WIDGETS = `name,code,batch,stock,active,notes,tiny,price,made_on,seen_at,extra,kind,ref
"Desk, oak",D-1,1,5,yes,"=1+1",7,12.5,2024-03-09,2024-03-09T10:20:30.123456Z,"{""a"": [1, null], ""b"": ""x""}",a,9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b
लैंप,D-2,1,0,no,"two
lines",,0.1,,2024-03-09 10:20:30+05:45,"[""=1""]",b,
Chair,D-3,1,-4,TRUE,"",,,,,,,
`;

describe("export and import", () => {
  it("imports every column type, and an export has the same records", async () => {
    expect(await load("widgets/import", WIDGETS)).toMatchObject({
      status: 200,
      body: { responseObject: { created: 3, updated: 0 } },
    });
    const file = await exported("widgets/export?sort=code");
    const [header, ...lines] = parseCsv(file).map(({ cells }) => cells);
    const row = (index: number) => Object.fromEntries(header.map((name, column) => [name, lines[index][column]]));
    expect(row(0)).toMatchObject({
      name: "Desk, oak",
      active: "true",
      notes: "'=1+1",
      price: "12.5",
      made_on: "2024-03-09",
      seen_at: "2024-03-09T10:20:30.123456Z",
      extra: '{"a":[1,null],"b":"x"}',
    });
    expect(row(1)).toMatchObject({ name: "लैंप", notes: "two\nlines", seen_at: "2024-03-09T04:35:30Z", tiny: null });
    expect(row(2)).toMatchObject({ stock: "-4", notes: "", price: null, extra: null });

    // Into an empty table, the file makes the same records again, ids included.
    const before = await rowsOf("widgets");
    await schema.pool.query("DELETE FROM widgets");
    expect((await load("widgets/import", file)).body.responseObject).toEqual({ created: 3, updated: 0 });
    const withoutTimes = (rows: any[]) => rows.map(({ created_at, updated_at, ...rest }) => rest);
    expect(withoutTimes(await rowsOf("widgets"))).toEqual(withoutTimes(before));
  });

  it("keeps a TIMESTAMP as it's stored, as the API returns it, whatever the server's time zone", async () => {
    vi.stubEnv("TZ", "America/New_York");
    // New York's clocks skip 02:30 on this day.
    const times = ["2024-03-10T02:30:00", "2024-06-02T09:30:00.123456"];
    const file = `name,code,batch,stock,active,starts_at\n${times.map((time, n) => `T,T-${n},1,1,yes,${time}\n`).join("")}`;
    expect((await load("widgets/import", file)).body.responseObject).toEqual({ created: 2, updated: 0 });

    const response = await fetch(`${api}/widgets?name=T&sort=code`);
    const { responseObject } = (await response.json()) as any;
    expect(responseObject.rows.map((row: any) => row.starts_at)).toEqual(times);
    const [header, ...lines] = parseCsv(await exported("widgets/export?name=T&sort=code")).map(({ cells }) => cells);
    expect(lines.map((cells) => cells[header.indexOf("starts_at")])).toEqual(times);
    await schema.pool.query("DELETE FROM widgets WHERE name = 'T'");
  });

  it("updates the records that are there, in the file's columns only, and creates the others", async () => {
    const [first] = (await schema.pool.query("SELECT * FROM widgets WHERE code = 'D-1'")).rows;
    const id = "00000000-0000-4000-8000-000000000001";
    const file = `id,name,code,batch,stock,active\n${first.id},Table,D-1,1,6,no\n${id},Shelf,D-4,1,1,yes\n`;
    expect((await load("widgets/import?existing=update", file)).body.responseObject).toEqual({
      created: 1,
      updated: 1,
    });
    const [changed] = (await schema.pool.query("SELECT * FROM widgets WHERE code = 'D-1'")).rows;
    expect(changed).toMatchObject({
      name: "Table",
      stock: 6,
      active: false,
      notes: "=1+1",
      created_at: first.created_at,
    });
    expect(changed.updated_at.getTime()).toBeGreaterThan(first.updated_at.getTime());
    expect((await schema.pool.query("SELECT name FROM widgets WHERE id = $1", [id])).rows).toEqual([{ name: "Shelf" }]);
  });

  it("creates nothing when one row conflicts, and names the row", async () => {
    const before = await rowsOf("widgets");
    const columns = "name,code,batch,stock,active";
    const taken = await load("widgets/import", `${columns}\nNew,D-9,1,1,yes\nOther,D-2,2,1,yes\n`);
    expect(taken.status).toBe(409);
    expect(taken.body.message).toBe("Nothing was imported. Row 3, code: Key (code)=(D-2) already exists.");

    // Two rows of the file with the same values, in a key of two columns or of one.
    const twice = await load("widgets/import", `${columns}\nA,D-10,1,1,yes\nB,D-10,1,1,yes\n`);
    expect(twice.status).toBe(409);
    expect(twice.body.responseObject.errors.map(({ path }: any) => path)).toEqual([
      [2, "code"],
      [3, "code"],
    ]);
    const known = await load("widgets/import", `id,${columns}\n${before[0].id},A,D-11,1,1,yes\n`);
    expect(known.body.responseObject.errors).toMatchObject([{ path: [2, "id"] }]);
    // A value that the schema allows and the column can't hold.
    expect((await load("widgets/import", `${columns}\nA,D-12,1,1,yes\nB,D-13,99999999999,1,yes\n`)).status).toBe(400);
    expect(await rowsOf("widgets")).toEqual(before);
  });

  it("creates records with the ids in the file, and goes on counting after them", async () => {
    await load("tickets/import", "title\nfirst\n");
    // One row with an id and one without, in one file.
    const file = "id,title\n40,forty\n,generated\n";
    expect((await load("tickets/import", file)).body.responseObject).toEqual({ created: 2, updated: 0 });
    await load("tickets/import", "title\nlast\n");
    const rows = await rowsOf("tickets");
    expect(rows.map(({ title }) => title)).toEqual(["first", "forty", "generated", "last"]);
    // An id lower than the others doesn't turn the sequence back.
    await load("tickets/import", "id,title\n5,five\n");
    expect((await load("tickets/import", "title\nafter\n")).status).toBe(200);
    expect((await rowsOf("tickets")).at(-1).title).toBe("after");
  });
});

describe("an export of more rows than one batch", () => {
  const COUNT = EXPORT_BATCH * 2 + 17;

  beforeAll(async () => {
    await schema.pool.query(
      `INSERT INTO numbers (tens, word, seen_at)
       SELECT CASE WHEN n % 7 = 0 THEN NULL ELSE n / 10 END, CASE WHEN n % 3 = 0 THEN NULL ELSE chr(97 + n % 26) END,
              CASE WHEN n % 5 = 0 THEN NULL ELSE '2025-01-01'::timestamptz + n / 4 * interval '1 microsecond' END
       FROM generate_series(1, $1) AS n`,
      [COUNT],
    );
  });

  const idsOf = async (query: string) =>
    parseCsv(await exported(`numbers/export?${query}`))
      .slice(1)
      .map(({ cells }) => Number(cells[0]));

  it.each([
    ["", "id"],
    ["sort=-id", "id DESC"],
    ["sort=tens", "tens, id"],
    ["sort=-tens", "tens DESC, id"],
    ["sort=word,-tens", "word, tens DESC, id"],
    ["sort=-word,tens,-id", "word DESC, tens, id DESC"],
    ["sort=seen_at", "seen_at, id"],
    ["sort=-seen_at,word", "seen_at DESC, word, id"],
  ])("has every row once, in the order that Postgres gives them, for ?%s", async (query, order) => {
    const { rows } = await schema.pool.query(`SELECT id FROM numbers ORDER BY ${order}`);
    expect(await idsOf(query)).toEqual(rows.map(({ id }) => id));
  });

  it("applies the filters to every batch", async () => {
    const ids = await idsOf("sort=-tens&word[ne]=b&id[gt]=100");
    const { rows } = await schema.pool.query(
      "SELECT id FROM numbers WHERE word IS DISTINCT FROM 'b' AND id > 100 ORDER BY tens DESC, id",
    );
    expect(rows.length).toBeGreaterThan(EXPORT_BATCH);
    expect(ids).toEqual(rows.map(({ id }) => id));
  });

  it("imports as many", async () => {
    const file = await exported("numbers/export");
    expect((await load("numbers/import?existing=update", file)).body.responseObject).toEqual({
      created: 0,
      updated: COUNT,
    });
  });
});

describe("records that refer to others", () => {
  const serveEntities = async (...entities: EntityDefinition[]) => {
    const handler = adminx({ database: schema.pool, logger: false, entities });
    await handler.ready();
    const server = express().use(handler).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    return {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`,
      stop: async () => {
        await new Promise((resolve) => server.close(resolve));
        await handler.close();
      },
    };
  };

  it("are exported in the order of the others' names, and imported unless one is missing", async () => {
    const { url, stop } = await serveEntities(
      {
        key: "authors",
        fields: [
          { key: "id", dbConfig: { type: "integer" } },
          { key: "name", dbConfig: { type: "varchar", nullable: true } },
        ],
      },
      {
        key: "posts",
        fields: [
          { key: "id", dbConfig: { type: "integer" } },
          { key: "authorId", dbConfig: { type: "integer", nullable: true, references: "authors" } },
        ],
      },
    );
    // Names that repeat, authors without one, and posts without an author, in more rows than one batch.
    await schema.pool.query(
      "INSERT INTO authors (name) SELECT CASE WHEN n % 5 > 0 THEN 'Author ' || n % 7 END FROM generate_series(1, 40) AS n",
    );
    await schema.pool.query(
      "INSERT INTO posts (author_id) SELECT CASE WHEN n % 9 > 0 THEN 1 + n % 40 END FROM generate_series(1, $1) AS n",
      [EXPORT_BATCH + 500],
    );
    for (const [sort, order] of [
      ["author", "a.name, p.id"],
      ["-author,-id", "a.name DESC, p.id DESC"],
    ]) {
      const text = await (await fetch(`${url}/posts/export?sort=${sort}&id[gt]=3`)).text();
      const ids = parseCsv(text)
        .slice(1)
        .map(({ cells }) => Number(cells[0]));
      const { rows } = await schema.pool.query(
        `SELECT p.id FROM posts p LEFT JOIN authors a ON a.id = p.author_id WHERE p.id > 3 ORDER BY ${order}`,
      );
      expect(ids).toEqual(rows.map(({ id }) => id));
    }

    const response = await fetch(`${url}/posts/import`, {
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: "author_id\n1\n\n999\n",
    });
    expect(response.status).toBe(409);
    expect(((await response.json()) as any).message).toBe(
      "Nothing was imported. Row 4, author_id: No author has the id 999",
    );
    await stop();
  });

  it("don't bring along columns that the others' definition leaves out", async () => {
    await schema.pool.query(`
      CREATE TABLE members (id serial PRIMARY KEY, name text NOT NULL, password_hash text);
      CREATE TABLE visits (id serial PRIMARY KEY, member_id integer NOT NULL REFERENCES members);
      INSERT INTO members (name, password_hash) VALUES ('Ada', 'secret');
      INSERT INTO visits (member_id) VALUES (1)`);
    const { url, stop } = await serveEntities(
      {
        key: "members",
        fields: [
          { key: "id", dbConfig: { type: "integer" } },
          { key: "name", dbConfig: { type: "text" } },
        ],
      },
      {
        key: "visits",
        fields: [
          { key: "id", dbConfig: { type: "integer" } },
          { key: "memberId", dbConfig: { type: "integer", references: "members" } },
        ],
      },
    );
    for (const path of [
      "visits/1?include=member",
      "visits?include=member",
      "visits/aggregate?groupBy=member_id&include=member",
    ]) {
      const text = await (await fetch(`${url}/${path}`)).text();
      expect(text).toContain('"Ada"');
      expect(text).not.toContain("password_hash");
    }
    await stop();
  });
});

describe("a table that another tool made", () => {
  it("lists, exports, imports and searches its own types of columns, and keeps the others to itself", async () => {
    await schema.pool.query(`
      CREATE TYPE mood AS ENUM ('happy', 'sad');
      CREATE TABLE people (
        id bigserial PRIMARY KEY,
        name text NOT NULL,
        mood mood NOT NULL,
        balance numeric(12, 2),
        visits bigint NOT NULL DEFAULT 0,
        password_hash text
      );
      INSERT INTO people (name, mood, balance, visits, password_hash) VALUES ('Ada', 'happy', 12.50, 3, 'secret')`);
    const people = defineEntity({
      key: "people",
      fields: [
        { key: "id", dbConfig: { type: "integer" } },
        { key: "name", dbConfig: { type: "text" } },
        {
          key: "mood",
          dbConfig: { type: "varchar" },
          inputOptions: {
            selectOptions: [
              { label: "Happy", value: "happy" },
              { label: "Sad", value: "sad" },
            ],
          },
        },
        { key: "balance", dbConfig: { type: "float", nullable: true } },
        { key: "visits", dbConfig: { type: "float" } },
      ],
    });
    const handler = adminx({ database: schema.pool, logger: false, entities: [people] });
    await handler.ready();
    const server = express().use(handler).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/people`;
    const json = async (path: string, init?: RequestInit) =>
      ((await (await fetch(`${url}${path}`, init)).json()) as any).responseObject;

    const ada = { id: 1, name: "Ada", mood: "happy", balance: 12.5, visits: 3 };
    expect((await json("?search=happ")).rows).toEqual([ada]);
    expect((await json("?mood=sad")).rows).toEqual([]);
    expect(await json("/1")).toEqual(ada);
    const file = await (await fetch(`${url}/export`)).text();
    expect(file).toBe("id,name,mood,balance,visits\r\n1,Ada,happy,12.5,3\r\n");
    const imported = await json("/import?existing=update", {
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: "id,name,mood,balance,visits\n1,Ada,sad,0.1,4\n,Bo,happy,,1\n",
    });
    expect(imported).toEqual({ created: 1, updated: 1 });
    expect((await schema.pool.query("SELECT * FROM people ORDER BY id")).rows).toMatchObject([
      { name: "Ada", mood: "sad", password_hash: "secret" },
      { name: "Bo", mood: "happy", password_hash: null },
    ]);

    await new Promise((resolve) => server.close(resolve));
    await handler.close();
  });

  it("changes records whose definition leaves a required column out, and ids that Postgres always generates", async () => {
    await schema.pool.query(`
      CREATE TABLE accounts (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        name varchar(255) NOT NULL,
        password_hash text NOT NULL
      );
      INSERT INTO accounts (name, password_hash) VALUES ('Ada', 'a'), ('Bob', 'b')`);
    const accounts = defineEntity({
      key: "accounts",
      fields: [
        { key: "id", dbConfig: { type: "integer" } },
        { key: "name", dbConfig: { type: "varchar" } },
      ],
    });
    const handler = adminx({ database: schema.pool, logger: false, entities: [accounts] });
    await handler.ready();
    const server = express().use(handler).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/accounts/import?existing=update`;
    const send = async (body: string) =>
      (await (await fetch(url, { method: "POST", headers: { "content-type": "text/csv" }, body })).json()) as any;

    expect((await send("id,name\n1,Ada Lovelace\n2,Bob\n")).responseObject).toEqual({ created: 0, updated: 2 });
    expect(await rowsOf("accounts")).toEqual([
      { id: 1, name: "Ada Lovelace", password_hash: "a" },
      { id: 2, name: "Bob", password_hash: "b" },
    ]);
    // A new record needs the column, so nothing in this file is saved.
    expect(await send("id,name\n1,Changed\n9,New\n")).toMatchObject({ success: false, statusCode: 400 });
    expect((await rowsOf("accounts")).map(({ name }) => name)).toEqual(["Ada Lovelace", "Bob"]);

    await schema.pool.query("ALTER TABLE accounts ALTER password_hash DROP NOT NULL");
    expect((await send("id,name\n9,New\n,Generated\n")).responseObject).toEqual({ created: 2, updated: 0 });
    expect((await rowsOf("accounts")).slice(2)).toMatchObject([{ id: 9, name: "New" }, { name: "Generated" }]);
    await new Promise((resolve) => server.close(resolve));
    await handler.close();
  });
});
