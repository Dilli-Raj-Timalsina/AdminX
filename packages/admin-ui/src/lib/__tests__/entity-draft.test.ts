import { COLUMN_INPUT_TYPES, type IDbColumnType, type IEntity, defineEntity } from "adminxjs/entities";
import { describe, expect, it } from "vitest";

import {
  type EntityDraft,
  THIS_ENTITY,
  checkDraft,
  entityCode,
  exportName,
  inputTypeFor,
  inputTypesFor,
  referTo,
  referToNothing,
} from "@/lib/entity-draft";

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
  ...changes,
});

/** The definition in the copied code. */
const definitionIn = (code: string) =>
  JSON.parse(code.slice(code.indexOf("defineEntity(") + 13, code.lastIndexOf(")")));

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
    const definition = definitionIn(code);
    expect(defineEntity(definition).fields.map(({ key }) => key)).toEqual(["id", "title", "pages", "state", "notes"]);
    expect(definition.fields[3].inputOptions).not.toHaveProperty("selectOptions");
  });

  it("puts defaults in the code as values of their column's type", () => {
    const withDefault = (type: IDbColumnType, text: string, inputOptions: object = {}) => {
      const { dbConfig, ...rest } = field("it", type, { type: COLUMN_INPUT_TYPES[type][0], ...inputOptions });
      return draft({ fields: [{ ...rest, dbConfig: { ...dbConfig, default: text } } as DraftField] });
    };
    const inCode = (entity: EntityDraft) => definitionIn(entityCode(entity)).fields[0].dbConfig;
    for (const [type, text, value] of [
      ["varchar", "new", "new"],
      ["varchar", "5", "5"],
      ["integer", " 5 ", 5],
      ["float", "-0.5", -0.5],
      ["boolean", "true", true],
      ["boolean", "False", false],
      ["date", "2026-01-31", "2026-01-31"],
      ["jsonb", '{"a":[1]}', { a: [1] }],
      ["jsonb", "5", 5],
    ] as Array<[IDbColumnType, string, unknown]>) {
      const entity = withDefault(type, text);
      expect(checkDraft(entity), `${type} ${text}`).toEqual({ errors: {}, general: [], ok: true });
      expect(inCode(entity).default, `${type} ${text}`).toEqual(value);
    }
    expect(inCode(withDefault("varchar", ""))).not.toHaveProperty("default");

    const errorFor = (...args: Parameters<typeof withDefault>) => checkDraft(withDefault(...args)).errors;
    expect(errorFor("integer", "many")).toEqual({
      "field-0-default": 'Must be a number in an integer column, not "many"',
    });
    expect(errorFor("boolean", "maybe")["field-0-default"]).toMatch(/^Must be true or false/);
    expect(errorFor("jsonb", "{a}")["field-0-default"]).toMatch(/^Write the default as JSON/);
    expect(errorFor("varchar", "old", { type: "select", selectOptions: options })["field-0-default"]).toBe(
      '"old" isn\'t one of the options, which are "new", "used"',
    );
  });

  it("leaves the default out of a field that refers to a record", () => {
    const { dbConfig, ...rest } = field("author");
    const author = { ...rest, dbConfig: { ...dbConfig, default: "Ada" } } as DraftField;
    const entity = draft({ fields: [referTo(author, THIS_ENTITY, draft())] });
    expect(definitionIn(entityCode(entity)).fields[0].dbConfig).not.toHaveProperty("default");
  });

  it("marks every input that's still empty", () => {
    const { errors, general, ok } = checkDraft({
      key: "",
      dbConfig: { tableName: "", indexes: [] },
      display: { singularName: "", pluralName: "", description: "" },
      fields: [field("")],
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

  describe("with the entities there are already", () => {
    const people = defineEntity({ key: "people", fields: [{ key: "name", dbConfig: { type: "varchar" } }] });
    const codes = defineEntity({
      key: "codes",
      display: { pluralName: "Codes" },
      fields: [{ key: "id", dbConfig: { type: "varchar" } }],
    });
    const entities = [people, codes];

    it("lets a field refer to one, or to the draft itself", () => {
      const fields = [
        field("title"),
        // Its options are from when it was a select of its own, and aren't in the code.
        referTo(field("author", "varchar", { type: "select", selectOptions: options }), "people", people),
        referTo(field("code", "integer", { type: "number" }), "codes", codes),
        referTo(field("sequelTo"), THIS_ENTITY, draft()),
      ];
      const book = draft({ fields });
      expect(checkDraft(book, entities)).toEqual({ errors: {}, general: [], ok: true });
      const definition = definitionIn(entityCode(book));
      const [, , author, code, sequel] = defineEntity(definition).fields;
      expect(author.dbConfig).toMatchObject({ type: "uuid", references: "people", indexed: true });
      expect(author.inputOptions.type).toBe("select");
      expect(author.inputOptions).not.toHaveProperty("selectOptions");
      expect(code.dbConfig).toMatchObject({ type: "varchar", references: "codes" });
      expect(sequel.dbConfig).toMatchObject({ type: "uuid", references: "books" });
      // The key can still change.
      expect(entityCode({ ...book, key: "novels" })).toContain('"references": "novels"');
    });

    it("keeps a reference's type and input together", () => {
      const author = referTo(field("author"), "people", people);
      expect(inputTypesFor(author)).toEqual(["select", "uuid"]);
      expect(inputTypeFor(author, "integer")).toBe("select");
      const wrong = { ...author, dbConfig: { ...author.dbConfig, type: "integer" as const } };
      expect(checkDraft(draft({ fields: [wrong] }), entities).errors).toEqual({
        "field-0-type": expect.stringMatching(/^Holds the id of a record of "people", which is a uuid, not an integer/),
      });
      const plain = referToNothing({ ...author, dbConfig: { ...author.dbConfig, onDelete: "cascade" } });
      expect(plain.dbConfig).toEqual({ columnName: "author", type: "uuid", indexed: true });
      expect(plain.inputOptions.type).toBe("uuid");
      expect(checkDraft(draft({ fields: [plain] }), entities).ok).toBe(true);
    });

    it("puts what's wrong with a reference on its input", () => {
      const author = referTo(field("author"), "people", people);
      const emptied = { ...author, dbConfig: { ...author.dbConfig, onDelete: "set-null" as const } };
      expect(checkDraft(draft({ fields: [emptied] }), entities).errors).toEqual({
        "field-0-onDelete": "Set-null empties the column, so it needs nullable set to true",
      });
      expect(checkDraft(draft({ fields: [author] })).errors).toEqual({
        "field-0-references": expect.stringMatching(/^There's no entity "people"/),
      });
    });

    it("refuses a key or a table that one of them has", () => {
      expect(checkDraft(draft({ key: "codes" }), entities).errors).toEqual({
        key: "The entity Codes has this key too",
      });
      expect(checkDraft(draft({ dbConfig: { tableName: "people" } }), entities).errors).toEqual({
        tableName: 'The entity People uses the table "people" too',
      });
    });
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
