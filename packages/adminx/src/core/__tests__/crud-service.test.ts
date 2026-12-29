import { beforeEach, describe, expect, it, vi } from "vitest";

import { CodeEntity, EveryTypeEntity, PersonEntity, ProductEntity } from "../../__tests__/fixtures";
import { type FieldDefinition, type IEntity, defineEntity } from "../../entities";
import { CrudService } from "../crud-service";

const query = vi.fn();
const crudService = new CrudService({ query: (text, values) => query(text, values) });

describe("CrudService", () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [{ id: "row-1" }] });
  });

  it("puts only quoted entity columns into the SQL text; values go in as parameters", async () => {
    await crudService.create(ProductEntity, { name: "Desk", "name) VALUES ($1) --": "x", stock: undefined });
    expect(query).toHaveBeenCalledWith('INSERT INTO "products" ("name") VALUES ($1) RETURNING *', ["Desk"]);
  });

  it("builds parameterised equality filters", async () => {
    await crudService.findAll(ProductEntity, { filters: { is_active: true, stock: 3, "1=1 OR id": "x" } });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "is_active" = $1 AND "stock" = $2 ORDER BY "id"',
      [true, 3],
    );
  });

  it("builds each operator's condition, with every value bound as a parameter", async () => {
    await crudService.findAll(ProductEntity, {
      filters: {
        stock: { gte: 3, lt: 10 },
        status: { in: ["draft", "live"] },
        name: { contains: "50%" },
        price: { ne: 9.5 },
        launched_at: { null: false },
      },
    });
    expect(query).toHaveBeenCalledWith(
      `SELECT * FROM "products" WHERE "stock" >= $1 AND "stock" < $2 AND "status" = ANY($3) AND "name" ILIKE $4 ESCAPE '\\' AND "price" IS DISTINCT FROM $5 AND "launched_at" IS NOT NULL ORDER BY "id"`,
      [3, 10, ["draft", "live"], "%50\\%%", 9.5],
    );
  });

  it("matches NULL with eq null or null true, and anything else with ne null", async () => {
    await crudService.findAll(ProductEntity, {
      filters: { price: { ne: null }, launched_at: { null: true, eq: null } },
    });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "price" IS NOT NULL AND "launched_at" IS NULL AND "launched_at" IS NULL ORDER BY "id"',
      [],
    );
  });

  it("checks a multi-select's list with jsonb containment, its options sent as JSON text", async () => {
    const tags = {
      key: "tags",
      dbConfig: { columnName: "tags", type: "jsonb" as const },
      inputOptions: { type: "multi-select" as const, label: "Tags", selectOptions: [{ label: "New", value: "new" }] },
    };
    const Tagged = { ...ProductEntity, fields: [...ProductEntity.fields, tags] };
    await crudService.findAll(Tagged, { filters: { tags: { has: ["new", "sale"] } } });
    expect(query).toHaveBeenLastCalledWith('SELECT * FROM "products" WHERE "tags" @> $1::jsonb ORDER BY "id"', [
      '["new","sale"]',
    ]);
    await crudService.findAll(Tagged, { filters: { tags: ["new"] } });
    expect(query).toHaveBeenLastCalledWith('SELECT * FROM "products" WHERE "tags" @> $1::jsonb ORDER BY "id"', [
      '["new"]',
    ]);
  });

  it("matches NULL with a bare null, in jsonb columns too", async () => {
    const tags = {
      key: "tags",
      dbConfig: { columnName: "tags", type: "jsonb" as const, nullable: true },
      inputOptions: { type: "multi-select" as const, label: "Tags", selectOptions: [{ label: "New", value: "new" }] },
    };
    const Tagged = { ...ProductEntity, fields: [...ProductEntity.fields, tags] };
    await crudService.findAll(Tagged, { filters: { price: null, metadata: null, tags: null } });
    expect(query).toHaveBeenLastCalledWith(
      'SELECT * FROM "products" WHERE "price" IS NULL AND "metadata" IS NULL AND "tags" IS NULL ORDER BY "id"',
      [],
    );
  });

  it("leaves out operators a column doesn't support, and anything that isn't an operator", async () => {
    await crudService.findAll(ProductEntity, {
      filters: { is_active: { gt: true }, stock: { contains: "3" }, metadata: { eq: {} }, name: { "1=1; --": "x" } },
    });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" ORDER BY "id"', []);
  });

  it("aggregates every matching row into one group without groupBy", async () => {
    query.mockResolvedValue({ rows: [{ count: "3", a0: "12", a1: "9.5" }] });
    const result = await crudService.aggregate(ProductEntity, {
      filters: { status: "live" },
      sum: ["stock"],
      avg: ["price"],
    });
    expect(query).toHaveBeenCalledWith(
      'SELECT COUNT(*) AS "count", SUM("stock") AS "a0", AVG("price") AS "a1" FROM "products" WHERE "status" = $1',
      ["live"],
    );
    expect(result.responseObject).toEqual({
      groups: [{ group: {}, count: 3, sum: { stock: 12 }, avg: { price: 9.5 } }],
      hasMore: false,
    });
  });

  it("groups by columns and date periods, sorted, asking for one group more than the limit", async () => {
    query.mockResolvedValue({
      rows: [
        { g0: "2026-12-01", g1: "live", count: "5", a0: 20 },
        { g0: "2026-11-01", g1: "live", count: "2", a0: 8 },
        { g0: "2026-11-01", g1: "draft", count: "1", a0: null },
      ],
    });
    const result = await crudService.aggregate(ProductEntity, {
      groupBy: [{ column: "launched_at", interval: "month" }, { column: "status" }],
      max: ["price"],
      sort: [{ by: "count", descending: true }],
      limit: 2,
    });
    expect(query).toHaveBeenCalledWith(
      `SELECT to_char(date_trunc('month', "launched_at"), 'YYYY-MM-DD') AS "g0", "status" AS "g1", COUNT(*) AS "count", MAX("price") AS "a0" FROM "products" GROUP BY 1, 2 ORDER BY "count" DESC, "g0", "g1" LIMIT $1`,
      [3],
    );
    expect(result.responseObject).toEqual({
      groups: [
        { group: { launched_at: "2026-12-01", status: "live" }, count: 5, max: { price: 20 } },
        { group: { launched_at: "2026-11-01", status: "live" }, count: 2, max: { price: 8 } },
      ],
      hasMore: true,
    });
  });

  it("groups a timestamptz column by date in the time zone, bound as a parameter", async () => {
    query.mockResolvedValue({ rows: [] });
    await crudService.aggregate(EveryTypeEntity, {
      filters: { label: "a" },
      groupBy: [
        { column: "happened_at", interval: "day" },
        { column: "starts_at", interval: "day" },
        { column: "due_on", interval: "day" },
      ],
      timeZone: "Asia/Kathmandu",
    });
    expect(query).toHaveBeenCalledWith(
      `SELECT to_char(date_trunc('day', "happened_at" AT TIME ZONE $1), 'YYYY-MM-DD') AS "g0", to_char(date_trunc('day', "starts_at"), 'YYYY-MM-DD') AS "g1", to_char(date_trunc('day', "due_on"), 'YYYY-MM-DD') AS "g2", COUNT(*) AS "count" FROM "every_types" WHERE "label" = $2 GROUP BY 1, 2, 3 ORDER BY "g0", "g1", "g2" LIMIT $3`,
      ["Asia/Kathmandu", "a", 101],
    );
  });

  it("answers 400 when Postgres doesn't know the time zone", async () => {
    query.mockRejectedValue(Object.assign(new Error('time zone "US/Pacific-New" not recognized'), { code: "22023" }));
    const result = await crudService.aggregate(EveryTypeEntity, {
      groupBy: [{ column: "happened_at", interval: "day" }],
      timeZone: "US/Pacific-New",
    });
    expect(result.statusCode).toBe(400);
    expect(result.message).toBe('time zone "US/Pacific-New" not recognized');
  });

  it("computes a function the sort names, and leaves out what the entity can't aggregate", async () => {
    query.mockResolvedValue({ rows: [] });
    await crudService.aggregate(ProductEntity, {
      groupBy: [
        { column: "status", interval: "month" },
        { column: "metadata" },
        { column: '"id"; DROP TABLE products; --' },
        { column: "status" },
      ],
      sum: ["name", "stock"],
      sort: [{ by: "sum.price", descending: true }, { by: "avg.name" }, { by: "1; --" }],
    });
    expect(query).toHaveBeenCalledWith(
      'SELECT "status" AS "g0", COUNT(*) AS "count", SUM("stock") AS "a0", SUM("price") AS "a1" FROM "products" GROUP BY 1 ORDER BY "a1" DESC, "g0" LIMIT $1',
      [101],
    );
  });

  it("lists everything, by primary key, when there are no filters", async () => {
    await crudService.findAll(ProductEntity);
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" ORDER BY "id"', []);
  });

  it("matches a null filter with IS NULL", async () => {
    await crudService.findAll(ProductEntity, { filters: { price: null, stock: 3 } });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "price" IS NULL AND "stock" = $1 ORDER BY "id"',
      [3],
    );
  });

  it("passes LIMIT and OFFSET as parameters", async () => {
    await crudService.findAll(ProductEntity, { filters: { is_active: true }, limit: 10, offset: 20 });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "is_active" = $1 ORDER BY "id" LIMIT $2 OFFSET $3',
      [true, 10, 20],
    );
  });

  it("sorts by sortable columns only, then by primary key", async () => {
    await crudService.findAll(ProductEntity, {
      sort: [
        { column: "stock", descending: true },
        { column: "name" },
        { column: "metadata" },
        { column: '"id"; DROP TABLE products; --' },
      ],
    });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" ORDER BY "stock" DESC, "name", "id"', []);
  });

  it("doesn't add the primary key again when the sort names it", async () => {
    await crudService.findAll(ProductEntity, { sort: [{ column: "id", descending: true }] });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" ORDER BY "id" DESC', []);
  });

  it("searches every text column with one parameter, its wildcards escaped", async () => {
    await crudService.findAll(ProductEntity, { filters: { stock: 3 }, search: "50%_off\\" });
    expect(query).toHaveBeenCalledWith(
      `SELECT * FROM "products" WHERE "stock" = $1 AND ("name" ILIKE $2 ESCAPE '\\' OR "sku" ILIKE $2 ESCAPE '\\' OR "warehouse" ILIKE $2 ESCAPE '\\' OR "status"::TEXT ILIKE $2 ESCAPE '\\') ORDER BY "id"`,
      [3, "%50\\%\\_off\\\\%"],
    );
  });

  it("matches nothing when no column can be searched, without an unused parameter", async () => {
    const fields = ProductEntity.fields.filter((field) => !["char", "varchar", "text"].includes(field.dbConfig.type));
    await crudService.findAll({ ...ProductEntity, fields }, { search: "desk" });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "products" WHERE FALSE ORDER BY "id"', []);
  });

  it("counts the rows that match the filters and search", async () => {
    query.mockResolvedValue({ rows: [{ total: "42" }] });
    const response = await crudService.count(ProductEntity, { filters: { is_active: true }, search: "desk" });
    expect(query).toHaveBeenCalledWith(
      `SELECT COUNT(*) AS total FROM "products" WHERE "is_active" = $1 AND ("name" ILIKE $2 ESCAPE '\\' OR "sku" ILIKE $2 ESCAPE '\\' OR "warehouse" ILIKE $2 ESCAPE '\\' OR "status"::TEXT ILIKE $2 ESCAPE '\\')`,
      [true, "%desk%"],
    );
    expect(response.responseObject).toBe(42);
  });

  it("returns a page of rows with the number of matching rows on all pages", async () => {
    const rows = [{ id: "row-11" }, { id: "row-12" }];
    query.mockImplementation(async (sql: string) =>
      sql.startsWith("SELECT COUNT") ? { rows: [{ total: "12" }] } : { rows },
    );
    const response = await crudService.findPage(ProductEntity, {
      filters: { is_active: true },
      sort: [{ column: "name" }],
      page: 2,
      pageSize: 10,
    });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "products" WHERE "is_active" = $1 ORDER BY "name", "id" LIMIT $2 OFFSET $3',
      [true, 10, 10],
    );
    expect(query).toHaveBeenCalledWith('SELECT COUNT(*) AS total FROM "products" WHERE "is_active" = $1', [true]);
    expect(response.statusCode).toBe(200);
    expect(response.responseObject).toEqual({ rows, total: 12, page: 2, pageSize: 10 });
  });

  it("fails the page when counting fails", async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.startsWith("SELECT COUNT")) throw new Error("connection lost");
      return { rows: [] };
    });
    const response = await crudService.findPage(ProductEntity, { page: 1, pageSize: 10 });
    expect(response.success).toBe(false);
    expect(response.statusCode).toBe(500);
  });

  it("never updates the primary key", async () => {
    await crudService.update(ProductEntity, "abc", { id: "other", stock: 5 });
    expect(query).toHaveBeenCalledWith('UPDATE "products" SET "stock" = $1 WHERE "id" = $2 RETURNING *', [5, "abc"]);
  });

  it("refuses an update with nothing to change", async () => {
    const response = await crudService.update(ProductEntity, "abc", { id: "other" });
    expect(response.statusCode).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("returns the created row with status 201", async () => {
    const response = await crudService.create(ProductEntity, { name: "Desk" });
    expect(response.statusCode).toBe(201);
    expect(response.responseObject).toEqual({ id: "row-1" });
  });

  it("returns only the entity's own columns, whatever else is in the table", async () => {
    query.mockResolvedValue({ rows: [{ id: "row-1", name: "Lamp", password_hash: "x" }] });
    const row = { id: "row-1", name: "Lamp" };
    expect((await crudService.findAll(ProductEntity)).responseObject).toEqual([row]);
    expect((await crudService.findById(ProductEntity, "row-1")).responseObject).toEqual(row);
    expect((await crudService.create(ProductEntity, { name: "Lamp" })).responseObject).toEqual(row);
    expect((await crudService.update(ProductEntity, "row-1", { name: "Lamp" })).responseObject).toEqual(row);
  });

  it("returns 404 when no row matched", async () => {
    query.mockResolvedValue({ rows: [] });
    expect((await crudService.findById(ProductEntity, "abc")).statusCode).toBe(404);
    expect((await crudService.update(ProductEntity, "abc", { stock: 1 })).statusCode).toBe(404);
    expect((await crudService.delete(ProductEntity, "abc")).statusCode).toBe(404);
  });

  it("maps Postgres constraint errors to client errors", async () => {
    query.mockRejectedValueOnce(
      Object.assign(new Error("duplicate key value"), { code: "23505", detail: "Key (sku)=(D-1) already exists." }),
    );
    const conflict = await crudService.create(ProductEntity, { sku: "D-1" });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.message).toBe("Key (sku)=(D-1) already exists.");

    query.mockRejectedValueOnce(Object.assign(new Error('null value in column "name"'), { code: "23502" }));
    expect((await crudService.create(ProductEntity, {})).statusCode).toBe(400);

    // Postgres error codes for NUL bytes in UTF-8 text (22021) and \u0000 escapes in jsonb (22P05).
    query.mockRejectedValueOnce(
      Object.assign(new Error('invalid byte sequence for encoding "UTF8": 0x00'), { code: "22021" }),
    );
    expect((await crudService.create(ProductEntity, { name: "a\0b" })).statusCode).toBe(400);

    query.mockRejectedValueOnce(Object.assign(new Error("unsupported Unicode escape sequence"), { code: "22P05" }));
    expect((await crudService.create(ProductEntity, { metadata: '{"a":"\\u0000"}' })).statusCode).toBe(400);
  });

  it("names the columns a constraint error is about", async () => {
    const fail = (error: object) => {
      query.mockRejectedValueOnce(Object.assign(new Error("constraint"), error));
      return crudService.create(ProductEntity, { name: "Desk" });
    };
    const detail = "Key (sku, warehouse)=(D-1, A) already exists.";
    expect((await fail({ code: "23505", detail })).responseObject).toEqual({
      errors: [
        { in: "body", path: ["sku"], message: detail },
        { in: "body", path: ["warehouse"], message: detail },
      ],
    });
    expect((await fail({ code: "23502", column: "name" })).responseObject).toEqual({
      errors: [{ in: "body", path: ["name"], message: "constraint" }],
    });
    // An expression index names no column, and an error without a column names nothing.
    expect((await fail({ code: "23505", detail: "Key (lower(sku))=(d-1) already exists." })).responseObject).toBeNull();
    expect((await fail({ code: "22P02" })).responseObject).toBeNull();
  });

  it("returns 500 for unexpected errors", async () => {
    query.mockRejectedValueOnce(new Error("connection refused"));
    expect((await crudService.findAll(ProductEntity, {})).statusCode).toBe(500);
  });
});

