import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { describe, expect, it } from "vitest";

import { createBuilderServer } from "@/builder/server";
import { AGGREGATE_PARAMS } from "@/core/aggregate-schema";
import { LIST_PARAMS } from "@/core/crud-schema";
import { COLUMN_INPUT_TYPES, FILTER_OPERATORS } from "@/entities";
import { ENTITY_ACTIONS, ENTITY_URI_TEMPLATE, OPENAPI_URI } from "@/mcp/server";

// The repository's README promises to show everything AdminX offers. A new tool, command or option goes in it too.
const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));
const REPOSITORY = join(PACKAGE, "../..");
const read = (file: string) => readFileSync(join(REPOSITORY, file), "utf8");
const readme = read("README.md");

/** The inline code in some Markdown, such as `docs.path`, whole and without what follows a space, such as `--port`. */
const codeIn = (markdown: string) =>
  [...markdown.replace(/```[\s\S]*?```/g, "").matchAll(/`([^`\n]+)`/g)].flatMap(([, code]) => [
    code,
    code.split(" ")[0],
  ]);
const named = new Set(codeIn(readme));
const missing = (names: readonly string[]) => names.filter((name) => !named.has(name));

type JsonSchema = { properties?: Record<string, JsonSchema>; items?: JsonSchema };

/** The options in the definition format's JSON Schema, such as "dbConfig.tableName", without lists' own parts. */
const optionsIn = ({ properties = {} }: JsonSchema, path: string[] = []): string[] =>
  Object.entries(properties).flatMap(([name, schema]) =>
    schema.properties ? optionsIn(schema, [...path, name]) : [[...path, name].join(".")],
  );

describe("the README", () => {
  it("names every MCP tool and resource", () => {
    const tools = ENTITY_ACTIONS.map((action) => `products_${action}`);
    expect(missing(["describe_entities", ...tools, OPENAPI_URI, ENTITY_URI_TEMPLATE])).toEqual([]);
  });

  it("names every tool of the builder", async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const load = async () => ({ config: { entities: [] }, path: "adminx.config.ts" });
    const served = serveStdio(() => createBuilderServer({ load }), { transport: serverSide });
    const client = new Client({ name: "readme-test", version: "1.0.0" });
    await client.connect(clientSide);
    const { tools } = await client.listTools();
    await client.close();
    await served.close();
    expect(tools.length).toBeGreaterThan(0);
    expect(missing(tools.map((tool) => tool.name))).toEqual([]);
  });

  it("names every command and option of the CLI", { timeout: 60_000 }, () => {
    const cli = ["--import", import.meta.resolve("tsx"), join(PACKAGE, "src/cli/index.ts"), "--help"];
    const env = { ...process.env, TSX_TSCONFIG_PATH: join(PACKAGE, "tsconfig.json"), NO_COLOR: "1" };
    const { stdout: help } = spawnSync(process.execPath, cli, { env, encoding: "utf8" });
    const commands = [...help.matchAll(/^ {2}([a-z]+(?: (?:[a-z]+|\[\S+\]))?) {2,}\S/gm)].map(
      ([, name]) => `adminx ${name}`,
    );
    const options = [...help.matchAll(/^ {2,6}(?:-\w, )?(--[a-z-]+)/gm)].map(([, name]) => name);
    expect(commands).toEqual(expect.arrayContaining(["adminx generate sql", "adminx pull [table...]"]));
    expect(options).toContain("--port");
    expect(missing([...commands, ...options])).toEqual([]);
  });

  it("names every option of a definition", () => {
    const schema: JsonSchema = JSON.parse(readFileSync(join(PACKAGE, "entity.schema.json"), "utf8"));
    const field = optionsIn(schema.properties?.fields.items ?? {});
    expect(field).toContain("saveOptions.min");
    // The rules have a table of their own, whose names leave out saveOptions.
    const names = [...optionsIn(schema), ...field].filter((name) => !named.has(name.replace("saveOptions.", "")));
    // The schema has `relations` only to say what to write instead.
    expect(missing(names.filter((name) => name !== "$schema" && name !== "relations"))).toEqual([]);
  });

  it("names every column type, input and filter operator", () => {
    const types = Object.keys(COLUMN_INPUT_TYPES);
    const inputs = Object.values(COLUMN_INPUT_TYPES).flat();
    expect(missing([...types, ...inputs, ...FILTER_OPERATORS])).toEqual([]);
  });

  it("names every parameter of the list and aggregate endpoints", () => {
    expect(missing([...LIST_PARAMS, ...AGGREGATE_PARAMS])).toEqual([]);
  });

  it("names every setting in the configuration guide's tables", () => {
    const rows = read("docs/configuration.md").matchAll(/^\| (`[^|]+) \|/gm);
    // Settings are words with dots, or environment variables. Other tables list commands and headers.
    const settings = [...rows]
      .flatMap(([, cell]) => codeIn(cell))
      .filter((name) => /^(?:[a-z]\w*(?:\.\w+)*|[A-Z_]+)$/.test(name) && !name.startsWith("pnpm"));
    expect(settings).toEqual(expect.arrayContaining(["entities", "server.rateLimit", "MCP_ALLOWED_HOSTS"]));
    expect(missing(settings)).toEqual([]);
  });

  it("shows the definitions behind its pictures, and pictures that exist", () => {
    expect(readme).toContain(read("e2e/readme/shop/entities/products.json"));
    const reference = readme.match(/^\{ "key": "customerId".*\}$/m)?.[0];
    expect(reference).toBeDefined();
    expect(read("e2e/readme/shop/entities/orders.json")).toContain(reference);
    const pictures = [...readme.matchAll(/src="([^"]+)"/g)].map(([, file]) => file);
    expect(pictures).toContain("docs/images/hero.webp");
    expect(pictures.filter((file) => !existsSync(join(REPOSITORY, file)))).toEqual([]);
  });
});
