import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { exampleEntities } from "@/__tests__/example-entities";
import { ProductEntity, SignupEntity } from "@/__tests__/fixtures";
import { createTestApp, listen } from "@/__tests__/helpers";
import { fakeDatabase } from "@/__tests__/helpers";
import { adminx } from "@/adminx";
import { generateLlmsTxt } from "../llms-txt";

let baseUrl: string;
let close: () => Promise<unknown>;

beforeAll(async () => {
  ({ baseUrl, close } = await listen(createTestApp(vi.fn()).app));
});

afterAll(() => close());

describe("GET /llms.txt", () => {
  it("summarizes every registered entity as markdown, with links to the full docs and the MCP endpoint", async () => {
    const response = await fetch(`${baseUrl}/llms.txt`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    const text = await response.text();
    expect(text.startsWith("# AdminX API\n\n> A REST API over a Postgres database")).toBe(true);
    for (const heading of ["### Users", "### Posts", "### Insights", "### Books"]) expect(text).toContain(heading);
    expect(text).toContain("- [OpenAPI document](/api-docs/openapi.json)");
    expect(text).toContain("- [Swagger UI](/api-docs/)");
    expect(text).toContain("- [MCP endpoint](/mcp)");
    expect(text).toContain(
      "- REST: `/api/users`, `/api/users/aggregate`, `/api/users/export`, `/api/users/import`, `/api/users/{id}`",
    );
    expect(text).toContain(
      "- MCP tools: `users_list`, `users_aggregate`, `users_get`, `users_create`, `users_update`, `users_delete`",
    );
    expect(text).toContain("| `role` | Role | varchar | required | eq, ne, in, contains | one of admin, user, guest |");
    expect(text).toContain("the id of a record in users, read with include=author");
    expect(text).toContain(
      "- Deleting one: It can't be deleted while insights refer to it. The posts that belong to it",
    );
    expect(text).toContain("`include` puts the records themselves into the rows of a list");
  });
});

describe("generateLlmsTxt", () => {
  it("describes any entity from its definition, and leaves out MCP when it's turned off", () => {
    const text = generateLlmsTxt([ProductEntity], { mcpPath: null });
    expect(text).toContain("### Products");
    expect(text).toContain("| `price` | Price | float | optional | eq, ne, gt, gte, lt, lte, in, null | can be null |");
    expect(text).toContain("| `id` | ID | uuid | generated | eq, ne, in | primary key |");
    expect(text).not.toContain("MCP");
    expect(text).not.toContain("include");
  });

  it("says each field's rules", () => {
    const text = generateLlmsTxt([SignupEntity]);
    expect(text).toContain("| at least 2 characters; at most 40 characters |");
    expect(text).toContain("| at least 2; at most 8 |");
    expect(text).toContain("| can be null; a web address |");
    // As code, with the pipe escaped, which a table cell needs even there.
    expect(text).toContain("| can be null; matches `^(AB\\|CD)-\\d+$` (Use a code like AB-12) |");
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
    expect(generateLlmsTxt([withHelp])).toContain("Shown on the label \\| short |");
  });
});

describe("llms.txt in an app", () => {
  it("links to the paths it's configured with, under the path AdminX is mounted at", async () => {
    const app = express();
    app.use(
      "/backoffice",
      adminx({
        entities: exampleEntities,
        database: fakeDatabase(vi.fn()),
        syncTables: false,
        logger: false,
        api: { path: "/rest" },
        docs: { path: "/docs", title: "Shop API" },
        mcp: false,
      }),
    );
    const listening = await listen(app);
    try {
      const text = await (await fetch(`${listening.baseUrl}/backoffice/llms.txt`)).text();
      expect(text.startsWith("# Shop API\n")).toBe(true);
      expect(text).toContain(
        "- REST: `/backoffice/rest/users`, `/backoffice/rest/users/aggregate`, `/backoffice/rest/users/export`, `/backoffice/rest/users/import`, `/backoffice/rest/users/{id}`",
      );
      expect(text).toContain("- [OpenAPI document](/backoffice/docs/openapi.json)");
      expect(text).not.toContain("MCP");
    } finally {
      await listening.close();
    }
  });
});
