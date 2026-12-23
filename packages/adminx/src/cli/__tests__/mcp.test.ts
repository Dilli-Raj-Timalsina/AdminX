import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const PACKAGE = fileURLToPath(new URL("../../../", import.meta.url));

let dir: string;

/** What runs the CLI from source in `dir`, as an MCP client does. */
const command = (...args: string[]) => ({
  command: process.execPath,
  args: ["--import", import.meta.resolve("tsx"), join(PACKAGE, "src/cli/index.ts"), "mcp", ...args],
  cwd: dir,
  env: { ...(process.env as Record<string, string>), TSX_TSCONFIG_PATH: join(PACKAGE, "tsconfig.json") },
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "adminx-mcp-"));
  mkdirSync(join(dir, "entities"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// Each test starts Node and compiles the CLI and a config, which can take seconds on a busy computer.
describe("adminx mcp", { timeout: 60_000 }, () => {
  it("sees the project as it is at each call, and writes to it", async () => {
    const client = new Client({ name: "cli-test", version: "1.0.0" });
    await client.connect(new StdioClientTransport({ ...command("--yes"), stderr: "ignore" }));
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      return { failed: Boolean(result.isError), text: (result.content as Array<{ text: string }>)[0].text };
    };
    try {
      expect(await call("describe_project")).toEqual({
        failed: true,
        text: expect.stringContaining("No adminx.config.ts in"),
      });

      writeFileSync(join(dir, "adminx.config.ts"), 'export default { entities: ["./entities"] };');
      expect(JSON.parse((await call("describe_project")).text)).toEqual({
        config: "adminx.config.ts",
        folder: "entities",
        entities: [],
      });

      const doctors = { key: "doctors", fields: [{ key: "name", dbConfig: { type: "varchar" } }] };
      const { preview } = JSON.parse((await call("preview_entities", { entities: [doctors] })).text);
      expect((await call("apply_preview", { preview })).failed).toBe(false);
      expect(JSON.parse(readFileSync(join(dir, "entities/doctors.json"), "utf8"))).toEqual(doctors);
    } finally {
      await client.close();
    }
  });

  it("writes only the protocol to standard output, and ends with its client", async () => {
    writeFileSync(
      join(dir, "adminx.config.ts"),
      `console.log("a log from the config");
setInterval(() => {}, 1000); // It would keep the process running.
export default { entities: ["./entities"] };`,
    );
    const { command: node, args, ...options } = command();
    const child = spawn(node, args, options);
    let logged = "";
    child.stderr.on("data", (chunk) => {
      logged += chunk;
    });
    const exited = once(child, "exit");
    const send = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    const clientInfo = { name: "cli-test", version: "1.0.0" };
    send({
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo },
    });
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/call", params: { name: "describe_project", arguments: {} } });

    const answers: Array<{ id: number; result: unknown }> = [];
    for await (const line of createInterface({ input: child.stdout })) {
      answers.push(JSON.parse(line));
      if (answers.at(-1)?.id === 2) child.stdin.end();
    }
    expect(await exited).toEqual([0, null]);
    expect(answers).toMatchObject([
      { id: 1, result: { serverInfo: { name: "adminx-builder" } } },
      { id: 2, result: { structuredContent: { folder: "entities", entities: [] } } },
    ]);
    expect(logged).toContain("a log from the config");
  });
});
