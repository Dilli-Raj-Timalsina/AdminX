import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { exampleEntities } from "@/__tests__/example-entities";
import { EveryTypeEntity } from "@/__tests__/fixtures";
import { type PullOptions, pull } from "@/cli/pull";
import { silentLogger } from "@/logger";
import { TicketEntity, WidgetEntity } from "./entities";
import { createSchema, databaseUrl, serve } from "./harness";

const PACKAGE = fileURLToPath(new URL("../../../", import.meta.url));

let dir: string;
let schema: Awaited<ReturnType<typeof createSchema>>;

beforeEach(async () => {
  schema = await createSchema();
  dir = mkdtempSync(join(tmpdir(), "adminx-pull-"));
  vi.stubEnv("DATABASE_URL", `${databaseUrl}?options=${encodeURIComponent(`-c search_path=${schema.schema}`)}`);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
  await schema.close();
});

const run = async (tables: string[] = [], options: PullOptions = {}) => {
  const printed: string[] = [];
  const keep = (text: unknown) => {
    printed.push(String(text));
    return true;
  };
  vi.spyOn(console, "log").mockImplementation(keep);
  vi.spyOn(console, "error").mockImplementation(keep);
  vi.spyOn(process.stdout, "write").mockImplementation(keep);
  const code = await pull(dir, tables, options);
  vi.restoreAllMocks();
  return { code, output: printed.join("\n") };
};
const files = () => readdirSync(join(dir, "entities")).sort();
const definitionIn = (file: string) => JSON.parse(readFileSync(join(dir, "entities", file), "utf8"));
/** Everything that's in the database's catalog about the schema's columns, to notice any change. */
const columns = async () =>
  (
    await schema.pool.query(
      "SELECT * FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY 3, 5",
    )
  ).rows;

const SHOP = `
CREATE TYPE order_status AS ENUM ('new', 'in_progress', 'shipped');
CREATE DOMAIN email AS varchar(120) CHECK (VALUE LIKE '%@%');
CREATE TABLE customers (
  id bigserial PRIMARY KEY,
  email email NOT NULL UNIQUE,
  full_name varchar(80) NOT NULL,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  balance numeric(12, 2) NOT NULL DEFAULT 0,
  password_hash text,
  tags text[]
);
CREATE TABLE orders (
  order_no integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id bigint NOT NULL REFERENCES customers ON DELETE CASCADE,
  status order_status NOT NULL DEFAULT 'new',
  placed_at timestamptz DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple', order_no::text)) STORED
);
CREATE TABLE order_items (order_no integer, line integer, PRIMARY KEY (order_no, line));
CREATE TABLE huge (id bigint PRIMARY KEY);
CREATE TABLE schema_migrations (version varchar(255) PRIMARY KEY);
CREATE TABLE parted (id serial PRIMARY KEY, name text) PARTITION BY RANGE (id);
CREATE TABLE parted_1 PARTITION OF parted FOR VALUES FROM (1) TO (100);
CREATE VIEW shipped AS SELECT * FROM orders WHERE status = 'shipped';
INSERT INTO huge VALUES (9007199254740993);
INSERT INTO customers (email, full_name, password_hash, balance) VALUES ('ada@example.com', 'Ada', 'secret', 12.5);`;

