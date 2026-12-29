import { request } from "node:http";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { adminx } from "@/adminx";
import type { AdminxConfig } from "@/config";
import { exampleEntities } from "../../__tests__/example-entities";
import { SignupEntity } from "../../__tests__/fixtures";
import { createTestApp, fakeDatabase, listen } from "../../__tests__/helpers";

const query = vi.fn();
const { app, handler } = createTestApp((text, values) => query(text, values));

const USER_ID = "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";
const ada = { id: USER_ID, name: "Ada Lovelace", role: "admin", email: "ada@example.com", is_active: true };

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;
const text = (result: ToolResult) => (result.content as Array<{ type: string; text: string }>)[0].text;

type ResourceResult = Awaited<ReturnType<Client["readResource"]>>;
/** The JSON a resource holds, and its single content entry. */
const resourceJson = ({ contents }: ResourceResult) => {
  expect(contents).toHaveLength(1);
  return JSON.parse((contents[0] as { text: string }).text);
};

const TABLES = ["users", "posts", "insights", "books"];

let url: URL;
let close: () => Promise<unknown>;

beforeAll(async () => {
  const listening = await listen(app);
  url = new URL(`${listening.baseUrl}/mcp`);
  close = listening.close;
});

afterAll(async () => {
  await close();
});

beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [ada] });
});

