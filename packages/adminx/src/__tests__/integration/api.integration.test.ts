import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
