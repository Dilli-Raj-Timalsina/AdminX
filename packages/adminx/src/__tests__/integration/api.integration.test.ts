import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TicketEntity, WidgetEntity } from "./entities";
import { startIntegrationApp } from "./harness";

let app: Awaited<ReturnType<typeof startIntegrationApp>>;

beforeAll(async () => {
  app = await startIntegrationApp({ entities: [WidgetEntity, TicketEntity] });
});

afterAll(async () => {
  await app?.close();
});

const widget = (overrides: Record<string, unknown> = {}): Record<string, any> => ({
  name: "Desk",
  code: `c-${Math.random().toString(36).slice(2)}`,
  batch: 1,
  stock: 5,
  active: true,
  ...overrides,
});

const rowsOf = async (query: string) => (await app.get(`/api/widgets?${query}`)).body.responseObject.rows as any[];

describe("table sync", () => {
  const tables = async () =>
    (
      await app.pool.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY 1",
      )
    ).rows.map((row) => row.table_name);
  const indexes = async () =>
    (await app.pool.query("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() ORDER BY 1")).rows.map(
      (row) => row.indexname,
    );

  it("creates the tables and indexes", async () => {
    expect(await tables()).toEqual(["tickets", "widgets"]);
    expect(await indexes()).toContain("idx_widgets_name");
    expect(await indexes()).toContain("uq_widgets_code_batch");
  });

  it("changes nothing when it runs again", async () => {
    const before = { tables: await tables(), indexes: await indexes() };
    await app.post("/api/widgets", widget());
    await app.handler.ready();
    const again = await startIntegrationApp({ entities: [WidgetEntity, TicketEntity] });
    await again.close();
    expect({ tables: await tables(), indexes: await indexes() }).toEqual(before);
    expect((await rowsOf("")).length).toBeGreaterThan(0);
  });
});

