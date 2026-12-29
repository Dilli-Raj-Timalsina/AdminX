import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestApp, listen } from "./helpers";

const query = vi.fn();
const { app } = createTestApp((text, values) => query(text, values));

const ada = { id: "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b", name: "Ada Lovelace", role: "admin" };

let baseUrl: string;
let close: () => Promise<unknown>;

beforeAll(async () => {
  ({ baseUrl, close } = await listen(app));
});

afterAll(async () => {
  await close();
});

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (sql: string) =>
    sql.startsWith("SELECT COUNT") ? { rows: [{ total: "31" }] } : { rows: [ada] },
  );
});

const get = async (path: string) => {
  const response = await fetch(`${baseUrl}${path}`);
  return { status: response.status, body: (await response.json()) as any };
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
    const where = `WHERE "is_active" = $1 AND ("name" ILIKE $2 ESCAPE '\\' OR "role"::TEXT ILIKE $2 ESCAPE '\\' OR "email" ILIKE $2 ESCAPE '\\')`;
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

  it("answers an unknown time zone with 400, without querying", async () => {
    const { status, body } = await get("/api/books/aggregate?groupBy=created_at:day&timeZone=Mars/Olympus_Mons");
    expect(status).toBe(400);
    expect(body.message).toContain('Unknown time zone "Mars/Olympus_Mons"');
    expect(query).not.toHaveBeenCalled();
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
    ["/api/users?pageSize=500", "pageSize: Too big: expected number to be <=100"],
    ["/api/users?page=0", "page: Too small: expected number to be >=1"],
    ["/api/users?limit=10", "Unrecognized key(s) in object: 'limit'"],
  ])("answers %s with 400 and the reason, without querying", async (path, reason) => {
    const { status, body } = await get(path);
    expect(status).toBe(400);
    expect(body.message).toBe(`Invalid input: ${reason}`);
    expect(query).not.toHaveBeenCalled();
  });

  it("reads records with the rows, the groups or the single record that refer to them", async () => {
    const post = { id: "9b2f7a3e-1c4d-4e5f-8a6b-000000000001", title: "Notes", author_id: ada.id };
    query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT * FROM "users"')) return { rows: [ada] };
      return { rows: sql.startsWith("SELECT COUNT") ? [{ total: "1" }] : [{ ...post, g0: ada.id, count: "1" }] };
    });
    const list = await get("/api/posts?include=author&sort=author&search=ada");
    expect(list.status).toBe(200);
    expect(list.body.responseObject.rows[0]).toMatchObject({ ...post, author: ada });
    expect(query.mock.calls.map(([sql]) => sql)).toContain('SELECT * FROM "users" WHERE "id" = ANY($1)');
    const single = await get(`/api/posts/${post.id}?include=author&unknown=1`);
    expect(single.body.responseObject).toMatchObject({ ...post, author: ada });
    const groups = await get("/api/posts/aggregate?groupBy=author_id&include=author");
    expect(groups.body.responseObject.groups).toEqual([{ group: { author_id: ada.id, author: ada }, count: 1 }]);

    query.mockClear();
    for (const path of ["/api/posts?include=editor", `/api/posts/${post.id}?include=editor`]) {
      const { status, body } = await get(path);
      expect(status).toBe(400);
      expect(body.message).toContain("Expected 'author', received 'editor'");
    }
    expect(query).not.toHaveBeenCalled();
  });

  it("lists each problem in responseObject.errors, with the request part and property it's about", async () => {
    const { body } = await get("/api/users?page=0&limit=10");
    expect(body.responseObject.errors).toEqual([
      { in: "query", path: ["page"], message: "Too small: expected number to be >=1" },
      { in: "query", path: [], message: "Unrecognized key(s) in object: 'limit'" },
    ]);
  });
});

describe("DELETE /api/<table>/:id", () => {
  it("says which records keep it from being deleted", async () => {
    const error = { code: "23503", table: "insights", constraint: "insights_created_by_fkey" };
    query.mockRejectedValueOnce(Object.assign(new Error("violates foreign key"), error));
    const response = await fetch(`${baseUrl}/api/users/${ada.id}`, { method: "DELETE" });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      message: "Can't delete this user: insights still refer to it. Change or delete those first.",
      responseObject: null,
    });
  });
});

