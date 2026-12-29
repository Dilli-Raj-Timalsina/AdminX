import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestApp, listen } from "@/__tests__/helpers";
import { generateTable } from "@/core/table-definition";
import { defineEntity } from "@/entities";
import { describeEntity } from "@/mcp/server";

const TaskEntity = defineEntity({
  key: "tasks",
  fields: [
    { key: "title", dbConfig: { type: "varchar" }, inputOptions: { required: true } },
    {
      key: "status",
      dbConfig: { type: "varchar", default: "todo" },
      inputOptions: {
        selectOptions: [
          { label: "To do", value: "todo" },
          { label: "Done", value: "done" },
        ],
      },
    },
    { key: "isUrgent", dbConfig: { type: "boolean", default: false } },
    { key: "tags", dbConfig: { type: "jsonb", default: ["new"] } },
    { key: "note", dbConfig: { type: "text", nullable: true, default: "It's \\ new" } },
  ],
});
const DEFAULTS = ["todo", false, '["new"]', "It's \\ new"];
const ID = "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";

const query = vi.fn();
let baseUrl: string;
let close: () => Promise<unknown>;

beforeAll(async () => {
  ({ baseUrl, close } = await listen(createTestApp(query, { entities: [TaskEntity] }).app));
});
afterAll(() => close());
beforeEach(() => {
  query.mockReset();
  query.mockResolvedValue({ rows: [{ id: ID, total: "1" }] });
});

const send = async (method: string, path: string, body: unknown) => {
  const isFile = typeof body === "string";
  const response = await fetch(`${baseUrl}/api/tasks${path}`, {
    method,
    headers: { "content-type": isFile ? "text/csv" : "application/json" },
    body: isFile ? body : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any };
};
/** The records that an import sent to the database. */
const imported = () => JSON.parse(query.mock.lastCall?.[1][0]);

describe("defaults", () => {
  it("are in the table, as text that can't end early", () => {
    const sql = generateTable(TaskEntity);
    expect(sql).toContain(`"status" VARCHAR(255) NOT NULL DEFAULT 'todo'`);
    expect(sql).toContain(`"is_urgent" BOOLEAN NOT NULL DEFAULT false`);
    expect(sql).toContain(`"tags" JSONB NOT NULL DEFAULT '["new"]'`);
    expect(sql).toContain(`"note" TEXT DEFAULT E'It''s \\\\ new'`);
  });

  it("fill in what a create leaves out, whether or not the table has them yet", async () => {
    expect((await send("POST", "", { title: "Write" })).status).toBe(201);
    expect(query).toHaveBeenLastCalledWith(
      'INSERT INTO "tasks" ("title", "status", "is_urgent", "tags", "note") VALUES ($1, $2, $3, $4, $5) RETURNING *',
      ["Write", ...DEFAULTS],
    );
  });

  it("don't replace what a create gives, null included", async () => {
    await send("POST", "", { title: "Write", status: "done", is_urgent: true, tags: [], note: null });
    expect(query.mock.lastCall?.[1]).toEqual(["Write", "done", true, "[]", null]);
    // null isn't left out, so a column that can't be empty refuses it.
    expect((await send("POST", "", { title: "Write", status: null })).status).toBe(400);
  });

  it("never touch a record that's there already", async () => {
    await send("PATCH", `/${ID}`, { title: "Rewrite" });
    expect(query).toHaveBeenLastCalledWith('UPDATE "tasks" SET "title" = $1 WHERE "id" = $2 RETURNING *', [
      "Rewrite",
      ID,
    ]);
    expect((await send("PATCH", `/${ID}`, {})).status).toBe(400);
  });

  describe("in an import", () => {
    it("fill in the columns that the file doesn't have", async () => {
      expect((await send("POST", "/import", "title\nWrite\n")).status).toBe(200);
      const [status, is_urgent, , note] = DEFAULTS;
      expect(imported()).toEqual([{ title: "Write", status, is_urgent, tags: ["new"], note }]);
    });

    it("fill in empty cells, unless the column can be empty", async () => {
      await send("POST", "/import", "title,status,is_urgent,tags,note\nWrite,,,,\nRead,done,yes,[],x\n");
      expect(imported()).toEqual([
        { title: "Write", status: "todo", is_urgent: false, tags: ["new"], note: null },
        { title: "Read", status: "done", is_urgent: true, tags: [], note: "x" },
      ]);
    });

    it("are only for the new records of one that updates", async () => {
      await send("POST", "/import?existing=update", `id,title\n${ID},Write\n`);
      const sql = query.mock.lastCall?.[0];
      expect(sql).toContain('SET "title" = "adminx_file"."title" FROM');
      expect(sql).toContain('INSERT INTO "tasks" ("id", "title", "status", "is_urgent", "tags", "note")');
    });
  });

  it("are in the API docs of a create, and not in those of a change", async () => {
    const { paths, components } = (await (await fetch(`${baseUrl}/api-docs/swagger.json`)).json()) as any;
    const schemaOf = (operation: any) => {
      const { schema } = operation.requestBody.content["application/json"];
      return schema.$ref ? components.schemas[schema.$ref.split("/").at(-1)] : schema;
    };
    const create = schemaOf(paths["/api/tasks"].post);
    expect(create.required).toEqual(["title"]);
    expect(create.properties.status).toMatchObject({ enum: ["todo", "done"], default: "todo" });
    expect(create.properties.is_urgent.default).toBe(false);
    expect(create.properties.tags.default).toEqual(["new"]);
    expect(JSON.stringify(schemaOf(paths["/api/tasks/{id}"].patch))).not.toContain('"default"');
  });

  it("are told to AI agents", async () => {
    const { fields } = describeEntity(TaskEntity, { apiPath: "/api", entities: [TaskEntity] });
    expect(fields.find(({ column }) => column === "status")).toMatchObject({
      requiredOnCreate: false,
      nullable: false,
      default: "todo",
    });
    expect(fields.find(({ column }) => column === "title")).not.toHaveProperty("default");
    const text = await (await fetch(`${baseUrl}/llms.txt`)).text();
    expect(text).toMatch(/\| `is_urgent` \| Is urgent \| boolean \| optional \| .* \| `false` by default \|/);
  });
});
