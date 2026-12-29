import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type IEntity, defineEntity, resolveEntity } from "@/entities";
import { silentLogger } from "@/logger";
import { changesOf, planMigration } from "@/migrate/migration";
import { toDefinitions } from "@/pull/definitions";
import { readFoundTables } from "@/pull/read-tables";
import { createDatabase } from "../../core/database";
import { createSchema, serve } from "./harness";

const HOSTILE = `it's "new"\\'; DROP TABLE notes; -- $1 $$ नयाँ\n`;

const NoteEntity = defineEntity({
  key: "notes",
  fields: [
    { key: "title", dbConfig: { type: "varchar" } },
    { key: "body", dbConfig: { type: "text", default: HOSTILE } },
    { key: "stars", dbConfig: { type: "smallint", default: -3 } },
    { key: "score", dbConfig: { type: "float", default: 0.1 } },
    { key: "isDraft", dbConfig: { type: "boolean", default: true } },
    { key: "dueOn", dbConfig: { type: "date", default: "2026-02-28" } },
    { key: "opensAt", dbConfig: { type: "timestamp", default: "2026-02-28T09:30" } },
    { key: "seenAt", dbConfig: { type: "timestamptz", default: "2026-02-28T09:30:00+05:45" } },
    { key: "details", dbConfig: { type: "jsonb", default: { [HOSTILE]: [HOSTILE, null] } } },
  ],
});
const EXPECTED = {
  body: HOSTILE,
  stars: -3,
  score: 0.1,
  is_draft: true,
  due_on: "2026-02-28",
  opens_at: "2026-02-28T09:30:00",
  seen_at: "2026-02-28T03:45:00.000Z",
  details: { [HOSTILE]: [HOSTILE, null] },
};

let schema: Awaited<ReturnType<typeof createSchema>>;
let app: Awaited<ReturnType<typeof serve>>;

beforeAll(async () => {
  schema = await createSchema("-c TimeZone=Asia/Kathmandu");
  app = await serve(schema.pool, { entities: [NoteEntity] });
});
afterAll(async () => {
  await app?.close();
  await schema?.close();
});

const planFor = (entity: IEntity) => planMigration(createDatabase(schema.pool, silentLogger).query, [entity]);
/** The entity with another default for one of its fields. */
const withDefault = (key: string, value: unknown) =>
  resolveEntity({
    ...NoteEntity,
    fields: NoteEntity.fields.map((field) =>
      field.key === key ? { ...field, dbConfig: { ...field.dbConfig, default: value } } : field,
    ),
  });

describe("defaults in Postgres", () => {
  it("are the same from the API, from an import and from the table itself", async () => {
    const { status, body } = await app.post("/api/notes", { title: "API" });
    expect(status).toBe(201);
    expect(body.responseObject).toMatchObject(EXPECTED);

    const response = await fetch(`${app.baseUrl}/api/notes/import`, {
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: "title\nFile\n",
    });
    expect(response.status).toBe(200);
    await schema.pool.query("INSERT INTO notes (title) VALUES ('SQL')");
    const { rows } = (await app.get("/api/notes")).body.responseObject;
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatchObject(EXPECTED);
  });

  it("stay out of an import's changes to records that are there", async () => {
    const created = await app.post("/api/notes", { title: "Old", stars: 5, is_draft: false });
    const { id } = created.body.responseObject;
    const other = "00000000-0000-4000-8000-000000000001";
    const response = await fetch(`${app.baseUrl}/api/notes/import?existing=update`, {
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: `id,title\n${id},Changed\n${other},New\n`,
    });
    expect(((await response.json()) as any).responseObject).toEqual({ created: 1, updated: 1 });
    const read = async (one: string) => (await app.get(`/api/notes/${one}`)).body.responseObject;
    expect(await read(id)).toMatchObject({ title: "Changed", stars: 5, is_draft: false });
    expect(await read(other)).toMatchObject({ title: "New", ...EXPECTED });
  });

  it("need no migration until the definition changes them", async () => {
    expect(changesOf(await planFor(NoteEntity))).toEqual([]);
    const changes = changesOf(await planFor(withDefault("stars", 0)));
    expect(changes.map(({ summary }) => summary)).toEqual([
      "give stars the default 0 in new rows instead of '-3'::integer",
    ]);
  });

  it("are in the definitions that adminx pull writes", async () => {
    const { tables } = await readFoundTables(createDatabase(schema.pool, silentLogger).query);
    const [{ definition }] = toDefinitions(tables).pulled;
    const defaults = definition.fields.map(({ key, dbConfig }) => [key, dbConfig.default]);
    expect(Object.fromEntries(defaults)).toMatchObject({
      body: HOSTILE,
      stars: -3,
      score: 0.1,
      is_draft: true,
      due_on: "2026-02-28",
      opens_at: "2026-02-28T09:30:00",
      details: EXPECTED.details,
    });
    expect(changesOf(await planFor(resolveEntity(definition)))).toEqual([]);
  });
});
