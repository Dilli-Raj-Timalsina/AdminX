import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { type StdioServerHandle, serveStdio } from "@modelcontextprotocol/server/stdio";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AdminxConfig } from "@/config";
import { ProductEntity } from "../../__tests__/fixtures";
import { createBuilderServer } from "../server";

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;
type Answer = { action: "accept" | "decline" | "cancel" };

const PROTOCOLS = ["2025", "2026-07-28"] as const;

let dir: string;
let config: AdminxConfig;
let client: Client | undefined;
let served: StdioServerHandle | undefined;

const write = (file: string, content: unknown) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), typeof content === "string" ? content : JSON.stringify(content));
};
const read = (file: string) => readFileSync(join(dir, file), "utf8");
const files = () => readdirSync(join(dir, "entities")).sort();

/** Connects a client that answers AdminX's question with `answer`, or can't be asked when there's none. */
const connect = async ({
  answer,
  approve,
  protocol = "2025",
}: { answer?: () => Answer | Promise<Answer>; approve?: boolean; protocol?: (typeof PROTOCOLS)[number] } = {}) => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  served = serveStdio(
    () =>
      createBuilderServer({
        load: async () => ({ config: { ...config }, path: join(dir, "adminx.config.ts") }),
        approve,
      }),
    { transport: serverSide },
  );
  const connected = new Client(
    { name: "builder-test", version: "1.0.0" },
    {
      capabilities: answer ? { elicitation: { form: {} } } : {},
      ...(protocol === "2025" ? {} : { versionNegotiation: { mode: { pin: protocol } } }),
    },
  );
  client = connected;
  const questions: string[] = [];
  if (answer) {
    connected.setRequestHandler("elicitation/create", async ({ params }) => {
      questions.push(params.message);
      const { action } = await answer();
      return action === "accept" ? { action, content: {} } : { action };
    });
  }
  await connected.connect(clientSide);
  return {
    questions,
    /** Calls a tool that should work. */
    call: async (name: string, args: Record<string, unknown> = {}) => {
      const result = await connected.callTool({ name, arguments: args });
      expect(result.isError, textOf(result)).toBeFalsy();
      return result.structuredContent as any;
    },
    /** Calls a tool that should refuse, and returns what it says. */
    refusal: async (name: string, args: Record<string, unknown> = {}) => {
      const result = await connected.callTool({ name, arguments: args });
      expect(result.isError).toBe(true);
      return textOf(result);
    },
  };
};
const textOf = (result: ToolResult) => (result.content as Array<{ text: string }>)[0].text;

const patients = {
  key: "patients",
  dbConfig: { timestamps: true },
  fields: [
    { key: "name", dbConfig: { type: "varchar" }, inputOptions: { required: true }, saveOptions: { trim: true } },
    { key: "bornOn", dbConfig: { type: "date", nullable: true } },
  ],
};
const doctors = { key: "doctors", fields: [{ key: "name", dbConfig: { type: "varchar", indexed: true } }] };
const visits = {
  key: "visits",
  fields: [
    { key: "patientId", dbConfig: { type: "uuid", references: "patients", onDelete: "cascade" } },
    { key: "doctorId", dbConfig: { type: "uuid", references: "doctors" } },
    { key: "day", dbConfig: { type: "date" } },
  ],
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "adminx-builder-"));
  mkdirSync(join(dir, "entities"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  config = { entities: [ProductEntity, join(dir, "entities")] };
});