describe("adminx pull", () => {
  it("writes a definition for each table that it can serve, and a config that serves them", async () => {
    await schema.pool.query(SHOP);
    const before = await columns();
    const { code, output } = await run();
    expect(code).toBe(0);
    expect(files()).toEqual(["customers.json", "orders.json", "parted.json"]);
    expect(output).toContain("Left out password_hash: it looks like a secret.");
    expect(output).toContain("huge: skipped, because its ids go up to 9007199254740993");
    expect(output).toContain("order_items: skipped, because its primary key is order_no and line together");
    expect(output).toContain("schema_migrations: skipped");
    expect(output).not.toContain("differs");
    expect(readFileSync(join(dir, "adminx.config.ts"), "utf8")).toContain('entities: ["./entities"]');

    // AdminX's own startup finds nothing to change, and nothing to warn about.
    const logger = { ...silentLogger, warn: vi.fn() };
    const app = await serve(schema.pool, { entities: [join(dir, "entities")], logger });
    expect(logger.warn).not.toHaveBeenCalled();
    expect(await columns()).toEqual(before);

    const { body } = await app.get("/api/customers?search=ADA&include=");
    expect(body.success).toBe(false); // An empty include names nothing.
    const [ada] = (await app.get("/api/customers?search=ADA")).body.responseObject.rows;
    expect(ada).toMatchObject({ id: 1, email: "ada@example.com", balance: 12.5 });
    expect(ada).not.toHaveProperty("password_hash");
    const order = await app.post("/api/orders", { customer_id: 1, status: "in_progress" });
    expect(order).toMatchObject({ status: 201, body: { responseObject: { order_no: 1, status: "in_progress" } } });
    expect((await app.get("/api/orders?status[contains]=progress&sort=customer")).body.responseObject.total).toBe(1);
    expect((await app.post("/api/orders", { customer_id: 1, status: "lost" })).status).toBe(400);
    expect((await app.delete("/api/customers/1")).status).toBe(200);
    expect((await app.get("/api/orders")).body.responseObject.total).toBe(0);
    await app.close();
  });

  it("describes AdminX's own tables as they are", async () => {
    const entities = [...exampleEntities, WidgetEntity, TicketEntity, EveryTypeEntity];
    await (await serve(schema.pool, { entities })).close();
    const { code, output } = await run();
    expect(code).toBe(0);
    expect(files()).toHaveLength(entities.length);
    expect(output).not.toMatch(/Left out|differs|skipped|plain field/);
    const logger = { ...silentLogger, warn: vi.fn() };
    await (await serve(schema.pool, { entities: [join(dir, "entities")], logger })).close();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("adds to a project what it doesn't have, and leaves its files alone", async () => {
    await schema.pool.query(SHOP);
    mkdirSync(join(dir, "models"));
    const own = JSON.stringify({
      key: "clients",
      dbConfig: { tableName: "customers" },
      fields: [{ key: "id", dbConfig: { type: "integer" } }],
    });
    writeFileSync(join(dir, "models/clients.json"), own);
    writeFileSync(join(dir, "models/orders.json"), JSON.stringify({ key: "invoices", fields: [] }));
    writeFileSync(join(dir, "adminx.config.ts"), 'export default { entities: ["./models"] };');
    const { code, output } = await run(["customers", "orders"]);
    expect(code).toBe(0);
    expect(output).toContain("customers: in the project already");
    expect(output).not.toContain("huge");
    expect(readdirSync(join(dir, "models")).sort()).toEqual(["clients.json", "orders-2.json", "orders.json"]);
    expect(readFileSync(join(dir, "models/clients.json"), "utf8")).toBe(own);
    const { fields } = JSON.parse(readFileSync(join(dir, "models/orders-2.json"), "utf8"));
    expect(fields[1].dbConfig).toMatchObject({ references: "clients", onDelete: "cascade" });
  });

  it("only prints with --dry-run", async () => {
    await schema.pool.query(SHOP);
    const { code, output } = await run(["customers"], { dryRun: true });
    expect(code).toBe(0);
    expect(output).toMatch(/^\/\/ .*customers\.json\n\{/);
    expect(output).toContain("Nothing was written.");
    expect(readdirSync(dir)).toEqual([]);
  });

  it("says what's wrong with a table that was asked for", async () => {
    await schema.pool.query(SHOP);
    await expect(run(["custmers"])).rejects.toThrow(/There's no table "custmers" .* Did you mean customers\?/);
    await expect(run(["shipped"])).rejects.toThrow('There\'s no table "shipped"'); // It's a view.
    expect(await run(["order_items"])).toMatchObject({
      code: 1,
      output: expect.stringContaining("order_items: skipped"),
    });
    expect(readdirSync(dir)).toEqual([]);
    expect((await run(["schema_migrations"], { js: true })).code).toBe(0);
    expect(readdirSync(dir).sort()).toEqual(["adminx.config.mjs", "entities"]);
    expect(definitionIn("schema_migrations.json").fields[0]).toMatchObject({
      key: "id",
      dbConfig: { type: "varchar" },
    });
  });

  it("needs tables, and a folder to write to", async () => {
    await expect(run()).rejects.toThrow(`There are no tables in the schema ${schema.schema}`);
    writeFileSync(join(dir, "adminx.config.ts"), "export default { entities: [] };");
    await expect(run()).rejects.toThrow('Add "./entities" to its entities array');
    // One that the config lists already, and nobody has created yet.
    writeFileSync(join(dir, "adminx.config.ts"), 'export default { entities: ["./entities"] };');
    await schema.pool.query("CREATE TABLE notes (id serial PRIMARY KEY)");
    expect((await run()).code).toBe(0);
    expect(files()).toEqual(["notes.json"]);
  });

  it("runs from the command line", { timeout: 60_000 }, async () => {
    await schema.pool.query("CREATE TABLE notes (id serial PRIMARY KEY, body text)");
    const cli = ["--import", import.meta.resolve("tsx"), join(PACKAGE, "src/cli/index.ts"), "pull", "notes"];
    const env = { ...process.env, TSX_TSCONFIG_PATH: join(PACKAGE, "tsconfig.json"), NO_COLOR: "1" };
    const output = await new Promise<string>((resolve, reject) => {
      execFile(process.execPath, cli, { cwd: dir, env, timeout: 30_000 }, (error, stdout) =>
        error ? reject(error) : resolve(stdout),
      );
    });
    expect(output).toContain("notes.json 2 fields");
    expect(files()).toEqual(["notes.json"]);
  });
});
