import { type IDbColumnType, type IEntity, defineEntity } from "adminxjs/entities";
import { describe, expect, it } from "vitest";

import { type EntityDraft, checkDraft, entityCode, exportName } from "@/lib/entity-draft";

type DraftField = IEntity["fields"][number];

const field = (key: string, type: IDbColumnType = "varchar", inputOptions: object = {}): DraftField =>
  ({
    key,
    dbConfig: { columnName: key, type },
    inputOptions: { type: "text", label: key, placeholder: "", ...inputOptions },
  }) as DraftField;

const draft = (changes: EntityDraft = {}): EntityDraft => ({
  key: "books",
  dbConfig: { tableName: "books", indexes: [] },
  display: { singularName: "Book", pluralName: "Books", description: "" },
  fields: [field("title")],
  relations: [],
  ...changes,
});

const options = [
  { label: "New", value: "new" },
  { label: "Used", value: "used" },
];

describe("checkDraft", () => {
  it("accepts a filled-in draft, and AdminX accepts the code it makes", () => {
    const fields = [
      field("title"),
      field("pages", "integer", { type: "number" }),
      field("state", "varchar", { type: "select", selectOptions: options }),
      // Options left from when it was a select aren't in the code, so they don't matter.
      field("notes", "text", { type: "textarea", selectOptions: [{ label: "", value: "" }] }),
    ];
    const entity = draft({ fields });
    expect(checkDraft(entity)).toEqual({ errors: {}, general: [], ok: true });

    const code = entityCode(entity);
    expect(code).toContain("export const BookEntity = defineEntity(");
    const definition = JSON.parse(code.slice(code.indexOf("defineEntity(") + 13, code.lastIndexOf(")")));
    expect(defineEntity(definition).fields.map(({ key }) => key)).toEqual(["id", "title", "pages", "state", "notes"]);
    expect(definition.fields[3].inputOptions).not.toHaveProperty("selectOptions");
  });

  it("marks every input that's still empty", () => {
    const { errors, general, ok } = checkDraft({
      key: "",
      dbConfig: { tableName: "", indexes: [] },
      display: { singularName: "", pluralName: "", description: "" },
      fields: [field("")],
      relations: [{ key: "", type: "many-to-one", targetEntityKey: "", targetFieldKey: "" }],
    });
    const empty = "Can't be empty";
    expect(errors).toEqual({
      key: empty,
      tableName: empty,
      singularName: empty,
      pluralName: empty,
      "field-0-key": empty,
      "field-0-columnName": empty,
      "field-0-label": empty,
      "relation-0-key": empty,
      "relation-0-targetEntityKey": empty,
      "relation-0-targetFieldKey": empty,
    });
    expect({ general, ok }).toEqual({ general: [], ok: false });
  });

  it("puts the checks AdminX runs at startup on the inputs they're about", () => {
    const { errors } = checkDraft(
      draft({
        key: "my books",
        dbConfig: { tableName: "books;" },
        fields: [field("id", "jsonb", { type: "json" }), field("title"), field("title"), field("pages", "integer")],
      }),
    );
    expect(errors).toEqual({
      key: expect.stringMatching(/^"my books" may use only letters, digits and underscores/),
      tableName: expect.stringMatching(/^"books;" may use only letters, digits and underscores/),
      "field-0-type": expect.stringMatching(/^The id is the primary key, and can be uuid, integer/),
      // Numbered as on the page, where the first field is Field #1.
      "field-2-key": "Field #2 has this key too",
      "field-3-inputType": expect.stringMatching(/^A text input sends text, and an integer column takes a number/),
    });
  });

  it("asks for a singular name that can start the constant's name", () => {
    const named = (singularName: string) =>
      checkDraft(draft({ display: { singularName, pluralName: "Books" } })).errors.singularName;
    expect(named("3D model")).toMatch(/^Start the singular name with a letter/);
    expect(named("Émigré's book")).toBeUndefined();
    expect(exportName("Émigré's book")).toBe("ÉmigréSBookEntity");
  });

  it("explains what's wrong with a select's options", () => {
    const select = (selectOptions?: object[], type: IDbColumnType = "varchar") =>
      checkDraft(draft({ fields: [field("state", type, { type: "select", selectOptions })] })).errors;
    expect(select()).toEqual({ "field-0-selectOptions": "Add at least one option" });
    expect(select([...options, { label: "Old", value: "" }])).toEqual({
      "field-0-selectOptions": "Every option needs a label and a value",
    });
    expect(select([...options, { label: "As new", value: "new" }])).toEqual({
      "field-0-selectOptions": 'Option #1 has the value "new" too',
    });
    expect(select(options, "char")["field-0-selectOptions"]).toMatch(/^"new" doesn't fit in a char column/);
  });

  it("lists what no input is about", () => {
    const dbConfig = { tableName: "books", indexes: [{ fields: ["autor"], unique: true }] };
    expect(checkDraft(draft({ dbConfig }))).toMatchObject({
      errors: {},
      general: [`Entity "books", dbConfig.indexes[0].fields[0]: there's no field "autor"`],
      ok: false,
    });
  });
});