describe("create, read, update and delete", () => {
  it("round-trips every column type", async () => {
    const input = widget({
      notes: "long text",
      tiny: 7,
      price: 12.5,
      made_on: "2024-03-09",
      starts_at: "2024-03-09T10:20:30",
      seen_at: "2024-03-09T10:20:30.000Z",
      extra: { a: [1, 2], b: null },
      kind: "a",
      ref: "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b",
    });
    const created = await app.post("/api/widgets", input);
    expect(created.status).toBe(201);
    const row = created.body.responseObject;
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row).toMatchObject({
      name: "Desk",
      code: input.code,
      batch: 1,
      notes: "long text",
      stock: 5,
      tiny: 7,
      price: 12.5,
      active: true,
      made_on: "2024-03-09",
      starts_at: "2024-03-09T10:20:30",
      extra: { a: [1, 2], b: null },
      kind: "a",
      ref: input.ref,
    });
    expect(new Date(row.seen_at).toISOString()).toBe("2024-03-09T10:20:30.000Z");
    expect(row.created_at).toBeTruthy();

    const fetched = await app.get(`/api/widgets/${row.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.responseObject).toEqual(row);

    const updated = await app.patch(`/api/widgets/${row.id}`, { stock: 9, active: false, notes: null, extra: [1] });
    expect(updated.status).toBe(200);
    expect(updated.body.responseObject).toMatchObject({ id: row.id, stock: 9, active: false, notes: null, extra: [1] });
    expect(updated.body.responseObject.name).toBe("Desk");
    expect(new Date(updated.body.responseObject.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(row.updated_at).getTime(),
    );

    expect((await app.delete(`/api/widgets/${row.id}`)).status).toBe(200);
    expect((await app.get(`/api/widgets/${row.id}`)).status).toBe(404);
  });

  it("generates identity ids for integer keys", async () => {
    const first = await app.post("/api/tickets", { title: "one" });
    const second = await app.post("/api/tickets", { title: "two" });
    expect(first.status).toBe(201);
    expect(second.body.responseObject.id).toBe(first.body.responseObject.id + 1);
    expect((await app.get(`/api/tickets/${first.body.responseObject.id}`)).body.responseObject.title).toBe("one");
    expect((await app.delete(`/api/tickets/${first.body.responseObject.id}`)).status).toBe(200);
  });

  it("trims saved text", async () => {
    const { body } = await app.post("/api/widgets", widget({ name: "  Chair  " }));
    expect(body.responseObject.name).toBe("Chair");
  });
});

// New York was four hours behind UTC on these days, and skipped 02:30 on March 10.
describe("timestamp columns, on a server that isn't in UTC", () => {
  beforeEach(() => {
    vi.stubEnv("TZ", "America/New_York");
    expect(new Date("2024-06-01T00:00:00Z").getHours()).toBe(20); // The time zone really changed.
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const create = async (starts_at: string) => {
    const created = await app.post("/api/widgets", widget({ starts_at }));
    expect(created.status).toBe(201);
    return created.body.responseObject;
  };

  it.each([
    ["2024-06-01T09:30:00", "2024-06-01T09:30:00"],
    ["2024-06-01T09:30", "2024-06-01T09:30:00"],
    ["2024-06-01T09:30:00.123456", "2024-06-01T09:30:00.123456"],
    ["2024-06-01", "2024-06-01T00:00:00"],
    ["2024-03-10T02:30:00", "2024-03-10T02:30:00"],
    ["2024-06-01T09:30:00+05:45", "2024-06-01T09:30:00"],
  ])("stores %s and returns %s", async (sent, returned) => {
    const row = await create(sent);
    expect(row.starts_at).toBe(returned);
    expect((await app.get(`/api/widgets/${row.id}`)).body.responseObject.starts_at).toBe(returned);
  });

  it("finds a row by the time it returned", async () => {
    const { code, starts_at } = await create("2024-06-02T09:30:00.123456");
    const found = async (filter: string) => (await rowsOf(`code=${code}&${filter}`)).length;
    expect(await found(`starts_at=${starts_at}`)).toBe(1);
    expect(await found(`starts_at[in]=${starts_at}`)).toBe(1);
    expect(await found(`starts_at[gte]=${starts_at}&starts_at[lte]=${starts_at}`)).toBe(1);
    expect(await found(`starts_at[gt]=${starts_at}`)).toBe(0);
  });

  it("groups by it, and finds the first and the last, as they're stored", async () => {
    const code = (await create("2024-06-03T23:30:00")).code;
    const aggregate = async (query: string) =>
      (await app.get(`/api/widgets/aggregate?code=${code}&${query}`)).body.responseObject.groups[0];
    expect(await aggregate("groupBy=starts_at&min=starts_at&max=starts_at")).toEqual({
      group: { starts_at: "2024-06-03T23:30:00" },
      count: 1,
      min: { starts_at: "2024-06-03T23:30:00" },
      max: { starts_at: "2024-06-03T23:30:00" },
    });
    expect((await aggregate("groupBy=starts_at:day")).group).toEqual({ starts_at: "2024-06-03" });
  });

  it("still returns a timestamptz as the same instant, in UTC", async () => {
    const created = await app.post("/api/widgets", widget({ seen_at: "2024-06-01T09:30:00+05:45" }));
    expect(created.body.responseObject.seen_at).toBe("2024-06-01T03:45:00.000Z");
  });
});

// Postgres's now() has microseconds, which a JavaScript Date doesn't.
describe("a returned created_at", () => {
  const create = async () => (await app.post("/api/widgets", widget())).body.responseObject;

  it("finds its row, and what comes after it leaves the row out", async () => {
    // A time that ends in three zeros is one in a thousand, so one of a few rows has microseconds.
    const rows = [await create(), await create(), await create()];
    expect(rows.map(({ created_at }) => created_at)).toContainEqual(expect.stringMatching(/\.\d{6}Z$/));

    for (const { id, code, created_at } of rows) {
      const found = async (filter: string) => (await rowsOf(`code=${code}&${filter}`)).map((row) => row.id);
      expect(await found(`created_at=${created_at}`)).toEqual([id]);
      expect(await found(`created_at[in]=${created_at}`)).toEqual([id]);
      expect(await found(`created_at[gte]=${created_at}&created_at[lte]=${created_at}`)).toEqual([id]);
      expect(await found(`created_at[gt]=${created_at}`)).toEqual([]);
      expect(await found(`created_at[lt]=${created_at}`)).toEqual([]);
    }
  });

  it("does the same over MCP", async () => {
    const client = new Client({ name: "timestamps-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${app.baseUrl}/mcp`)));
    const call = async (name: string, args: Record<string, unknown>) => {
      const { content } = await client.callTool({ name, arguments: args });
      return JSON.parse((content as Array<{ text: string }>)[0].text);
    };
    const { id, code } = await create();
    const { created_at } = await call("widgets_get", { id });
    const found = async (condition: unknown) =>
      (await call("widgets_list", { where: { code, created_at: condition } })).rows.map((row: any) => row.id);
    expect(await found(created_at)).toEqual([id]);
    expect(await found({ gte: created_at })).toEqual([id]);
    expect(await found({ gt: created_at })).toEqual([]);
    await client.close();
  });
});

