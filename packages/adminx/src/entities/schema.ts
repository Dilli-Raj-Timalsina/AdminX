import { z } from "zod";

import { IDENTIFIER, MAX_IDENTIFIER_LENGTH } from "../core/sql";
import { COLUMN_INPUT_TYPES } from "./resolve";
import type { IDbColumnType, IEntityField } from "./types";

// The format of an entity definition as a Zod schema. findEntityProblems checks definitions against it, and
// entity.schema.json is made from it. The descriptions appear in editors, and in the messages about missing properties.

type InputType = IEntityField<IDbColumnType>["inputOptions"]["type"];

export const COLUMN_TYPES = Object.keys(COLUMN_INPUT_TYPES) as [IDbColumnType, ...IDbColumnType[]];
export const INPUT_TYPES = [...new Set(Object.values(COLUMN_INPUT_TYPES).flat())] as [InputType, ...InputType[]];

/** A complete definition in JSON, which the published schema carries as its example. */
export const EXAMPLE_DEFINITION = {
  key: "tasks",
  dbConfig: { timestamps: true },
  display: { description: "Work to do" },
  fields: [
    {
      key: "title",
      dbConfig: { type: "varchar" },
      inputOptions: { required: true, placeholder: "Write the release notes" },
      saveOptions: { trim: true, maxLength: 120 },
    },
    {
      key: "status",
      dbConfig: { type: "varchar", indexed: true },
      inputOptions: {
        selectOptions: [
          { label: "To do", value: "todo" },
          { label: "Done", value: "done" },
        ],
      },
    },
    { key: "priority", dbConfig: { type: "smallint" }, saveOptions: { min: 1, max: 5 } },
    { key: "dueOn", dbConfig: { type: "date", nullable: true } },
  ],
};

/** Table and column names, and the keys they come from. */
const name = () => z.string().regex(IDENTIFIER).max(MAX_IDENTIFIER_LENGTH);
const text = () => z.string().min(1);
const flag = () => z.boolean();
const length = () => z.int().min(0);
const fn = () => z.custom<(value: any) => any>((value) => typeof value === "function");

const rules = () => ({
  trim: flag().optional().describe("Remove spaces at the start and end of text, before the other rules see it."),
  min: z.number().optional().describe("The lowest value a number column takes."),
  max: z.number().optional().describe("The highest value a number column takes."),
  minLength: length().optional().describe("The fewest characters a text column takes."),
  maxLength: length().optional().describe("The most characters a text column takes."),
  pattern: text()
    .optional()
    .describe(
      'A regular expression that a text column\'s values must match, such as "^[A-Z]{3}-[0-9]+$". It matches anywhere in the value unless it starts with ^ and ends with $.',
    ),
  patternMessage: text()
    .optional()
    .describe('What to tell someone whose value doesn\'t match the pattern, such as "Use a code like ABC-123".'),
  format: z
    .enum(["email", "url"])
    .optional()
    .describe("What a text column's values must be: an email address, or an http or https URL."),
});

const RULES_HELP = "Rules that every create and update must follow, from the API, the MCP tools and the admin panel.";

const fieldShape = () => ({
  key: name().describe(
    'The field\'s name, such as "title" or "dueOn". The column is named after it, in snake_case. The key "id" is the primary key, which AdminX adds as a uuid when no field has it.',
  ),
  dbConfig: z
    .strictObject({
      type: z
        .enum(COLUMN_TYPES)
        .describe(
          "The column's type: varchar for short text (up to 255 characters) and for one of a list of options, text for long text, integer or smallint for whole numbers, float for decimals and money, boolean for yes or no, date, timestamptz for a date and time, jsonb for JSON and for any number of a list of options, uuid for another record's id.",
        ),
      columnName: name().optional().describe("The column's name. Default: the key in snake_case."),
      nullable: flag()
        .optional()
        .describe("Whether the column can be empty. Other columns must be given on create. Default: false."),
      unique: flag().optional().describe("Whether no two rows can have the same value. Default: false."),
      indexed: flag().optional().describe("Add an index, for a column that lists are often filtered by."),
      autoTimestamp: z
        .enum(["create", "update"])
        .optional()
        .describe(
          "The database fills this date or time column in, when the row is created or on every update. The entity's dbConfig.timestamps adds one of each.",
        ),
    })
    .describe('How the field is stored, such as { "type": "varchar" }.'),
  inputOptions: z
    .strictObject({
      type: z
        .enum(INPUT_TYPES)
        .optional()
        .describe("The admin panel's input. Default: the one that suits the column type, or a select with options."),
      label: text().optional().describe("Default: the key in words."),
      placeholder: z.string().optional().describe("Shown in the empty input."),
      helpText: z.string().optional().describe("Shown under the input, in the API docs and to AI agents."),
      required: flag().optional().describe("Refuse empty text, or a multi-select with nothing chosen."),
      readOnly: flag().optional().describe("Show the field in the admin panel without letting it be changed there."),
      hidden: flag()
        .optional()
        .describe("Leave the field out of the admin panel's forms. Its tables and the API still show it."),
      selectOptions: z
        .array(
          z
            .strictObject({
              label: text().describe("What people see."),
              value: text().describe("What is stored."),
            })
            .describe('A choice, such as { "label": "To do", "value": "todo" }.'),
        )
        .optional()
        .describe(
          'The choices, such as [{ "label": "To do", "value": "todo" }]. A varchar column takes one of them, and a jsonb column any number.',
        ),
    })
    .optional()
    .describe("How the admin panel shows the field."),
});