// The default client speaks the 2025 protocol, which today's MCP clients use; the pinned one speaks 2026-07-28.
describe.each(["2025", "2026-07-28"] as const)("MCP over HTTP, %s protocol", (protocol) => {
  let client: Client;

  beforeAll(async () => {
    client = new Client(
      { name: "adminx-test", version: "1.0.0" },
      protocol === "2025" ? {} : { versionNegotiation: { mode: { pin: protocol } } },
    );
    await client.connect(new StreamableHTTPClientTransport(url));
  });

  afterAll(async () => {
    await client.close();
  });

  it("negotiates the protocol and introduces the server", () => {
    if (protocol === "2025") expect(client.getNegotiatedProtocolVersion()).toMatch(/^2025-/);
    else expect(client.getNegotiatedProtocolVersion()).toBe(protocol);
    expect(client.getServerVersion()).toMatchObject({ name: "adminx", title: "AdminX" });
    expect(client.getInstructions()).toContain("describe_entities");
  });

  it("offers describe_entities and six tools per entity", async () => {
    const { tools } = await client.listTools();
    const expected = TABLES.flatMap((table) =>
      ["list", "aggregate", "get", "create", "update", "delete"].map((action) => `${table}_${action}`),
    );
    expect(tools.map((tool) => tool.name).sort()).toEqual(["describe_entities", ...expected].sort());
  });

  it("advertises the entity's validation rules as JSON Schema", async () => {
    const { tools } = await client.listTools();
    const create = tools.find((tool) => tool.name === "users_create");
    expect(create?.inputSchema).toMatchObject({
      type: "object",
      required: ["name", "role", "email", "is_active"],
      additionalProperties: false,
      properties: {
        name: { type: "string", minLength: 1, maxLength: 255, description: "Name" },
        role: { type: "string", enum: ["admin", "user", "guest"] },
        is_active: { type: "boolean", description: "Active Status" },
      },
    });
    expect(create?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(tools.find((tool) => tool.name === "users_list")?.annotations).toMatchObject({ readOnlyHint: true });
    expect(tools.find((tool) => tool.name === "users_delete")?.annotations).toMatchObject({ destructiveHint: true });
  });

  it("creates a record through the entity's rules and parameterized SQL", async () => {
    const result = await client.callTool({
      name: "users_create",
      arguments: { name: "  Ada Lovelace ", role: "admin", email: "ada@example.com", is_active: true },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual(ada);
    expect(JSON.parse(text(result))).toEqual(ada);
    expect(query).toHaveBeenCalledWith(
      'INSERT INTO "users" ("name", "role", "email", "is_active") VALUES ($1, $2, $3, $4) RETURNING *',
      ["Ada Lovelace", "admin", "ada@example.com", true],
    );
  });

  it("returns invalid input as a tool error the model can correct", async () => {
    const result = await client.callTool({
      name: "users_create",
      arguments: { name: "Ada", role: "owner", is_active: true },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("role: Invalid enum value. Expected 'admin' | 'user' | 'guest', received 'owner'");
    expect(text(result)).toContain("email: Required");
    expect(query).not.toHaveBeenCalled();
  });

  it("refuses a date that isn't ISO 8601, in changes and in where, saying which format to use", async () => {
    const changed = await client.callTool({
      name: "books_update",
      arguments: { id: USER_ID, changes: { published_on: "01/02/2024" } },
    });
    expect(changed.isError).toBe(true);
    expect(text(changed)).toContain("published_on: Invalid date. Use YYYY-MM-DD, such as 2025-01-31");

    const listed = await client.callTool({ name: "books_list", arguments: { where: { published_on: "2024-02-30" } } });
    expect(listed.isError).toBe(true);
    expect(text(listed)).toContain("Invalid date. Use YYYY-MM-DD");
    expect(query).not.toHaveBeenCalled();
  });

  it("refuses a NUL character in text, JSON, search and text filters", async () => {
    const NUL_ERROR = "Can't contain a NUL character (U+0000)";
    const createdText = await client.callTool({
      name: "books_create",
      arguments: { title: "a\0b", genre: "technology", formats: ["paperback"], price: 45, in_print: true },
    });
    expect(createdText.isError).toBe(true);
    expect(text(createdText)).toContain(`title: ${NUL_ERROR}`);

    const createdJson = await client.callTool({
      name: "books_create",
      arguments: {
        title: "SICP",
        genre: "technology",
        formats: ["paperback"],
        price: 45,
        in_print: true,
        details: { a: "\0" },
      },
    });
    expect(createdJson.isError).toBe(true);
    expect(text(createdJson)).toContain(`details: ${NUL_ERROR}`);

    const updated = await client.callTool({
      name: "books_update",
      arguments: { id: USER_ID, changes: { details: { "\0": "x" } } },
    });
    expect(updated.isError).toBe(true);
    expect(text(updated)).toContain(`details: ${NUL_ERROR}`);

    const searched = await client.callTool({ name: "books_list", arguments: { search: "a\0b" } });
    expect(searched.isError).toBe(true);
    expect(text(searched)).toContain(`search: ${NUL_ERROR}`);

    const filtered = await client.callTool({
      name: "books_list",
      arguments: { where: { title: { contains: "a\0b" } } },
    });
    expect(filtered.isError).toBe(true);
    expect(text(filtered)).toContain(NUL_ERROR);

    expect(query).not.toHaveBeenCalled();
  });

  it("rejects unknown fields instead of dropping them", async () => {
    const result = await client.callTool({
      name: "users_create",
      arguments: { name: "Ada", role: "admin", email: "ada@example.com", is_active: true, isActive: false },
    });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("Unrecognized key(s) in object: 'isActive'");
  });

  it("lists one page of rows with typed filters", async () => {
    query.mockResolvedValue({ rows: [ada, { ...ada, id: "b" }, { ...ada, id: "c" }] });
    const result = await client.callTool({ name: "users_list", arguments: { where: { is_active: true }, limit: 2 } });
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "users" WHERE "is_active" = $1 ORDER BY "id" LIMIT $2 OFFSET $3',
      [true, 3, 0],
    );
    expect(result.structuredContent).toEqual({ rows: [ada, { ...ada, id: "b" }], hasMore: true, nextOffset: 2 });
  });

  it("filters with operators, and says which ones a column takes when one doesn't apply", async () => {
    const result = await client.callTool({
      name: "users_list",
      arguments: { where: { name: { contains: "ada" }, role: { in: ["admin", "user"] }, is_active: { ne: false } } },
    });
    expect(result.isError).toBeFalsy();
    expect(query).toHaveBeenCalledWith(
      `SELECT * FROM "users" WHERE "name" ILIKE $1 ESCAPE '\\' AND "role" = ANY($2) AND "is_active" IS DISTINCT FROM $3 ORDER BY "id" LIMIT $4 OFFSET $5`,
      ["%ada%", ["admin", "user"], false, 51, 0],
    );

    const { tools } = await client.listTools();
    const where = tools.find((tool) => tool.name === "users_list")?.inputSchema.properties?.where as {
      properties: Record<string, unknown>;
    };
    expect(where.properties.is_active).toMatchObject({
      type: "object",
      properties: { eq: { type: "boolean" }, ne: { type: "boolean" } },
      additionalProperties: false,
    });

    query.mockClear();
    const refused = await client.callTool({ name: "users_list", arguments: { where: { is_active: { gt: true } } } });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain(`Can't filter with "gt" here. This column's operators: eq, ne`);
    expect(query).not.toHaveBeenCalled();
  });

  it("matches NULL with a bare null, in jsonb columns too", async () => {
    query.mockResolvedValue({ rows: [] });
    const result = await client.callTool({ name: "books_list", arguments: { where: { details: null } } });
    expect(result.isError).toBeFalsy();
    expect(query).toHaveBeenCalledWith(
      'SELECT * FROM "books" WHERE "details" IS NULL ORDER BY "id" LIMIT $1 OFFSET $2',
      [51, 0],
    );
  });

  it("answers an unknown time zone with an error, without querying", async () => {
    const result = await client.callTool({
      name: "books_aggregate",
      arguments: { groupBy: [{ column: "published_on", interval: "day" }], timeZone: "Mars/Olympus_Mons" },
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("Give an IANA name, such as Asia/Kathmandu");
    expect(query).not.toHaveBeenCalled();
  });

  it("aggregates with groups, date periods and functions, read-only", async () => {
    query.mockResolvedValue({ rows: [{ g0: "2024-01-01", count: "2", a0: 27.25 }] });
    const result = await client.callTool({
      name: "books_aggregate",
      arguments: {
        where: { in_print: true },
        groupBy: [{ column: "published_on", interval: "year" }],
        avg: ["price"],
        sort: [{ by: "avg.price", descending: true }],
      },
    });
    expect(result.isError).toBeFalsy();
    expect(query).toHaveBeenCalledWith(
      `SELECT to_char(date_trunc('year', "published_on"), 'YYYY-MM-DD') AS "g0", COUNT(*) AS "count", AVG("price") AS "a0" FROM "books" WHERE "in_print" = $1 GROUP BY 1 ORDER BY "a0" DESC, "g0" LIMIT $2`,
      [true, 101],
    );
    expect(result.structuredContent).toEqual({
      groups: [{ group: { published_on: "2024-01-01" }, count: 2, avg: { price: 27.25 } }],
      hasMore: false,
    });

    const { tools } = await client.listTools();
    expect(tools.find((tool) => tool.name === "books_aggregate")?.annotations).toMatchObject({ readOnlyHint: true });

    query.mockClear();
    const refused = await client.callTool({
      name: "books_aggregate",
      arguments: { groupBy: [{ column: "genre", interval: "month" }] },
    });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain(
      "Only date columns can be grouped by month. Date columns: published_on, created_at, updated_at",
    );
    expect(query).not.toHaveBeenCalled();
  });

  it("searches the text columns and sorts by typed sort keys", async () => {
    const result = await client.callTool({
      name: "users_list",
      arguments: { search: " ada ", sort: [{ column: "name", descending: true }, { column: "email" }], limit: 10 },
    });
    expect(result.isError).toBeFalsy();
    expect(query).toHaveBeenCalledWith(
      `SELECT * FROM "users" WHERE ("name" ILIKE $1 ESCAPE '\\' OR "role"::TEXT ILIKE $1 ESCAPE '\\' OR "email" ILIKE $1 ESCAPE '\\') ORDER BY "name" DESC, "email", "id" LIMIT $2 OFFSET $3`,
      ["%ada%", 11, 0],
    );
    expect(result.structuredContent).toEqual({ rows: [ada], hasMore: false });
  });

  it("advertises the sortable columns and rejects others", async () => {
    const { tools } = await client.listTools();
    const list = tools.find((tool) => tool.name === "users_list");
    expect(list?.inputSchema).toMatchObject({
      properties: {
        search: { type: "string", maxLength: 200 },
        sort: {
          type: "array",
          maxItems: 5,
          items: { properties: { column: { enum: ["id", "name", "role", "email", "is_active"] } } },
        },
      },
    });

    const result = await client.callTool({ name: "users_list", arguments: { sort: [{ column: "password" }] } });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain("sort.0.column");
    expect(query).not.toHaveBeenCalled();
  });

  it("reads records along with the rows that refer to them", async () => {
    const book = { id: "b1", title: "SICP", author_id: USER_ID };
    query.mockImplementation(async (sql: string) => ({
      rows: sql.startsWith('SELECT * FROM "users"') ? [ada] : [{ ...book, g0: USER_ID, count: "3" }],
    }));
    const include = ["author"];
    const list = await client.callTool({
      name: "books_list",
      arguments: { include, search: "ada", sort: [{ column: "author" }] },
    });
    expect(list.structuredContent).toMatchObject({ rows: [{ ...book, author: ada }], hasMore: false });
    expect(query.mock.calls[0][0]).toContain('LEFT JOIN "users" AS "r0" ON "r0"."id" = "row"."author_id"');
    expect(query).toHaveBeenCalledWith('SELECT * FROM "users" WHERE "id" = ANY($1)', [[USER_ID]]);
    const single = await client.callTool({ name: "books_get", arguments: { id: USER_ID, include } });
    expect(single.structuredContent).toMatchObject({ ...book, author: ada });
    const groups = await client.callTool({
      name: "books_aggregate",
      arguments: { groupBy: [{ column: "author_id" }], include },
    });
    expect(groups.structuredContent).toEqual({
      groups: [{ group: { author_id: USER_ID, author: ada }, count: 3 }],
      hasMore: false,
    });

    const refused = await client.callTool({ name: "books_aggregate", arguments: { include } });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain("Can't include author without its column. Add author_id to groupBy");
  });

  it("says where a column's ids come from, and what deleting a record does to others", async () => {
    const { tools } = await client.listTools();
    const tool = (name: string) => tools.find((candidate) => candidate.name === name);
    expect(tool("books_create")?.inputSchema.properties?.author_id).toMatchObject({
      type: ["string", "null"],
      format: "uuid",
      description: expect.stringContaining("The id of a record in users."),
    });
    expect(tool("books_list")?.description).toContain("Read the records they refer to with include: author.");
    expect(tool("books_get")?.inputSchema.properties?.include).toMatchObject({ items: { enum: ["author"] } });
    expect(tool("users_get")?.inputSchema.properties).not.toHaveProperty("include");
    expect(tool("users_delete")?.description).toBe(
      "Delete a User by id. This can't be undone. It can't be deleted while insights refer to it. The posts that belong to it are deleted too. The books that refer to it stay, without it.",
    );
    expect(tool("books_delete")?.description).toBe("Delete a Book by id. This can't be undone.");

    const { structuredContent } = await client.callTool({ name: "describe_entities", arguments: {} });
    const { entities } = structuredContent as { entities: Array<Record<string, any>> };
    const books = entities.find(({ table }) => table === "books");
    expect(books?.fields.find(({ column }: { column: string }) => column === "author_id").references).toEqual({
      table: "users",
      onDelete: "set-null",
      include: "author",
    });
    expect(books).not.toHaveProperty("referencedBy");
    expect(entities.find(({ table }) => table === "users")?.referencedBy).toEqual([
      { table: "posts", column: "author_id", onDelete: "cascade" },
      { table: "insights", column: "created_by", onDelete: "restrict" },
      { table: "books", column: "author_id", onDelete: "set-null" },
    ]);
  });

  it("explains why a reference is refused, so the model can correct it", async () => {
    const fail = (error: object) => query.mockRejectedValueOnce(Object.assign(new Error("violates"), error));
    fail({ code: "23503", table: "books", detail: `Key (author_id)=(${USER_ID}) is not present in table "users".` });
    const update = { id: USER_ID, changes: { author_id: USER_ID } };
    const refused = await client.callTool({ name: "books_update", arguments: update });
    expect(refused).toMatchObject({ isError: true, content: [{ text: `author_id: No user has the id "${USER_ID}"` }] });
    fail({ code: "23503", table: "insights", constraint: "insights_created_by_fkey" });
    const kept = await client.callTool({ name: "users_delete", arguments: { id: USER_ID } });
    expect(text(kept)).toBe("Can't delete this user: insights still refer to it. Change or delete those first.");
  });

  it("reports a record that doesn't exist", async () => {
    query.mockResolvedValue({ rows: [] });
    const result = await client.callTool({ name: "users_get", arguments: { id: USER_ID } });
    expect(result).toMatchObject({ isError: true, content: [{ type: "text", text: "Record not found" }] });
  });

  it("updates only the fields in changes", async () => {
    const result = await client.callTool({
      name: "users_update",
      arguments: { id: USER_ID, changes: { is_active: false } },
    });
    expect(result.isError).toBeFalsy();
    expect(query).toHaveBeenCalledWith('UPDATE "users" SET "is_active" = $1 WHERE "id" = $2 RETURNING *', [
      false,
      USER_ID,
    ]);
  });

  it("deletes by id", async () => {
    const result = await client.callTool({ name: "users_delete", arguments: { id: USER_ID } });
    expect(query).toHaveBeenCalledWith('DELETE FROM "users" WHERE "id" = $1 RETURNING *', [USER_ID]);
    expect(result.structuredContent).toEqual({ id: USER_ID, deleted: true });
  });

  it("describes each entity's fields and tools", async () => {
    const result = await client.callTool({ name: "describe_entities", arguments: {} });
    const { entities } = result.structuredContent as { entities: Array<Record<string, any>> };
    const users = entities.find((entity) => entity.table === "users");
    expect(users).toMatchObject({
      name: "User",
      restPath: "/api/users",
      tools: ["users_list", "users_aggregate", "users_get", "users_create", "users_update", "users_delete"],
    });
    expect(users?.fields[0]).toMatchObject({
      column: "id",
      primaryKey: true,
      generated: true,
      requiredOnCreate: false,
    });
    expect(users?.fields).toContainEqual({
      column: "role",
      label: "Role",
      type: "varchar",
      requiredOnCreate: true,
      nullable: false,
      unique: false,
      options: ["admin", "user", "guest"],
      operators: ["eq", "ne", "in", "contains"],
    });
  });

  it("offers the OpenAPI document and each entity's definition as resources", async () => {
    const { resources } = await client.listResources();
    expect(resources.map((resource) => resource.uri).sort()).toEqual(
      ["adminx://openapi.json", ...TABLES.map((table) => `adminx://entities/${table}`)].sort(),
    );
    expect(resources.find((resource) => resource.uri === "adminx://entities/books")).toMatchObject({
      name: "books",
      title: "Book definition",
      mimeType: "application/json",
    });
    expect(resources.find((resource) => resource.uri === "adminx://openapi.json")).toMatchObject({
      name: "openapi",
      mimeType: "application/json",
    });

    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates).toEqual([
      expect.objectContaining({
        name: "entity",
        uriTemplate: "adminx://entities/{table}",
        mimeType: "application/json",
      }),
    ]);
    expect(client.getInstructions()).toContain("adminx://openapi.json");
  });

  it("serves the OpenAPI document the docs serve", async () => {
    const result = await client.readResource({ uri: "adminx://openapi.json" });
    expect(result.contents[0]).toMatchObject({ uri: "adminx://openapi.json", mimeType: "application/json" });
    const served = await fetch(new URL("/api-docs/openapi.json", url)).then((res) => res.json());
    expect(resourceJson(result)).toEqual(served);
    expect(served).toHaveProperty("servers", [{ url: "/" }]);
  });

  it("serves an entity's definition, with defaults filled in and functions left out", async () => {
    const result = await client.readResource({ uri: "adminx://entities/users" });
    expect(result.contents[0]).toMatchObject({ uri: "adminx://entities/users", mimeType: "application/json" });
    const definition = resourceJson(result);
    const users = handler.entities.find((entity) => entity.dbConfig.tableName === "users");
    expect(definition).toEqual(JSON.parse(JSON.stringify(users)));
    // The definition validates names with a function, which JSON can't carry.
    expect(typeof users?.fields.find((field) => field.key === "name")?.saveOptions?.validate).toBe("function");
    expect(definition.fields.find((field: { key: string }) => field.key === "name").saveOptions).not.toHaveProperty(
      "validate",
    );
  });

  it("names the tables when asked for one that doesn't exist", async () => {
    await expect(client.readResource({ uri: "adminx://entities/products" })).rejects.toThrow(
      'No entity has the table "products". The tables are users, posts, insights, books.',
    );
  });

  it("completes table names in the entity template", async () => {
    const { completion } = await client.complete({
      ref: { type: "ref/resource", uri: "adminx://entities/{table}" },
      argument: { name: "table", value: "b" },
    });
    expect(completion.values).toEqual(["books"]);
  });

  it("takes a multi-select as a list of its options and stores it as JSON text", async () => {
    const result = await client.callTool({ name: "describe_entities", arguments: {} });
    const { entities } = result.structuredContent as { entities: Array<Record<string, any>> };
    const options = ["hardcover", "paperback", "ebook", "audiobook"];
    expect(entities.find((entity) => entity.table === "books")?.fields).toContainEqual(
      expect.objectContaining({ column: "formats", type: "jsonb", options, multiple: true }),
    );

    const { tools } = await client.listTools();
    const create = tools.find((tool) => tool.name === "books_create");
    expect(create?.inputSchema.properties?.formats).toMatchObject({ type: "array", items: { enum: options } });

    const created = await client.callTool({
      name: "books_create",
      arguments: {
        title: "SICP",
        genre: "technology",
        formats: ["ebook", "paperback", "ebook"],
        price: 45,
        in_print: true,
      },
    });
    expect(created.isError).toBeFalsy();
    expect(query).toHaveBeenCalledWith(
      'INSERT INTO "books" ("title", "genre", "formats", "price", "in_print") VALUES ($1, $2, $3, $4, $5) RETURNING *',
      ["SICP", "technology", '["ebook","paperback"]', 45, true],
    );
  });
});

describe("MCP tools of an entity with rules", () => {
  it("state the rules, and refuse what breaks them", async () => {
    const { app } = createTestApp(query, { entities: [SignupEntity] });
    const listening = await listen(app);
    const client = new Client({ name: "adminx-test", version: "1.0.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${listening.baseUrl}/mcp`)));
      const { tools } = await client.listTools();
      expect(tools.find(({ name }) => name === "signups_create")?.inputSchema.properties).toMatchObject({
        name: { minLength: 2, maxLength: 40 },
        email: { type: "string", format: "email" },
        seats: { type: "integer", minimum: 2, maximum: 8 },
        code: { pattern: "^(AB|CD)-\\d+$" },
      });

      const described = await client.callTool({ name: "describe_entities", arguments: {} });
      const [signups] = (described.structuredContent as { entities: Array<Record<string, any>> }).entities;
      const rules = Object.fromEntries(signups.fields.map((field: any) => [field.column, field.rules]));
      expect(rules).toEqual({
        name: { minLength: 2, maxLength: 40 },
        email: { format: "email" },
        website: { format: "url" },
        seats: { min: 2, max: 8 },
        code: { pattern: "^(AB|CD)-\\d+$", patternMessage: "Use a code like AB-12" },
      });

      const refused = await client.callTool({
        name: "signups_create",
        arguments: { name: "Ada", email: "ada", seats: 9 },
      });
      expect(refused.isError).toBe(true);
      expect(text(refused)).toContain("email: Email must be an email address, such as ada@example.com");
      expect(text(refused)).toContain("seats: Seats must be at most 8");
      expect(query).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await listening.close();
    }
  });
});

describe("MCP endpoint protection", () => {
  const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "adminx-test", version: "1.0.0" } },
  };

  const post = (headers: Record<string, string>) =>
    new Promise<number>((resolve, reject) => {
      const req = request(
        url,
        {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify(initialize));
    });

  it("refuses requests addressed to another host, which is how DNS rebinding arrives", async () => {
    expect(await post({ host: "attacker.example" })).toBe(403);
  });

  it("refuses browser requests from other origins", async () => {
    expect(await post({ origin: "https://attacker.example" })).toBe(403);
  });

  it("serves local clients", async () => {
    expect(await post({ origin: "http://localhost:6274" })).toBe(200);
  });
});

describe("MCP in an app that parses JSON bodies itself", () => {
  it("serves tool calls when express.json() runs before AdminX", async () => {
    const parsing = express();
    parsing.use(express.json());
    parsing.use(
      adminx({
        entities: exampleEntities,
        database: fakeDatabase((text, values) => query(text, values)),
        syncTables: false,
        logger: false,
      }),
    );
    const listening = await listen(parsing);
    const client = new Client({ name: "adminx-test", version: "1.0.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${listening.baseUrl}/mcp`)));
      const result = await client.callTool({ name: "users_get", arguments: { id: USER_ID } });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toEqual(ada);
    } finally {
      await client.close();
      await listening.close();
    }
  });
});

describe("MCP resources and where AdminX is served", () => {
  /** Connects to AdminX at `mountPath`. `route` is what the app mounts it at, when that has parameters. */
  const connect = async (mountPath: string, config: Partial<AdminxConfig>, route = mountPath) => {
    const host = express();
    host.use(
      route,
      adminx({
        entities: exampleEntities,
        database: fakeDatabase((text, values) => query(text, values)),
        syncTables: false,
        logger: false,
        ...config,
      }),
    );
    const listening = await listen(host);
    const client = new Client({ name: "adminx-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${listening.baseUrl}${mountPath}/mcp`)));
    return {
      client,
      baseUrl: listening.baseUrl,
      close: async () => {
        await client.close();
        await listening.close();
      },
    };
  };

  it("gives the OpenAPI document the server URL the docs give it, under a mount path", async () => {
    const { client, baseUrl, close } = await connect("/backoffice", {});
    try {
      const document = resourceJson(await client.readResource({ uri: "adminx://openapi.json" }));
      expect(document.servers).toEqual([{ url: "/backoffice" }]);
      expect(document).toEqual(await fetch(`${baseUrl}/backoffice/api-docs/openapi.json`).then((res) => res.json()));
    } finally {
      await close();
    }
  });

  it.each(["", "/backoffice"])(
    "describes entities with the REST paths llms.txt gives, mounted at %j",
    async (mount) => {
      const { client, baseUrl, close } = await connect(mount, { api: { path: "/rest" } });
      try {
        const { structuredContent } = await client.callTool({ name: "describe_entities", arguments: {} });
        const { entities } = structuredContent as { entities: Array<{ table: string; restPath: string }> };
        const restPaths = entities.map(({ restPath }) => restPath);
        expect(restPaths).toEqual(TABLES.map((table) => `${mount}/rest/${table}`));

        const llmsTxt = await fetch(`${baseUrl}${mount}/llms.txt`).then((res) => res.text());
        expect([...llmsTxt.matchAll(/^- REST: `([^`]+)`/gm)].map(([, path]) => path)).toEqual(restPaths);
        // The path leads to the API.
        expect((await fetch(`${baseUrl}${restPaths[0]}/nope`)).status).toBe(400);
      } finally {
        await close();
      }
    },
  );

  it("describes entities for each request's own mount path", async () => {
    const { client: acme, baseUrl, close } = await connect("/acme", {}, "/:tenant");
    const globex = new Client({ name: "adminx-test", version: "1.0.0" });
    try {
      await globex.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/globex/mcp`)));
      const describeFirst = async (client: Client) => {
        const { structuredContent } = await client.callTool({ name: "describe_entities", arguments: {} });
        return (structuredContent as { entities: Array<{ restPath: string }> }).entities[0].restPath;
      };
      expect(await Promise.all([acme, globex, acme].map(describeFirst))).toEqual([
        `/acme/api/${TABLES[0]}`,
        `/globex/api/${TABLES[0]}`,
        `/acme/api/${TABLES[0]}`,
      ]);
    } finally {
      await globex.close();
      await close();
    }
  });

  it("leaves the OpenAPI document out when the docs are turned off", async () => {
    const { client, close } = await connect("", { docs: false });
    try {
      const { resources } = await client.listResources();
      expect(resources.map((resource) => resource.uri)).not.toContain("adminx://openapi.json");
      expect(resources).toHaveLength(TABLES.length);
      expect(client.getInstructions()).not.toContain("adminx://openapi.json");
      await expect(client.readResource({ uri: "adminx://openapi.json" })).rejects.toThrow();
    } finally {
      await close();
    }
  });
});
