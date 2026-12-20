import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ProductEntity } from "@/api/crud/__tests__/fixtures";
import { app } from "@/server";
import { generateLlmsTxt } from "../llms-txt";

vi.mock("@/common/utils/db", () => ({ pool: { query: vi.fn() } }));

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

describe("GET /llms.txt", () => {
  it("summarizes every registered entity as markdown, with links to the full docs and the MCP endpoint", async () => {
    const response = await fetch(`${baseUrl}/llms.txt`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    const text = await response.text();
    expect(text.startsWith("# AdminX API\n\n> A REST API over a Postgres database")).toBe(true);
    for (const heading of ["### Users", "### Posts", "### Insights", "### Books"]) expect(text).toContain(heading);
    expect(text).toContain("- [OpenAPI document](/api-docs/swagger.json)");
    expect(text).toContain("- [MCP endpoint](/mcp)");
    expect(text).toContain("- REST: `/api/users`, `/api/users/aggregate`, `/api/users/{id}`");
    expect(text).toContain(
      "- MCP tools: `users_list`, `users_aggregate`, `users_get`, `users_create`, `users_update`, `users_delete`",
    );
    expect(text).toContain("| `role` | Role | varchar | required | eq, ne, in, contains | one of admin, user, guest |");
  });
});

describe("generateLlmsTxt", () => {
  it("describes any entity from its definition, and leaves out MCP when it's turned off", () => {
    const text = generateLlmsTxt([ProductEntity], { mcp: false });
    expect(text).toContain("### Products");
    expect(text).toContain("| `price` | Price | float | optional | eq, ne, gt, gte, lt, lte, in, null | can be null |");
    expect(text).toContain("| `id` | ID | uuid | generated | eq, ne, in | primary key |");
    expect(text).not.toContain("MCP");
  });

  it("keeps a help text with a pipe or a line break inside its table cell", () => {
    const [id, ...fields] = ProductEntity.fields;
    const withHelp = {
      ...ProductEntity,
      fields: [
        id,
        { ...fields[0], inputOptions: { ...fields[0].inputOptions, helpText: "Shown on the label |\nshort" } },
      ],
    };
    expect(generateLlmsTxt([withHelp], { mcp: true })).toContain("Shown on the label \\| short |");
  });
});