afterEach(async () => {
  await client?.close();
  await served?.close();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe.each(PROTOCOLS)("adminx mcp, %s protocol", (protocol) => {
  it("offers the same few tools, whatever the project has", async () => {
    await connect({ protocol });
    const { tools } = (await client?.listTools()) ?? { tools: [] };
    expect(tools.map(({ name }) => name)).toEqual([
      "describe_project",
      "get_entity",
      "preview_entities",
      "apply_preview",
    ]);
    const { items } = (tools[2].inputSchema.properties as any).entities;
    expect(items.properties.fields.items.properties.dbConfig.properties.type.enum).toContain("varchar");
    expect(client?.getInstructions()).toContain("preview_entities");
  });

  it("previews entities, asks the person, and writes what they approve", async () => {
    const { call, questions } = await connect({ protocol, answer: () => ({ action: "accept" }) });

    const preview = await call("preview_entities", { entities: [patients, doctors] });
    expect(preview.entities[0]).toMatchObject({
      name: "Patient",
      action: "create",
      file: "entities/patients.json",
      table: "patients",
      restPath: "/api/patients",
      adminPage: "/admin/patients/list",
    });
    expect(preview.entities[0].sql).toContain('CREATE TABLE IF NOT EXISTS "patients"');
    expect(preview.entities[1].sql).toContain('CREATE INDEX IF NOT EXISTS "idx_doctors_name"');
    expect(preview.entities[1].tools).toContain("doctors_create");
    expect(files()).toEqual([]);

    const { written } = await call("apply_preview", { preview: preview.preview });
    expect(written).toEqual(["entities/patients.json", "entities/doctors.json"]);
    expect(questions).toEqual([
      `- Create entities/patients.json, table "patients": id, name, born_on, created_at, updated_at.
- Create entities/doctors.json, table "doctors": id, name.`,
    ]);
    expect(JSON.parse(read("entities/patients.json"))).toEqual(patients);
    expect(await call("describe_project")).toMatchObject({
      entities: [{ key: "products", definedIn: "code" }, { key: "doctors" }, { key: "patients" }],
    });
  });

  it.each([
    ["decline", "the person declined"],
    ["cancel", "closed the question without an answer"],
  ] as const)("writes nothing when the person answers with %s", async (action, message) => {
    const { call, refusal } = await connect({ protocol, answer: () => ({ action }) });
    const { preview } = await call("preview_entities", { entities: [patients] });
    expect(await refusal("apply_preview", { preview })).toContain(message);
    expect(files()).toEqual([]);
  });

  it("writes nothing when the client can't ask, unless the person started it with --yes", async () => {
    const asking = await connect({ protocol });
    const first = await asking.call("preview_entities", { entities: [patients] });
    expect(await asking.refusal("apply_preview", { preview: first.preview })).toContain('"--yes"');
    expect(files()).toEqual([]);
    await client?.close();

    const { call } = await connect({ protocol, approve: true });
    const { preview } = await call("preview_entities", { entities: [patients] });
    await call("apply_preview", { preview });
    expect(files()).toEqual(["patients.json"]);
  });
});

describe("apply_preview", () => {
  it("refuses a preview it didn't make, or that was applied already", async () => {
    const { call, refusal } = await connect({ approve: true });
    expect(await refusal("apply_preview", { preview: "0123456789ab" })).toContain("There's no preview");
    const { preview } = await call("preview_entities", { entities: [patients] });
    await call("apply_preview", { preview });
    expect(await refusal("apply_preview", { preview })).toContain("There's no preview");
  });

  it("writes nothing when the project changes while the person is reading", async () => {
    const theirs = JSON.stringify({ ...patients, display: { description: "Written by hand" } });
    const { call, refusal } = await connect({
      answer: () => {
        write("entities/patients.json", theirs);
        return { action: "accept" };
      },
    });
    const { preview } = await call("preview_entities", { entities: [patients] });
    expect(await refusal("apply_preview", { preview })).toContain("the project has changed since this preview");
    expect(read("entities/patients.json")).toBe(theirs);
  });
});

describe("apply_preview's next step", () => {
  it.each([
    [{}, "it restarts by itself and creates the tables that are missing", "at /mcp,"],
    [
      { syncTables: false, mcp: { path: "/agents" } },
      "`npx adminx migrate --dry-run` prints the SQL for that",
      "at /agents,",
    ],
  ])("fits a config with %j", async (options, tables, tools) => {
    config = { ...config, ...options };
    const { call } = await connect({ approve: true });
    const { preview } = await call("preview_entities", { entities: [patients] });
    const { next } = await call("apply_preview", { preview });
    expect(next).toContain(tables);
    expect(next).toContain(tools);
  });
});

describe("preview_entities", () => {
  it("lists every problem, with the place in the call, and writes nothing", async () => {
    const { refusal } = await connect({ approve: true });
    const text = await refusal("preview_entities", {
      entities: [doctors, { name: "patients", fields: [{ key: "name", dbConfig: { type: "string" } }] }],
    });
    expect(text).toBe(`Nothing was previewed, because of 2 problems:
- entities[1], name: unknown property. Did you mean "key"?
- entities[1], field "name", dbConfig.type: "string" isn't a column type. Did you mean varchar?`);
  });

  it("refuses an entity that the project has in code, and a table it uses", async () => {
    const { refusal } = await connect();
    expect(await refusal("preview_entities", { entities: [{ ...doctors, key: "products" }] })).toContain(
      `"products": defined in the project's code`,
    );
    const sameTable = { ...doctors, dbConfig: { tableName: "products" } };
    expect(await refusal("preview_entities", { entities: [sameTable] })).toContain(
      `entities[0], dbConfig.tableName: Entity "products" in the project's code uses the table "products" too`,
    );
  });

  it("reports mistakes elsewhere in the project, and lets a definition replace a broken one", async () => {
    write("entities/doctors.json", "{ broken");
    write("entities/visits.json", { key: "visits", fields: [{ key: "on", dbConfig: { type: "day" } }] });
    const { call, refusal } = await connect({ approve: true });
    expect((await call("describe_project")).problems).toEqual([
      expect.stringMatching(/^entities\/doctors\.json: isn't valid JSON/),
      expect.stringMatching(/^entities\/visits\.json, field "on", dbConfig\.type: "day" isn't a column type/),
    ]);
    expect(await refusal("preview_entities", { entities: [patients] })).toContain("entities/visits.json");

    write("entities/visits.json", { key: "visits", fields: [{ key: "day", dbConfig: { type: "date" } }] });
    expect(await refusal("preview_entities", { entities: [patients] })).toContain("entities/doctors.json: isn't valid");
    const { entities, preview } = await call("preview_entities", { entities: [doctors] });
    expect(entities[0]).toMatchObject({ action: "change", file: "entities/doctors.json" });
    await call("apply_preview", { preview });
    expect(JSON.parse(read("entities/doctors.json"))).toEqual(doctors);
  });

  it("says what a change does to the table, and how to migrate one that exists", async () => {
    write("entities/people.json", { $schema: "../schema.json", ...patients });
    const { call, questions } = await connect({ answer: () => ({ action: "accept" }) });
    const { definition } = await call("get_entity", { key: "patients" });
    const [name, bornOn] = definition.fields;
    const changed = {
      ...definition,
      fields: [
        { ...name, saveOptions: { trim: true, maxLength: 80 } },
        { ...bornOn, dbConfig: { type: "date" } },
        { key: "phone", dbConfig: { type: "varchar", nullable: true } },
      ],
    };
    const migrate =
      "run `npx adminx migrate --dry-run`, show the person what it would change, and run `npx adminx migrate --yes` once they agree";
    const { entities, warnings, preview } = await call("preview_entities", { entities: [changed] });
    expect(entities[0]).toMatchObject({
      action: "change",
      file: "entities/people.json",
      differences: [
        "changes the column born_on from DATE to DATE NOT NULL",
        "adds the column phone (VARCHAR(255))",
        "changes the rules, names or inputs of name",
      ],
    });
    // The table's SQL as a whole is only of use for a new one.
    expect(entities[0]).not.toHaveProperty("sql");
    expect(warnings[0]).toContain(`That may go for "patients". After you apply this, ${migrate}.`);
    const { next } = await call("apply_preview", { preview });
    expect(next).toContain(`Also change the tables that exist: ${migrate}.`);
    expect(questions[0]).toContain("A table that already exists stays as it is until you or the agent run");
    expect(JSON.parse(read("entities/people.json"))).toEqual(changed);

    const withoutPhone = await call("preview_entities", {
      entities: [{ ...changed, fields: changed.fields.slice(0, 2) }],
    });
    expect(withoutPhone.entities[0].differences).toEqual([
      "no longer has the column phone, which stays in the database with its values",
    ]);
  });

  it("has nothing to apply when the project has the definition already", async () => {
    write("entities/patients.json", patients);
    const { call, refusal } = await connect({ approve: true });
    const { entities, preview, next } = await call("preview_entities", { entities: [patients] });
    expect(entities[0].action).toBe("none");
    expect(next).toContain("nothing to apply");
    expect(await refusal("apply_preview", { preview })).toContain("There's no preview");
  });

  it("adds entities that refer to each other and to those the project has, in any order", async () => {
    write("entities/doctors.json", doctors);
    const { call, questions } = await connect({ answer: () => ({ action: "accept" }) });
    const { entities, preview } = await call("preview_entities", { entities: [visits, patients] });
    expect(entities[0].sql).toContain('"patient_id" UUID NOT NULL REFERENCES "patients" ("id") ON DELETE CASCADE');
    expect(entities[0].sql).toContain('"doctor_id" UUID NOT NULL REFERENCES "doctors" ("id"),');
    expect(entities[0].sql).toContain('CREATE INDEX IF NOT EXISTS "idx_visits_patient_id"');

    await call("apply_preview", { preview });
    expect(questions[0]).toContain(
      'table "visits": id, patient_id → patients (deleted together), doctor_id → doctors, day.',
    );
    expect((await call("describe_project")).entities[3]).toMatchObject({
      key: "visits",
      columns: {
        id: "uuid",
        patient_id: "uuid references patients",
        doctor_id: "uuid references doctors",
        day: "date",
      },
    });
  });

  it("says which entity is missing when one refers to it, unless a file can't be read", async () => {
    write("entities/doctors.json", doctors);
    const { refusal } = await connect();
    expect(await refusal("preview_entities", { entities: [visits] })).toBe(
      `Nothing was previewed, because of a problem:
- entities[0], field "patientId", dbConfig.references: there's no entity "patients". The entities are products, doctors, visits.`,
    );
    // It may be in that file, so the file is the only thing to put right.
    write("entities/patients.json", "{ broken");
    const text = await refusal("preview_entities", { entities: [visits] });
    expect(text).toContain("entities/patients.json: isn't valid JSON");
    expect(text).not.toContain("there's no entity");
  });

  it("says when a change makes a column refer to another entity, or stop", async () => {
    write("entities/doctors.json", doctors);
    write("entities/patients.json", patients);
    write("entities/visits.json", visits);
    const { call } = await connect();
    const [patientId, doctorId, day] = visits.fields;
    const { entities } = await call("preview_entities", {
      entities: [
        {
          ...visits,
          fields: [
            { ...patientId, dbConfig: { type: "uuid", indexed: true } },
            { ...doctorId, dbConfig: { ...doctorId.dbConfig, nullable: true, onDelete: "set-null" } },
            day,
          ],
        },
      ],
    });
    expect(entities[0].differences).toEqual([
      'changes the column patient_id from UUID NOT NULL REFERENCES "patients" ("id") ON DELETE CASCADE to UUID NOT NULL',
      'changes the column doctor_id from UUID NOT NULL REFERENCES "doctors" ("id") to UUID REFERENCES "doctors" ("id") ON DELETE SET NULL',
    ]);
  });

  it("doesn't replace a file that holds another entity", async () => {
    write("entities/doctors.json", { ...doctors, key: "surgeons" });
    const { refusal } = await connect({ approve: true });
    expect(await refusal("preview_entities", { entities: [doctors] })).toContain(
      'entities/doctors.json: holds another entity, "surgeons"',
    );
  });

  it("needs a folder in the config for a new entity, and not to change one that's listed by its file", async () => {
    write("doctors.json", doctors);
    config = { entities: [ProductEntity, join(dir, "doctors.json")] };
    const { call, refusal } = await connect({ approve: true });
    expect(await refusal("preview_entities", { entities: [patients] })).toContain('add "./entities" to its entities');
    const { entities } = await call("preview_entities", { entities: [{ ...doctors, dbConfig: { timestamps: true } }] });
    expect(entities[0]).toMatchObject({ action: "change", file: "doctors.json" });
  });

  it("leaves out the parts that the config turns off", async () => {
    config = { ...config, admin: false, mcp: false, api: { path: "/v1" } };
    const { call } = await connect();
    const { entities } = await call("preview_entities", { entities: [patients] });
    expect(entities[0]).toMatchObject({ restPath: "/v1/patients" });
    expect(entities[0]).not.toHaveProperty("adminPage");
    expect(entities[0]).not.toHaveProperty("tools");
  });

  it("warns in preview when a required field is hidden or read-only", async () => {
    const tickets = {
      key: "tickets",
      fields: [
        { key: "subject", dbConfig: { type: "varchar" } },
        { key: "source", dbConfig: { type: "varchar" }, inputOptions: { hidden: true } },
        { key: "reference", dbConfig: { type: "varchar" }, inputOptions: { readOnly: true } },
      ],
    };
    const { call } = await connect();
    const result = await call("preview_entities", { entities: [tickets] });
    expect(result.warnings).toEqual([
      'tickets, field "source": the create form leaves it out, and the API requires it. Make it nullable, add a default, or let people edit it.',
      'tickets, field "reference": the create form leaves it out, and the API requires it. Make it nullable, add a default, or let people edit it.',
    ]);
  });
});

describe("get_entity", () => {
  it("returns a definition from code as something to read, and names the entities when there's no match", async () => {
    write("entities/doctors.json", doctors);
    const { call, refusal } = await connect();
    expect(await call("get_entity", { key: "products" })).toMatchObject({
      definedIn: "code",
      note: expect.stringContaining("can't change it"),
      definition: { key: "products" },
    });
    expect(await refusal("get_entity", { key: "doctor" })).toBe(
      `There's no entity "doctor". The entities are products, doctors.`,
    );
  });
});