describe("CrudService with records that refer to others", () => {
  const entity = (key: string, columns: Record<string, FieldDefinition["dbConfig"]>) =>
    defineEntity({ key, fields: Object.entries(columns).map(([name, dbConfig]) => ({ key: name, dbConfig })) });
  const to = (references: string, more: Partial<FieldDefinition["dbConfig"]> = {}): FieldDefinition["dbConfig"] => ({
    type: "uuid",
    references,
    nullable: true,
    ...more,
  });
  const Posts = entity("posts", {
    title: { type: "varchar" },
    authorId: to("people", { onDelete: "cascade" }),
    editorId: to("people"),
    parentId: to("posts"),
    counterId: { type: "integer", references: "counters", nullable: true },
  });
  const Comments = entity("comments", { body: { type: "text" }, postId: to("posts") });
  const Counters = entity("counters", { id: { type: "integer" }, hits: { type: "integer" } });
  const Orders = entity("orders", { personId: to("people"), total: { type: "float" } });
  const entities = [Posts, Comments, Counters, Orders, PersonEntity, CodeEntity];
  const service = new CrudService({ query: (text, values) => query(text, values) }, { entities });

  /** Answers each query with the rows that the first text it contains stands for. */
  const answer = (answers: Record<string, unknown[]>) =>
    query.mockImplementation(async (sql: string) => ({
      rows: Object.entries(answers).find(([text]) => sql.includes(text))?.[1] ?? [],
    }));
  const calls = () => query.mock.calls.map(([sql, values]) => [sql, values]);

  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [] });
  });

  it("reads the records that rows refer to with one query for each table, asking for each id once", async () => {
    const [ada, bo, first] = [{ id: "p1", first_name: "Ada" }, { id: "p2", first_name: "Bo" }, { id: "1" }];
    const rows = [
      { id: "2", author_id: "p1", editor_id: "p2", parent_id: "1", counter_id: 7 }, // No counter: nobody asked.
      { id: "3", author_id: "p1", editor_id: null, parent_id: "gone", counter_id: 7 },
    ];
    answer({ 'FROM "posts" ORDER BY': rows, 'FROM "people"': [bo, ada], 'FROM "posts" WHERE "id"': [first] });
    const response = await service.findAll(Posts, { include: ["parent", "author", "editor", "title"] });
    expect(calls()).toEqual([
      ['SELECT * FROM "posts" ORDER BY "id"', []],
      ['SELECT * FROM "people" WHERE "id" = ANY($1)', [["p1", "p2"]]],
      ['SELECT * FROM "posts" WHERE "id" = ANY($1)', [["1", "gone"]]],
    ]);
    expect(response.responseObject).toEqual([
      { ...rows[0], author: ada, editor: bo, parent: first },
      { ...rows[1], author: ada, editor: null, parent: null },
    ]);
  });

  it("asks for nothing when no row refers to a record", async () => {
    answer({ 'FROM "posts"': [{ id: "1", author_id: null }] });
    const response = await service.findById(Posts, "1", { include: ["author"] });
    expect(calls()).toEqual([['SELECT * FROM "posts" WHERE "id" = $1', ["1"]]]);
    expect(response.responseObject).toEqual({ id: "1", author_id: null, author: null });

    query.mockClear();
    answer({});
    expect((await service.findById(Posts, "2", { include: ["author"] })).statusCode).toBe(404);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("puts records into groups, by ids of any type", async () => {
    answer({
      "COUNT(*)": [
        { g0: 7, count: "2" },
        { g0: null, count: "1" },
      ],
      'FROM "counters"': [{ id: 7, hits: 3 }],
    });
    const response = await service.aggregate(Posts, {
      groupBy: [{ column: "counter_id" }],
      include: ["counter", "author"], // Without the author_id, there's no telling whose group it is.
      limit: 2,
    });
    expect(calls()[1]).toEqual(['SELECT * FROM "counters" WHERE "id" = ANY($1)', [[7]]]);
    expect(response.responseObject).toEqual({
      groups: [
        { group: { counter_id: 7, counter: { id: 7, hits: 3 } }, count: 2 },
        { group: { counter_id: null, counter: null }, count: 1 },
      ],
      hasMore: false,
    });
  });

  it("fails when the records can't be read", async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('"people"')) throw new Error("connection lost");
      return { rows: [{ id: "1", author_id: "p1" }] };
    });
    expect((await service.findAll(Posts, { include: ["author"] })).statusCode).toBe(500);
    expect((await service.findById(Posts, "1", { include: ["author"] })).statusCode).toBe(500);
  });

  it("sorts by the fields that name a record, joined under a name that no table can have", async () => {
    await service.findAll(Posts, {
      filters: { title: "a" },
      sort: [{ column: "author", descending: true }, { column: "title" }, { column: "parent" }, { column: "counter" }],
      limit: 5,
    });
    // Counters have no name to sort by, so that key is left out, as any other that isn't known.
    expect(calls()).toEqual([
      [
        `SELECT "row".* FROM (SELECT * FROM "posts" WHERE "title" = $1) AS "row" LEFT JOIN "people" AS "r0" ON "r0"."id" = "row"."author_id" LEFT JOIN "posts" AS "r1" ON "r1"."id" = "row"."parent_id" ORDER BY "r0"."first_name" DESC, "r0"."last_name" DESC, "row"."title", "r1"."title", "row"."id" LIMIT $2 OFFSET $3`,
        ["a", 5, 0],
      ],
    ]);
  });

  it("searches in the names of the records that a row refers to, and in its own when it takes several fields", async () => {
    await service.count(Comments, { search: "ada" });
    await service.count(PersonEntity, { search: "ada love" });
    expect(calls()).toEqual([
      [
        `SELECT COUNT(*) AS total FROM "comments" WHERE ("body" ILIKE $1 ESCAPE '\\' OR "post_id" IN (SELECT "r"."id" FROM "posts" AS "r" WHERE "r"."title" ILIKE $1 ESCAPE '\\'))`,
        ["%ada%"],
      ],
      [
        `SELECT COUNT(*) AS total FROM "people" WHERE ("first_name" ILIKE $1 ESCAPE '\\' OR "last_name" ILIKE $1 ESCAPE '\\' OR "badge"::TEXT ILIKE $1 ESCAPE '\\' OR concat_ws(' ', "first_name", "last_name") ILIKE $1 ESCAPE '\\' OR "manager_id" IN (SELECT "r"."id" FROM "people" AS "r" WHERE concat_ws(' ', "r"."first_name", "r"."last_name") ILIKE $1 ESCAPE '\\') OR "badge" IN (SELECT "r"."id" FROM "codes" AS "r" WHERE "r"."meaning" ILIKE $1 ESCAPE '\\'))`,
        ["%ada love%"],
      ],
    ]);
  });

  it("searches in a name that isn't text, and in names alone when the entity has no text", async () => {
    const Invoices = { ...Orders, display: { ...Orders.display, titleFields: ["total"] } };
    await service.count(Invoices, { search: "42" });
    await service.count(Orders, { search: "ada" });
    await service.count(Counters, { search: "7" });
    const people = `"person_id" IN (SELECT "r"."id" FROM "people" AS "r" WHERE concat_ws(' ', "r"."first_name", "r"."last_name") ILIKE $1 ESCAPE '\\')`;
    expect(calls()).toEqual([
      [
        `SELECT COUNT(*) AS total FROM "orders" WHERE (concat_ws(' ', "total") ILIKE $1 ESCAPE '\\' OR ${people})`,
        ["%42%"],
      ],
      [`SELECT COUNT(*) AS total FROM "orders" WHERE (${people})`, ["%ada%"]],
      ['SELECT COUNT(*) AS total FROM "counters" WHERE FALSE', []],
    ]);
  });

  describe("when Postgres refuses a reference", () => {
    const fail = (error: object) => query.mockRejectedValueOnce(Object.assign(new Error("violates"), error));
    const missing = {
      code: "23503",
      table: "posts",
      constraint: "posts_author_id_fkey",
      // In German, as a server can be set to answer.
      detail: "Schlüssel (author_id)=(p9) ist nicht in Tabelle „people“ vorhanden.",
    };

    it("says which record isn't there, next to the input that names it", async () => {
      const message = 'No person has the id "p9"';
      for (const write of [
        () => service.create(Posts, { title: "A", author_id: "p9" }),
        () => service.update(Posts, "1", { author_id: "p9" }),
      ]) {
        fail(missing);
        const response = await write();
        expect(response).toMatchObject({ statusCode: 409, message: `author_id: ${message}` });
        expect(response.responseObject).toEqual({ errors: [{ in: "body", path: ["author_id"], message }] });
      }
    });

    it("passes on what Postgres says about a foreign key that the definitions don't have", async () => {
      for (const detail of ['Key (title)=(A) is not present in table "titles".', "Key (author_id, a)=(1, 2) is not"]) {
        fail({ ...missing, detail });
        const response = await service.create(Posts, { title: "A", author_id: "p9" });
        expect(response).toMatchObject({ statusCode: 409, message: detail, responseObject: null });
      }
      fail({ ...missing, table: "audit", detail: "Key (author_id)=(p9) is not present" });
      expect((await service.update(Posts, "1", { author_id: "p9" })).message).toBe(
        "Key (author_id)=(p9) is not present",
      );
    });

    const refused = (entity: IEntity, error: object) => {
      fail({ code: "23503", ...error });
      return service.delete(entity, "1");
    };

    it("says what keeps a record from being deleted", async () => {
      const cases: Array<[IEntity, object, string]> = [
        [PersonEntity, { table: "orders", constraint: "orders_person_id_fkey" }, "person: orders still refer to it"],
        // Postgres 18 reports RESTRICT, which a person's own foreign key can have, with a code of its own.
        [PersonEntity, { code: "23001", table: "orders", constraint: "Our own" }, "person: orders still refer to it"],
        [Posts, { table: "posts", constraint: "posts_parent_id_fkey" }, "posts still refer to it"],
        [
          PersonEntity,
          { table: "comments", constraint: "comments_post_id_fkey" },
          "person: comments still refer to posts that would go with it",
        ],
        [PersonEntity, { table: "sessions", constraint: "s" }, "person: rows of the table sessions still refer to it"],
      ];
      for (const [entity, error, expected] of cases) {
        const response = await refused(entity, error);
        expect(response.statusCode).toBe(409);
        expect(response.responseObject).toBeNull();
        expect(response.message).toMatch(/^Can't delete this /);
        expect(response.message).toContain(`${expected}. Change or delete those first.`);
      }
      expect((await refused(Posts, { table: "posts", constraint: "posts_parent_id_fkey" })).message).toBe(
        "Can't delete this post: other posts still refer to it. Change or delete those first.",
      );
    });
  });
});
