import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { adminx } from "@/adminx";
import { startServer } from "@/server";
import { formatListenError } from "../listen-error";

const PACKAGE = fileURLToPath(new URL("../../../", import.meta.url));

let dir: string;

const runCli = async (...args: string[]) => {
  const child = spawn(
    process.execPath,
    ["--import", import.meta.resolve("tsx"), join(PACKAGE, "src/cli/index.ts"), ...args],
    {
      cwd: dir,
      env: { ...(process.env as Record<string, string>), TSX_TSCONFIG_PATH: join(PACKAGE, "tsconfig.json") },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const [code] = (await once(child, "exit")) as [number | null];
  return { code, stdout, stderr };
};

const holdPort = async () => {
  const blocker = createServer();
  blocker.listen(0, "127.0.0.1");
  await once(blocker, "listening");
  const { port } = blocker.address() as AddressInfo;
  return {
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        blocker.close((error) => (error ? reject(error) : resolve()));
      }),
  };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "adminx-start-"));
  writeFileSync(
    join(dir, "adminx.config.ts"),
    `export default {
  entities: [{ key: "notes", fields: [{ key: "title", dbConfig: { type: "varchar" } }] }],
  database: { query: async () => ({ rows: [] }) },
  syncTables: false,
  logger: false,
};`,
  );
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("adminx start listen errors", { timeout: 60_000 }, () => {
  it("prints a clear message without a stack trace and exits with 1 when the port is already in use", async () => {
    const taken = await holdPort();
    try {
      const result = await runCli("start", "--host", "127.0.0.1", "--port", String(taken.port));
      const next = taken.port < 65535 ? taken.port + 1 : 8081;
      expect(result.code).toBe(1);
      expect(result.stderr.trim()).toBe(
        `Port ${taken.port} is already in use. Stop what's using it, or choose another with --port ${next} or PORT.`,
      );
      expect(result.stderr).not.toContain("EADDRINUSE");
      expect(result.stderr).not.toContain("    at ");
    } finally {
      await taken.close();
    }
  });

  it("prints a clear message without a stack trace when --host isn't an address of this machine", async () => {
    const result = await runCli("start", "--host", "203.0.113.1", "--port", "0");
    expect(result.code).toBe(1);
    expect(result.stderr.trim()).toBe(
      `Can't listen on "203.0.113.1": it isn't an address of this machine. Check --host or HOST (default: localhost).`,
    );
    expect(result.stderr).not.toContain("EADDRNOTAVAIL");
    expect(result.stderr).not.toContain("    at ");
  });

  it("keeps startServer() rejecting with the original Node listen error", async () => {
    const taken = await holdPort();
    try {
      await expect(
        startServer(
          {
            entities: [{ key: "notes", fields: [{ key: "title", dbConfig: { type: "varchar" } }] }],
            database: { query: async () => ({ rows: [] }) },
            syncTables: false,
            logger: false,
          },
          { host: "127.0.0.1", port: taken.port },
        ),
      ).rejects.toMatchObject({ code: "EADDRINUSE", port: taken.port });
    } finally {
      await taken.close();
    }
  });
});

describe("formatListenError", () => {
  const err = (props: Record<string, unknown>) => Object.assign(new Error("listen failed"), props);

  it("formats EADDRINUSE with the port and next port suggestion", () => {
    expect(formatListenError(err({ code: "EADDRINUSE", port: 8080 }))).toBe(
      "Port 8080 is already in use. Stop what's using it, or choose another with --port 8081 or PORT.",
    );
    expect(formatListenError(err({ code: "EADDRINUSE", port: 65535 }))).toBe(
      "Port 65535 is already in use. Stop what's using it, or choose another with --port 8081 or PORT.",
    );
  });

  it("formats EACCES for privileged and unprivileged ports", () => {
    expect(formatListenError(err({ code: "EACCES", port: 80 }))).toBe(
      "Can't listen on port 80. Ports below 1024 can need extra privileges. Choose a higher port with --port 8080 or PORT.",
    );
    expect(formatListenError(err({ code: "EACCES", port: 8080 }))).toBe(
      "Can't listen on port 8080: permission denied. Choose another port with --port 8081 or PORT.",
    );
  });

  it("formats EADDRNOTAVAIL and ENOTFOUND with the host", () => {
    expect(formatListenError(err({ code: "EADDRNOTAVAIL", address: "203.0.113.1" }))).toBe(
      "Can't listen on \"203.0.113.1\": it isn't an address of this machine. Check --host or HOST (default: localhost).",
    );
    expect(formatListenError(err({ code: "ENOTFOUND", hostname: "bad.invalid" }))).toBe(
      "Can't listen on \"bad.invalid\": it isn't an address of this machine. Check --host or HOST (default: localhost).",
    );
  });

  it("returns undefined for unrelated errors", () => {
    expect(formatListenError(new Error("something else"))).toBeUndefined();
    expect(formatListenError(err({ code: "ECONNREFUSED" }))).toBeUndefined();
  });
});

describe("uneditable required field warnings", { timeout: 60_000 }, () => {
  it("adminx check warns about required hidden and read-only fields and still exits with 0", async () => {
    writeFileSync(
      join(dir, "adminx.config.ts"),
      `export default {
  entities: [{
    key: "tickets",
    fields: [
      { key: "subject", dbConfig: { type: "varchar" } },
      { key: "source", dbConfig: { type: "varchar" }, inputOptions: { hidden: true } },
      { key: "reference", dbConfig: { type: "varchar" }, inputOptions: { readOnly: true } },
    ],
  }],
  database: { query: async () => ({ rows: [] }) },
  syncTables: false,
  logger: false,
};`,
    );
    const result = await runCli("check");
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('tickets, field "source": the create form leaves it out, and the API requires it.');
    expect(result.stdout).toContain(
      'tickets, field "reference": the create form leaves it out, and the API requires it.',
    );
  });

  it("logs warnings at startup via the configured logger", async () => {
    const warnings: string[] = [];
    const handler = adminx({
      entities: [
        {
          key: "tickets",
          fields: [
            { key: "subject", dbConfig: { type: "varchar" } },
            { key: "source", dbConfig: { type: "varchar" }, inputOptions: { hidden: true } },
          ],
        },
      ],
      database: { query: async () => ({ rows: [] }) },
      syncTables: false,
      logger: { info: () => {}, warn: (message) => warnings.push(message), error: () => {} },
    });
    await handler.close();
    expect(warnings).toEqual([
      'tickets, field "source": the create form leaves it out, and the API requires it. Make it nullable, add a default, or let people edit it.',
    ]);
  });
});
