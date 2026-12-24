import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EntityDefinitionError } from "@/entities";
import { type EntitySource, loadEntities } from "@/load-entities";
import { ProductEntity } from "./fixtures";

let dir: string;

const write = (file: string, content: unknown) => {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), typeof content === "string" ? content : JSON.stringify(content));
};

const definition = (key: string, type = "varchar") => ({ key, fields: [{ key: "title", dbConfig: { type } }] });

/** The problems in these entities, one a line, as people read them. */
const problems = (...sources: EntitySource[]) => {
  try {
    loadEntities(sources);
    return [];
  } catch (error) {
    if (!(error instanceof EntityDefinitionError)) throw error;
    return error.problems.map(({ where, message }) => `${where}: ${message}`);
  }
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "adminx-entities-"));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("loadEntities", () => {
  it("reads JSON files, and the ones in a folder by name, between other definitions", () => {
    write("notes.json", definition("notes"));
    write("entities/tasks.json", definition("tasks"));
    write("entities/books.json", definition("books"));
    // Not entities of this folder: another kind of file, a hidden one, and one a level down.
    write("entities/products.ts", "export const products = {};");
    write("entities/.draft.json", "{");
    write("entities/archive/old.json", "{");
    const entities = loadEntities(["notes.json", ProductEntity, "./entities", definition("events") as EntitySource]);
    expect(entities.map(({ key }) => key)).toEqual(["notes", "products", "books", "tasks", "events"]);
    expect(loadEntities([join(dir, "entities")])).toHaveLength(2);
  });

  it("fills in the defaults, and drops what's only for the editor", () => {
    // Some editors on Windows save files with a byte order mark.
    write("tasks.json", `\uFEFF${JSON.stringify({ $schema: "./entity.schema.json", ...definition("tasks") })}`);
    const [tasks] = loadEntities(["tasks.json"]);
    expect(tasks).toMatchObject({ dbConfig: { tableName: "tasks" }, display: { singularName: "Task" } });
    expect(tasks.fields.map(({ key }) => key)).toEqual(["id", "title"]);
    expect(tasks).not.toHaveProperty("$schema");
  });

  it("finds the entity that a field refers to, whatever file it's in", () => {
    const comments = {
      key: "comments",
      fields: [{ key: "taskId", dbConfig: { type: "uuid", references: "tasks" } }],
    };
    write("entities/comments.json", comments);
    expect(problems("entities")).toEqual([
      'entities/comments.json, field "taskId", dbConfig.references: there\'s no entity "tasks". The only entity is comments.',
    ]);
    expect(problems("entities", definition("tasks") as EntitySource)).toEqual([]);
    // When a file can't be read, that's the only problem: the entity may well be in it.
    write("entities/tasks.json", "{");
    expect(problems("entities")).toEqual([expect.stringMatching(/^entities\/tasks\.json: isn't valid JSON: /)]);
  });

  it("accepts a folder with no JSON files yet", () => {
    write("entities/products.ts", "export const products = {};");
    expect(loadEntities(["entities"])).toEqual([]);
  });

  it("names the file that each problem is in", () => {
    write("entities/books.json", definition("books", "string"));
    write("entities/tasks.json", definition("tasks"));
    expect(problems(definition("tasks") as EntitySource, "entities")).toEqual([
      'entities/books.json, field "title", dbConfig.type: "string" isn\'t a column type. Did you mean varchar?',
      "entities/tasks.json, key: entities[0] has this key too",
    ]);
    // With the whole path for a file somewhere else.
    vi.spyOn(process, "cwd").mockReturnValue(join(dir, "entities", "archive"));
    expect(problems(join(dir, "entities/books.json"))[0]).toContain(
      `${join(dir, "entities/books.json")}, field "title"`,
    );
  });

  it("lists every file it can't read", () => {
    write("comma.json", '{ "key": "tasks", }');
    write("list.json", [definition("tasks")]);
    write("tasks.ts", "export const tasks = {};");
    expect(problems("comma.json", "list.json", "tasks.ts", "entitys")).toEqual([
      expect.stringMatching(/^comma\.json: isn't valid JSON: /),
      "list.json: holds a list. Put each entity in a file of its own, as an object.",
      "tasks.ts: isn't a JSON file or a folder. Import a definition in TypeScript or JavaScript, and list that.",
      `entitys: there's no file or folder at ${join(dir, "entitys")}`,
    ]);
  });

  it("refuses JSON that isn't an object", () => {
    write("null.json", "null");
    write("text.json", '"tasks"');
    expect(problems("null.json", "text.json")).toEqual([
      expect.stringMatching(/^null\.json: is null/),
      'text.json: must be an object, not the text "tasks"',
    ]);
  });
});