describe("errors", () => {
  it("returns 400 for invalid input, naming each bad field", async () => {
    const response = await app.post("/api/widgets", { name: "", batch: "x", active: "yes" });
    expect(response.status).toBe(400);
    const message = JSON.stringify(response.body);
    for (const field of ["name", "code", "batch", "stock", "active"]) expect(message).toContain(field);
  });

  it("refuses dates that aren't ISO 8601 before they reach Postgres, and stores ISO ones as sent", async () => {
    for (const made_on of ["01/02/2024", "2024-02-30", "2024 (junk)"]) {
      const response = await app.post("/api/widgets", widget({ made_on }));
      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Invalid input: made_on: Invalid date. Use YYYY-MM-DD, such as 2025-01-31");
    }

    const created = await app.post(
      "/api/widgets",
      widget({ made_on: "2024-01-02", seen_at: "2024-01-02T09:30+05:45" }),
    );
    expect(created.status).toBe(201);
    const row = created.body.responseObject;
    expect(row.made_on).toBe("2024-01-02");
    expect(new Date(row.seen_at).toISOString()).toBe("2024-01-02T03:45:00.000Z");
    expect((await rowsOf(`made_on=2024-01-02&code=${row.code}`)).map((found) => found.id)).toEqual([row.id]);
  });

  it("returns 400 for a malformed id, an empty update and an unknown select value", async () => {
    expect((await app.get("/api/widgets/not-a-uuid")).status).toBe(400);
    const created = (await app.post("/api/widgets", widget())).body.responseObject;
    expect((await app.patch(`/api/widgets/${created.id}`, {})).status).toBe(400);
    expect((await app.post("/api/widgets", widget({ kind: "z" }))).status).toBe(400);
  });

  it("returns 400 for NUL characters in text, jsonb, search and text filters", async () => {
    const NUL_ERROR = "Can't contain a NUL character (U+0000)";

    const inText = await app.post("/api/widgets", widget({ name: "a\0b" }));
    expect(inText.status).toBe(400);
    expect(inText.body.responseObject.errors).toEqual([{ in: "body", path: ["name"], message: NUL_ERROR }]);

    const inJsonValue = await app.post("/api/widgets", widget({ extra: { a: "\0" } }));
    expect(inJsonValue.status).toBe(400);
    expect(inJsonValue.body.responseObject.errors).toEqual([{ in: "body", path: ["extra"], message: NUL_ERROR }]);

    const inJsonKey = await app.post("/api/widgets", widget({ extra: { "\0": "x" } }));
    expect(inJsonKey.status).toBe(400);
    expect(inJsonKey.body.responseObject.errors).toEqual([{ in: "body", path: ["extra"], message: NUL_ERROR }]);

    const inSearch = await app.get("/api/widgets?search=a%00b");
    expect(inSearch.status).toBe(400);
    expect(inSearch.body.responseObject.errors).toEqual([{ in: "query", path: ["search"], message: NUL_ERROR }]);

    const inFilter = await app.get("/api/widgets?name[contains]=a%00b");
    expect(inFilter.status).toBe(400);
    expect(inFilter.body.responseObject.errors).toEqual([
      { in: "query", path: ["name", "contains"], message: NUL_ERROR },
    ]);
  });

  it("returns 404 for rows that don't exist", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    expect((await app.get(`/api/widgets/${missing}`)).status).toBe(404);
    expect((await app.patch(`/api/widgets/${missing}`, { stock: 1 })).status).toBe(404);
    expect((await app.delete(`/api/widgets/${missing}`)).status).toBe(404);
    expect((await app.get("/api/tickets/999999")).status).toBe(404);
  });

  it("returns 409 for unique violations, on a column and on a composite index", async () => {
    const first = widget({ code: "dup-1", batch: 1 });
    expect((await app.post("/api/widgets", first)).status).toBe(201);
    const sameCode = await app.post("/api/widgets", { ...first, batch: 2 });
    expect(sameCode.status).toBe(409);
    expect(JSON.stringify(sameCode.body)).toContain("code");

    const other = (await app.post("/api/widgets", widget({ code: "dup-2", batch: 3 }))).body.responseObject;
    expect((await app.patch(`/api/widgets/${other.id}`, { code: "dup-1" })).status).toBe(409);
  });
});