describe("POST /api/<table>", () => {
  const post = async (path: string, data: unknown) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    return { status: response.status, body: (await response.json()) as any };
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

  it("names the input that refers to a record that isn't there", async () => {
    const error = {
      code: "23503",
      table: "posts",
      detail: `Key (author_id)=(${ada.id}) is not present in table "users".`,
    };
    query.mockRejectedValueOnce(Object.assign(new Error("violates foreign key"), error));
    const { status, body } = await post("/api/posts", {
      title: "Notes",
      content: "On the engine",
      author_id: ada.id,
      is_published: true,
    });
    expect(status).toBe(409);
    expect(body.responseObject.errors).toEqual([
      { in: "body", path: ["author_id"], message: `No user has the id "${ada.id}"` },
    ]);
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

describe("date columns", () => {
  const BOOK_ID = "4c1b2a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";
  const patch = async (data: unknown) => {
    const response = await fetch(`${baseUrl}/api/books/${BOOK_ID}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    return { status: response.status, body: (await response.json()) as any };
  };

  it.each(["01/02/2024", "2024-02-30", "2024 (junk)"])(
    "answers %s with 400 naming the field and the format, before any query",
    async (value) => {
      const { status, body } = await patch({ published_on: value });
      expect(status).toBe(400);
      expect(body.message).toBe("Invalid input: published_on: Invalid date. Use YYYY-MM-DD, such as 2025-01-31");
      expect(query).not.toHaveBeenCalled();

      const filtered = await get(`/api/books?published_on[gte]=${encodeURIComponent(value)}`);
      expect(filtered.status).toBe(400);
      expect(filtered.body.message).toContain("published_on.gte: Invalid date. Use YYYY-MM-DD");
      expect(query).not.toHaveBeenCalled();
    },
  );

  it("stores and filters by an ISO date as it's sent", async () => {
    expect((await patch({ published_on: "2024-01-02" })).status).toBe(200);
    expect(query.mock.calls[0][1]).toContain("2024-01-02");
    expect((await get("/api/books?published_on[gte]=2024-01-02&created_at[lt]=2026-12-24T09:30:00Z")).status).toBe(200);
  });
});

describe("NUL characters", () => {
  const BOOK_ID = "4c1b2a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";
  const NUL_ERROR = "Can't contain a NUL character (U+0000)";
  const book = { title: "SICP", genre: "technology", formats: ["paperback"], price: 45, in_print: true };

  const send = async (method: string, path: string, data?: unknown) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      ...(data !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(data) }),
    });
    return { status: response.status, body: (await response.json()) as any };
  };

  it("answers 400 naming the field when text or jsonb contains a NUL character", async () => {
    const inText = await send("POST", "/api/books", { ...book, title: "a\0b" });
    expect(inText.status).toBe(400);
    expect(inText.body.responseObject.errors).toEqual([{ in: "body", path: ["title"], message: NUL_ERROR }]);

    const inJsonValue = await send("POST", "/api/books", { ...book, details: { a: "\0" } });
    expect(inJsonValue.status).toBe(400);
    expect(inJsonValue.body.responseObject.errors).toEqual([{ in: "body", path: ["details"], message: NUL_ERROR }]);

    const inJsonKey = await send("PATCH", `/api/books/${BOOK_ID}`, { details: { "\0": "x" } });
    expect(inJsonKey.status).toBe(400);
    expect(inJsonKey.body.responseObject.errors).toEqual([{ in: "body", path: ["details"], message: NUL_ERROR }]);

    expect(query).not.toHaveBeenCalled();
  });

  it("answers 400 when search or a text filter contains a NUL character", async () => {
    for (const [path, errorPath] of [
      ["/api/books?search=a%00b", ["search"]],
      ["/api/books?title=a%00b", ["title", "eq"]],
      ["/api/books?title[contains]=a%00b", ["title", "contains"]],
    ] as const) {
      const { status, body } = await get(path);
      expect(status).toBe(400);
      expect(body.responseObject.errors).toEqual([{ in: "query", path: errorPath, message: NUL_ERROR }]);
    }
    expect(query).not.toHaveBeenCalled();
  });
});
