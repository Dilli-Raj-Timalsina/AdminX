import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import { formatJson, schemaPathFrom } from "../json";

describe("formatJson", () => {
  it("puts a field on one line when it fits, and each field on its own", () => {
    const definition = {
      key: "tasks",
      dbConfig: { timestamps: true },
      fields: [
        { key: "title", dbConfig: { type: "varchar" } },
        {
          key: "status",
          dbConfig: { type: "varchar", indexed: true },
          inputOptions: { selectOptions: [{ label: "To do", value: "todo" }] },
        },
      ],
      relations: [],
    };
    expect(formatJson(definition)).toBe(`{
  "key": "tasks",
  "dbConfig": { "timestamps": true },
  "fields": [
    { "key": "title", "dbConfig": { "type": "varchar" } },
    {
      "key": "status",
      "dbConfig": { "type": "varchar", "indexed": true },
      "inputOptions": {
        "selectOptions": [
          { "label": "To do", "value": "todo" }
        ]
      }
    }
  ],
  "relations": []
}`);
  });

  it("breaks what's too long for a line", () => {
    const field = { key: "summary", inputOptions: { helpText: "a".repeat(60), placeholder: "b".repeat(20) } };
    const lines = formatJson(field).split("\n");
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => line.length <= 100)).toBe(true);
  });

  it("keeps every value as it was", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => JSON.stringify(JSON.parse(formatJson(value))) === JSON.stringify(value)),
    );
  });
});

describe("schemaPathFrom", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("finds the installed schema, from the folder that the definitions are in", () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "adminx-schema-")));
    const folder = join(dir, "apps/admin/entities");
    mkdirSync(folder, { recursive: true });
    expect(schemaPathFrom(folder)).toBeUndefined();
    mkdirSync(join(dir, "node_modules/adminxjs"), { recursive: true });
    writeFileSync(join(dir, "node_modules/adminxjs/entity.schema.json"), "{}");
    expect(schemaPathFrom(folder)).toBe("../../../node_modules/adminxjs/entity.schema.json");
  });
});
