import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadConfig } from "../load";
import { CliError } from "../output";

let dir: string;

const write = (file: string, content: string) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), content);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "adminx-config-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// Each test compiles a config with jiti, which can take seconds on a busy computer.
describe("loadConfig", { timeout: 30_000 }, () => {
  it("makes the entities' paths relative to the config file, wherever the command runs", async () => {
    const notes = '{ key: "notes", fields: [] }';
    write("app/adminx.config.ts", `export default { entities: ["./entities", ${notes}, "/srv/tasks.json"] };`);
    const { config } = await loadConfig(dir, "app/adminx.config.ts");
    expect(config.entities).toEqual([join(dir, "app/entities"), { key: "notes", fields: [] }, "/srv/tasks.json"]);
  });

  it("shows what's wrong with a definition, and not where the code threw it", async () => {
    write(
      "entities/tasks.ts",
      `import { defineEntity } from "adminxjs";
export const tasks = defineEntity({ key: "tasks", fields: [{ key: "title", dbConfig: { type: "string" } }] });`,
    );
    write("adminx.config.ts", 'import { tasks } from "./entities/tasks.js";\nexport default { entities: [tasks] };');
    const error = await loadConfig(dir).catch((thrown) => thrown);
    expect(error).toBeInstanceOf(CliError);
    expect(error.message).toBe(
      'Entity "tasks", field "title", dbConfig.type: "string" isn\'t a column type. Did you mean varchar?',
    );
  });

  it("shows where any other error is from", async () => {
    write("adminx.config.ts", 'throw new Error("Set SHOP_REGION first");');
    const error = await loadConfig(dir).catch((thrown) => thrown);
    expect(error).toBeInstanceOf(CliError);
    expect(error.message).toMatch(/^Could not load adminx\.config\.ts:\nError: Set SHOP_REGION first\n\s+at /);
  });
});
