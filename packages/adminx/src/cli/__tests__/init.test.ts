import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { init } from "../init";

// The project that `npm create adminx` copies, in create-adminx/ at the repository's root.
const CREATE_ADMINX_PROJECT = fileURLToPath(new URL("../../../../../create-adminx/project/", import.meta.url));

let dir: string;
const read = (file: string) => readFileSync(join(dir, file), "utf8");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "adminx-init-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("DATABASE_URL", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("adminx init", () => {
  it("writes a config, an example entity and a DATABASE_URL", () => {
    init(dir, {});
    expect(read("adminx.config.ts")).toContain('import { products } from "./entities/products.js";');
    expect(read("entities/products.ts")).toContain("export const products = defineEntity({");
    expect(read(".env")).toMatch(/^DATABASE_URL=/m);
  });

  it("keeps files that are already there, and a DATABASE_URL already set", () => {
    writeFileSync(join(dir, "adminx.config.ts"), "// mine\n");
    writeFileSync(join(dir, ".env"), 'DATABASE_URL="postgres://localhost/mine"\n');
    init(dir, {});
    expect(read("adminx.config.ts")).toBe("// mine\n");
    expect(read(".env")).toBe('DATABASE_URL="postgres://localhost/mine"\n');
    expect(existsSync(join(dir, "entities/products.ts"))).toBe(true);
  });

  it("writes the same config and entity that create-adminx's project starts with", () => {
    init(dir, {});
    for (const file of ["adminx.config.ts", "entities/products.ts"]) {
      expect(read(file), `create-adminx/project/${file} differs from what adminx init writes`).toBe(
        readFileSync(join(CREATE_ADMINX_PROJECT, file), "utf8"),
      );
    }
  });
});