const entityShape = <Field extends z.ZodType>(field: Field) => ({
  $schema: z.string().optional().describe("Where the editor finds this schema. AdminX ignores it."),
  key: name().describe(
    'The entity\'s name, in the plural, such as "tasks" or "blogPosts". The table is named after it, in snake_case, and so are the API path and the MCP tools.',
  ),
  dbConfig: z
    .strictObject({
      tableName: name().optional().describe("The table's name. Default: the key in snake_case."),
      timestamps: flag()
        .optional()
        .describe("Add created_at and updated_at columns, which the database fills in. Default: false."),
      indexes: z
        .array(
          z
            .strictObject({
              fields: z.array(text()).min(1).describe("The keys of the fields it covers, in order."),
              unique: flag()
                .optional()
                .describe("Whether no two rows can have the same values in these fields together. Default: false."),
            })
            .describe('An index, such as { "fields": ["sku", "warehouse"], "unique": true }.'),
        )
        .optional()
        .describe("Indexes that cover several fields. For one field, set indexed or unique in its own dbConfig."),
    })
    .optional()
    .describe("How the entity is stored."),
  display: z
    .strictObject({
      singularName: text().optional().describe('One record\'s name, such as "Task". Default: from the key.'),
      pluralName: text().optional().describe('Several records\' name, such as "Tasks". Default: from the key.'),
      description: z.string().optional().describe("What the entity is for. The API docs and AI agents get it too."),
    })
    .optional()
    .describe("How people and AI agents see the entity."),
  fields: z
    .array(field)
    .describe(
      'The columns of the table, such as [{ "key": "title", "dbConfig": { "type": "varchar" } }]. AdminX adds the id.',
    ),
  relations: z
    .array(
      z.strictObject({
        key: text(),
        type: z.enum(["many-to-one", "one-to-one", "many-to-many", "one-to-many"]),
        targetEntityKey: text(),
        targetFieldKey: text(),
      }),
    )
    .optional()
    .describe(
      "Not implemented yet: AdminX lists relations in the entity viewer and creates nothing for them. Store another record's id in a uuid field instead.",
    ),
});

const FIELD_HELP = 'A field, such as { "key": "title", "dbConfig": { "type": "varchar" } }.';

const buildEntitySchema = () =>
  z.strictObject(
    entityShape(
      z
        .strictObject({
          ...fieldShape(),
          saveOptions: z
            .strictObject({ ...rules(), validate: fn().optional(), transform: fn().optional() })
            .optional()
            .describe(RULES_HELP),
          displayOptions: z.strictObject({ format: fn().optional() }).optional(),
        })
        .describe(FIELD_HELP),
    ),
  );

/** The format without its functions, which JSON can't hold. */
const buildJsonEntitySchema = () =>
  z
    .strictObject(
      entityShape(
        z
          .strictObject({ ...fieldShape(), saveOptions: z.strictObject(rules()).optional().describe(RULES_HELP) })
          .describe(FIELD_HELP),
      ),
    )
    .describe(
      "An AdminX entity: a Postgres table, with a REST API, API docs, MCP tools and admin pages for it. One JSON file holds one entity.",
    );

let entitySchemaOnce: ReturnType<typeof buildEntitySchema> | undefined;

/**
 * The schema of a definition, with the defaults left out or filled in. It's built when it's first used, not when this
 * file is imported: building an object schema makes Zod try `new Function`, which the admin panel's Content Security
 * Policy reports as a violation unless the panel has turned that off first.
 */
export const entitySchema = () => {
  entitySchemaOnce ??= buildEntitySchema();
  return entitySchemaOnce;
};

/** Where the published schema lives, for tools that need an absolute address. */
const SCHEMA_ID =
  "https://raw.githubusercontent.com/Dilli-Raj-Timalsina/AdminX/main/packages/adminx/entity.schema.json";

/** The JSON Schema (2020-12) of a definition in a JSON file: what entity.schema.json holds. */
export const entityJsonSchema = (): Record<string, unknown> => {
  const { $schema, ...schema } = z.toJSONSchema(buildJsonEntitySchema(), { io: "input" });
  return { $schema, $id: SCHEMA_ID, title: "AdminX entity", ...schema, examples: [EXAMPLE_DEFINITION] };
};
