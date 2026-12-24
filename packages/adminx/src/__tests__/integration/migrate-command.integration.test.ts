import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createSchema, databaseUrl } from "./harness";

const PACKAGE = fileURLToPath(new URL("../../../", import.meta.url));

let dir: string;
let schema: Awaited<ReturnType<typeof createSchema>>;

beforeAll(async () => {
  schema = await createSchema();
  dir = mkdtempSync(join(tmpdir(), "adminx-migrate-"));
  mkdirSync(join(dir, "entities"));
  // Whatever a config leaves running can't keep the command from ending.
  writeFileSync(
    join(dir, "adminx.config.ts"),
    'setInterval(() => {}, 1000);\nexport default { entities: ["./entities"] };\n',
  );
});

afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await schema?.close();
});

/** Makes this the project's only entity. */
const define = (key: string, columns: Record<string, object>) => {
  const fields = Object.entries(columns).map(([name, dbConfig]) => ({ key: name, dbConfig }));
  writeFileSync(join(dir, "entities/entity.json"), JSON.stringify({ key, fields }));
};

/** Runs `adminx migrate` from source. Nobody is at a terminal to answer it. */
const migrate = (...args: string[]) =>
  new Promise<{ code: unknown; stdout: string; stderr: string }>((resolve) => {
    const cli = ["--import", import.meta.resolve("tsx"), join(PACKAGE, "src/cli/index.ts"), "migrate", ...args];
    const env = {
      ...process.env,
      DATABASE_URL: `${databaseUrl}?options=${encodeURIComponent(`-c search_path=${schema.schema}`)}`,
      TSX_TSCONFIG_PATH: join(PACKAGE, "tsconfig.json"),
      NO_COLOR: "1",
    };
    const child = execFile(process.execPath, cli, { cwd: dir, env, timeout: 30_000 }, (error, stdout, stderr) =>
      resolve({ code: error ? error.code : 0, stdout, stderr }),
    );
    child.stdin?.end();
  });

const columnsOf = async (table: string) => {
  const { rows } = await schema.pool.query(
    "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position",
    [table],
  );
  return rows.map(({ name }) => name);
};

// Each run starts Node and compiles the CLI, which can take seconds on a busy computer.
describe("adminx migrate", { timeout: 60_000 }, () => {
  const name = { type: "varchar" };
  const phone = { type: "varchar", nullable: true };

  it("creates a table, and adds a column to it later without losing a row", async () => {
    define("patients", { name });
    expect(await migrate("--yes")).toMatchObject({ code: 0, stdout: expect.stringContaining("Made 1 change on ") });
    await schema.pool.query("INSERT INTO patients (name) VALUES ('Asha'), ('Bibek')");

    define("patients", { name, phone });
    const unanswered = await migrate();
    expect(unanswered.code).toBe(1);
    expect(unanswered.stdout).toMatch(/Add the column phone.*Nothing was changed on .*apply them with --yes\./s);
    expect(await columnsOf("patients")).toEqual(["id", "name"]);

    const sql =
      '-- patients: add the column phone (VARCHAR(255))\nALTER TABLE "patients" ADD COLUMN "phone" VARCHAR(255);\n';
    expect(await migrate("--dry-run")).toEqual({
      code: 0,
      stdout: sql,
      stderr: expect.stringContaining("Nothing was changed on "),
    });
    const file = await migrate("--out", "migrations/1.sql", "--yes");
    expect(file).toMatchObject({ code: 0, stdout: "", stderr: expect.stringContaining("migrations/1.sql") });
    expect(readFileSync(join(dir, "migrations/1.sql"), "utf8")).toBe(sql);
    expect(await columnsOf("patients")).toEqual(["id", "name"]);

    // The SQL does on its own what the command would have done.
    await schema.pool.query(sql);
    expect(await migrate()).toMatchObject({ code: 0, stdout: expect.stringContaining("match the definitions") });
    const { rows } = await schema.pool.query("SELECT name, phone FROM patients ORDER BY name");
    expect(rows).toEqual([
      { name: "Asha", phone: null },
      { name: "Bibek", phone: null },
    ]);
  });

  it("changes nothing when it can't do everything, and says what to do", async () => {
    define("doctors", { name });
    await migrate("--yes");
    await schema.pool.query("INSERT INTO doctors (name) VALUES ('Dipa')");
    define("doctors", { name, ward: name, phone });

    const refused = await migrate("--yes");
    expect(refused).toMatchObject({ code: 1, stdout: "" });
    expect(refused.stderr).toContain("--fill doctors.ward=<value>");
    expect(refused.stderr).toContain("1 change can't be made yet");

    const mistyped = await migrate("--yes", "--fill", "doctors.wrad=A");
    expect(mistyped).toMatchObject({ code: 1, stdout: "" });
    expect(mistyped.stderr).toBe("--fill doctors.wrad=A: the definition has no field wrad. Did you mean ward?\n");
    // Nobody should get more changes than they asked for.
    const limited = await migrate("patients", "--yes", "--fill", "doctors.ward=A");
    expect(limited).toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining('limited to "patients"') });
    expect(await columnsOf("doctors")).toEqual(["id", "name"]);

    expect(await migrate("--yes", "--fill", "doctors.ward=A")).toMatchObject({ code: 0, stderr: "" });
    const { rows } = await schema.pool.query("SELECT name, ward, phone FROM doctors");
    expect(rows).toEqual([{ name: "Dipa", ward: "A", phone: null }]);
  });
});
