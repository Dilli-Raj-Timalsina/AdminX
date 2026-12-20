import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { app } from "@/server";

const query = vi.fn();
vi.mock("@/common/utils/db", () => ({ pool: { query: (...args: unknown[]) => query(...args) } }));

const ada = { id: "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b", name: "Ada Lovelace", role: "admin" };

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (sql: string) =>
    sql.startsWith("SELECT COUNT") ? { rows: [{ total: "31" }] } : { rows: [ada] },
  );
});

const get = async (path: string) => {
  const response = await fetch(`${baseUrl}${path}`);
  return { status: response.status, body: await response.json() };
};

describe("GET /api/<table>", () => {
  it("returns the first page of 25 rows, by primary key, with the total", async () => {
    const { status, body } = await get("/api/users");
    expect(status).toBe(200);
    expect(body.responseObject).toEqual({ rows: [ada], total: 31, page: 1, pageSize: 25 });
    expect(query).toHaveBeenCalledWith('SELECT * FROM "users" ORDER BY "id" LIMIT $1 OFFSET $2', [25, 0]);
    expect(query).toHaveBeenCalledWith('SELECT COUNT(*) AS total FROM "users"', []);
  });

  it("filters, searches, sorts and pages through parameters", async () => {
    const { status, body } = await get("/api/users?is_active=true&search=ada&sort=-name,email&page=3&pageSize=10");
    expect(status).toBe(200);
    expect(body.responseObject).toMatchObject({ total: 31, page: 3, pageSize: 10 });
    const where = `WHERE "is_active" = $1 AND ("name" ILIKE $2 ESCAPE '\\' OR "role" ILIKE $2 ESCAPE '\\' OR "email" ILIKE $2 ESCAPE '\\')`;
    expect(query).toHaveBeenCalledWith(
      `SELECT * FROM "users" ${where} ORDER BY "name" DESC, "email", "id" LIMIT $3 OFFSET $4`,
      [true, "%ada%", 10, 20],
    );
    expect(query).toHaveBeenCalledWith(`SELECT COUNT(*) AS total FROM "users" ${where}`, [true, "%ada%"]);
  });

  it("reads filter operators in brackets", async () => {
    const { status } = await get("/api/users?role[in]=admin,user&name[contains]=ada&is_active[ne]=false");
    expect(status).toBe(200);
    expect(query).toHaveBeenCalledWith(
      `SELECT * FROM "users" WHERE "name" ILIKE $1 ESCAPE '\\' AND "role" = ANY($2) AND "is_active" IS DISTINCT FROM $3 ORDER BY "id" LIMIT $4 OFFSET $5`,
      ["%ada%", ["admin", "user"], false, 25, 0],
    );
  });

  it("aggregates at /aggregate, which doesn't reach the :id route", async () => {
    query.mockResolvedValue({ rows: [{ g0: "admin", count: "2" }] });
    const { status, body } = await get("/api/users/aggregate?groupBy=role&is_active=true&sort=-count");
    expect(status).toBe(200);
    expect(query).toHaveBeenCalledWith(
      'SELECT "role" AS "g0", COUNT(*) AS "count" FROM "users" WHERE "is_active" = $1 GROUP BY 1 ORDER BY "count" DESC, "g0" LIMIT $2',
      [true, 101],
    );
    expect(body.responseObject).toEqual({ groups: [{ group: { role: "admin" }, count: 2 }], hasMore: false });
  });

  it("refuses aggregate parameters the entity has no columns for", async () => {
    const { status, body } = await get("/api/users/aggregate?sum=name");
    expect(status).toBe(400);
    expect(body.message).toBe("Invalid input: Unrecognized key(s) in object: 'sum'");
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ["/api/users?is_active[gt]=true", `is_active: Can't filter with "gt" here. This column's operators: eq, ne`],
    ["/api/users?sort=password", 'sort: Can\'t sort by "password". Sortable columns: id, name, role, email, is_active'],
    ["/api/users?pageSize=500", "pageSize: Number must be less than or equal to 100"],
    ["/api/users?page=0", "page: Number must be greater than or equal to 1"],
    ["/api/users?limit=10", "Unrecognized key(s) in object: 'limit'"],
  ])("answers %s with 400 and the reason, without querying", async (path, reason) => {
    const { status, body } = await get(path);
    expect(status).toBe(400);
    expect(body.message).toBe(`Invalid input: ${reason}`);
    expect(query).not.toHaveBeenCalled();
  });

  it("lists each problem in responseObject.errors, with the request part and property it's about", async () => {
    const { body } = await get("/api/users?page=0&limit=10");
    expect(body.responseObject.errors).toEqual([
      { in: "query", path: ["page"], message: "Number must be greater than or equal to 1" },
      { in: "query", path: [], message: "Unrecognized key(s) in object: 'limit'" },
    ]);
  });
});

describe("POST /api/<table>", () => {
  const post = async (path: string, data: unknown) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    return { status: response.status, body: await response.json() };
  };
  const user = { name: "Ada Lovelace", role: "admin", email: "ada@example.com", is_active: true };

  it("names each invalid input, so a form can show the message next to it", async () => {
    const { status, body } = await post("/api/users", { ...user, name: "A", role: "owner" });
    expect(status).toBe(400);
    expect(body.message).toMatch(/^Invalid input: name: Name too short; role: Invalid enum value/);
    expect(body.responseObject.errors).toEqual([
      { in: "body", path: ["name"], message: "Name too short" },
      { in: "body", path: ["role"], message: expect.stringMatching(/^Invalid enum value/) },
    ]);
    expect(query).not.toHaveBeenCalled();
  });

  it("names the column of a duplicate value", async () => {
    const detail = "Key (email)=(ada@example.com) already exists.";
    query.mockRejectedValueOnce(Object.assign(new Error("duplicate key value"), { code: "23505", detail }));
    const { status, body } = await post("/api/users", user);
    expect(status).toBe(409);
    expect(body).toMatchObject({
      success: false,
      message: detail,
      responseObject: { errors: [{ in: "body", path: ["email"], message: detail }] },
    });
  });
});
