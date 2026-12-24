import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

import { databaseUrl } from "../env.ts";

const schema = "adminx_readme";
export const port = Number(process.env.README_PORT ?? 4011);
export const base = `http://localhost:${port}`;

const inDatabase = async (sql: string) => {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  await pool.query(sql).finally(() => pool.end());
};

const post = async (table: string, row: object): Promise<{ id: string }> => {
  const response = await fetch(`${base}/api/${table}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(row),
  });
  const body = (await response.json()) as { message: string; responseObject: { id: string } };
  if (response.status !== 201) throw new Error(`Can't add to ${table}: ${body.message}`);
  return body.responseObject;
};

/** Calls one of the shop's MCP tools, as an AI agent does. */
export const callTool = async (name: string, args: object) => {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await response.text();
  // The answer is JSON, or a stream of events with the JSON in the last one.
  const { result, error } = JSON.parse(text.startsWith("{") ? text : text.split("data: ").at(-1)!);
  if (error || result.isError) throw new Error(`${name} failed: ${text}`);
  return result.structuredContent;
};

const products = [
  ["Standing desk", 549, "furniture", ["bestseller"], true, "2026-02-10"],
  ["Oak bookshelf", 289, "furniture", [], true, "2025-11-03"],
  ["Desk lamp", 64, "lighting", ["new"], true, "2026-10-21"],
  ["Floor lamp", 129, "lighting", ["sale"], false, "2025-06-14"],
  ["Monitor arm", 95, "accessories", ["bestseller"], true, "2026-01-28"],
  ["Cable tray", 24, "accessories", [], true, "2025-09-09"],
  ["Lounge chair", 420, "furniture", ["new"], true, "2026-11-12"],
  ["Pendant light", 175, "lighting", ["new", "bestseller"], true, "2026-10-02"],
  ["Desk mat", 38, "accessories", ["sale"], false, "2025-12-01"],
  ["Side table", 110, "furniture", [], true, "2026-07-19"],
] as const;

const customers = [
  ["Maya Chen", "maya@example.com", "Toronto", true],
  ["Jonas Weber", "jonas@example.com", "Berlin", false],
  ["Amara Okafor", "amara@example.com", "Lagos", true],
  ["Sofia Rossi", "sofia@example.com", "Milan", true],
  ["Arjun Mehta", "arjun@example.com", "Pune", false],
  ["Elena Petrova", "elena@example.com", "Varna", true],
  ["Lucas Silva", "lucas@example.com", "Porto", false],
] as const;

const statuses = ["paid", "shipped", "delivered", "delivered", "refunded", "delivered", "shipped"];

const addData = async () => {
  for (const [index, [name, price, category, tags, in_stock, released_on]] of products.entries()) {
    // The edit dialog shows the id. With a fixed one, the same panel gives the same picture.
    const id = `5b0d4c1e-8f2a-4c37-9e61-3a7d2b9c4f${10 + index}`;
    await post("products", { id, name, price, category, tags, in_stock, released_on });
  }
  const ids: string[] = [];
  for (const [name, email, city, newsletter] of customers) {
    ids.push((await post("customers", { name, email, city, newsletter })).id);
  }
  for (let index = 0; index < 48; index++) {
    await post("orders", {
      id: `c2a7f3d0-6b1e-4d85-a94c-7e0f1b8d25${10 + index}`,
      number: `ORD-${1001 + index}`,
      customer_id: ids[(index * 5 + Math.floor(index / 3)) % ids.length],
      status: statuses[index % statuses.length],
      total: products[(index * 7) % products.length][1] + products[(index * 3) % products.length][1],
      placed_on: `2026-${String(9 + Math.floor(index / 12)).padStart(2, "0")}-${String(1 + (index % 12) * 2).padStart(2, "0")}`,
    });
  }
};

/** Runs the demo shop on a schema of its own, with some data, while `use` runs. */
export const withShop = async (use: () => Promise<void>) => {
  await inDatabase(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema}`);
  const url = new URL(databaseUrl);
  url.searchParams.set("options", `-c search_path=${schema}`);
  const cli = fileURLToPath(new URL("../../packages/adminx/dist/cli.js", import.meta.url));
  const config = fileURLToPath(new URL("shop/adminx.config.mjs", import.meta.url));
  const server: ChildProcess = spawn(process.execPath, [cli, "start", "--config", config, "--port", String(port)], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, DATABASE_URL: url.toString(), HOST: "localhost" },
  });
  const stopped = new Promise((resolve) => server.once("exit", resolve));
  try {
    for (let attempt = 0; ; attempt++) {
      if (server.exitCode !== null) throw new Error("The shop didn't start. Run `pnpm build` first.");
      const health = await fetch(`${base}/health-check`).catch(() => undefined);
      if (health?.ok) break;
      if (attempt > 100) throw new Error("The shop didn't answer within 20 seconds.");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    await addData();
    await use();
  } finally {
    server.kill("SIGTERM");
    await stopped;
    await inDatabase(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  }
};