describe("filters", () => {
  beforeAll(async () => {
    const rows = [
      { name: "filter-alpha", code: "f1", batch: 10, stock: 1, price: 5, active: true },
      { name: "filter-beta", code: "f2", batch: 10, stock: 20, price: 15.5, active: false },
      { name: "filter-gamma", code: "f3", batch: 10, stock: 30, price: null, active: true },
    ];
    for (const row of rows) expect((await app.post("/api/widgets", widget(row))).status).toBe(201);
  });

  const names = async (query: string) => (await rowsOf(`batch=10&sort=name&${query}`)).map((row) => row.name);

  it("filters booleans", async () => {
    expect(await names("active=true")).toEqual(["filter-alpha", "filter-gamma"]);
    expect(await names("active=false")).toEqual(["filter-beta"]);
  });

  it("filters numbers", async () => {
    expect(await names("stock[gte]=20")).toEqual(["filter-beta", "filter-gamma"]);
    expect(await names("stock[gt]=1&stock[lt]=30")).toEqual(["filter-beta"]);
    expect(await names("price[lte]=10")).toEqual(["filter-alpha"]);
    expect(await names("stock[in]=1,30")).toEqual(["filter-alpha", "filter-gamma"]);
    expect(await names("price[null]=true")).toEqual(["filter-gamma"]);
  });

  it("filters and searches text", async () => {
    expect(await names("name=filter-beta")).toEqual(["filter-beta"]);
    expect(await names("name[contains]=GAM")).toEqual(["filter-gamma"]);
    expect(await names("search=alpha")).toEqual(["filter-alpha"]);
  });

  it("pages and counts", async () => {
    const { body } = await app.get("/api/widgets?batch=10&sort=name&pageSize=2&page=2");
    expect(body.responseObject).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(body.responseObject.rows.map((row: any) => row.name)).toEqual(["filter-gamma"]);
  });

  it("aggregates", async () => {
    const { status, body } = await app.get("/api/widgets/aggregate?batch=10&groupBy=active&sum=stock");
    expect(status).toBe(200);
    expect(body.responseObject.groups).toEqual([
      { group: { active: false }, count: 1, sum: { stock: 20 } },
      { group: { active: true }, count: 2, sum: { stock: 31 } },
    ]);
  });
});

describe("unknown keys", () => {
  it("ignores unknown keys in create and update bodies, so they never reach SQL", async () => {
    const created = await app.post("/api/widgets", { ...widget(), evil: 1, 'x"; DROP TABLE widgets; --': 1 });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body.responseObject)).not.toContain("evil");
    const row = created.body.responseObject;

    // Only unknown keys leaves nothing to update. With a known key beside them, the update applies and the rest is dropped.
    expect((await app.patch(`/api/widgets/${row.id}`, { 'stock"; DROP TABLE widgets; --': 1 })).status).toBe(400);
    const updated = await app.patch(`/api/widgets/${row.id}`, { stock: 42, evil: 1 });
    expect(updated.status).toBe(200);
    expect(updated.body.responseObject.stock).toBe(42);
    expect((await app.get(`/api/widgets/${row.id}`)).status).toBe(200);
  });

  it("never changes the primary key", async () => {
    const row = (await app.post("/api/widgets", widget())).body.responseObject;
    const other = "00000000-0000-4000-8000-000000000000";
    const response = await app.patch(`/api/widgets/${row.id}`, { id: other, stock: 3 });
    expect([200, 400]).toContain(response.status);
    expect((await app.get(`/api/widgets/${row.id}`)).status).toBe(200);
    expect((await app.get(`/api/widgets/${other}`)).status).toBe(404);
  });

  it("rejects unknown keys and operators in query strings", async () => {
    for (const query of ["nope=1", "stock[evil]=1", "limit=10", '"name"=1', "sort=nope", "sort=name;drop"]) {
      expect((await app.get(`/api/widgets?${query}`)).status, query).toBe(400);
    }
  });

  it("keeps the data when injection is attempted in values", async () => {
    const before = (await app.get("/api/widgets?pageSize=1")).body.responseObject.total;
    const { status } = await app.get(`/api/widgets?name=${encodeURIComponent("x'; DROP TABLE widgets; --")}`);
    expect(status).toBe(200);
    expect((await app.get("/api/widgets?pageSize=1")).body.responseObject.total).toBe(before);
  });
});
