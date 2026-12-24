import {
  COLUMN_INPUT_TYPES,
  type EntityProblem,
  type IDbColumnType,
  type IEntity,
  type IEntityField,
  findEntityProblems,
} from "adminxjs/entities";

/** An entity as the designer edits it: complete except for the parts still to fill in. */
export type EntityDraft = Partial<IEntity>;
type DraftField = IEntityField<IDbColumnType>;
export type InputType = DraftField["inputOptions"]["type"];

/** The column types in the designer's menu, in its order, with their names there. */
export const COLUMN_TYPE_LABELS: Record<IDbColumnType, string> = {
  boolean: "Boolean",
  char: "Char (1 character)",
  varchar: "Varchar (up to 255 characters)",
  text: "Text (any length)",
  smallint: "Smallint",
  integer: "Integer",
  float: "Float",
  date: "Date",
  timestamp: "Timestamp",
  timestamptz: "Timestamp with time zone",
  uuid: "UUID",
  jsonb: "JSONB",
};

export const INPUT_TYPE_LABELS: Record<InputType, string> = {
  text: "Text",
  textarea: "Textarea",
  checkbox: "Checkbox",
  select: "Select",
  "multi-select": "Multi-Select",
  number: "Number",
  date: "Date",
  json: "JSON",
  uuid: "UUID",
};

const takesOptions = (type: InputType) => type === "select" || type === "multi-select";

/**
 * The input a field gets when its column type changes: its current one if the new type takes it, then a select or
 * multi-select if the field has options and the type offers one, then the type's default.
 */
export const inputTypeFor = (field: DraftField, type: IDbColumnType): InputType => {
  const allowed = COLUMN_INPUT_TYPES[type];
  if (allowed.includes(field.inputOptions.type)) return field.inputOptions.type;
  if (field.inputOptions.selectOptions?.length) return allowed.find(takesOptions) ?? allowed[0];
  return allowed[0];
};

/** "Blog post" → "BlogPostEntity": the exported constant's name, from the singular name's words. */
export const exportName = (singularName: string) => {
  const words = singularName
    .normalize("NFC")
    .split(/[^\p{L}\p{Nd}]+/u)
    .filter(Boolean);
  return `${words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("")}Entity`;
};

/** The draft as the copied code has it: options only on the inputs that use them. */
export const cleanDraft = (entity: EntityDraft): EntityDraft => ({
  ...entity,
  fields: entity.fields?.map((field) => {
    if (takesOptions(field.inputOptions.type) || !("selectOptions" in field.inputOptions)) return field;
    const { selectOptions, ...inputOptions } = field.inputOptions;
    return { ...field, inputOptions } as DraftField;
  }),
});

/** The code to save as a file, such as entities/products.ts, and add to the `entities` of adminx.config.ts. */
export const entityCode = (entity: EntityDraft) => `import { defineEntity } from "adminxjs";

export const ${exportName(entity.display?.singularName ?? "")} = defineEntity(${JSON.stringify(cleanDraft(entity), null, 2)});
`;

/** The designer's input for each place in a definition. The ids of a field's inputs start with "field-0-", and so on. */
const INPUT_IDS: Record<string, string> = {
  key: "key",
  "dbConfig.tableName": "tableName",
  "display.singularName": "singularName",
  "display.pluralName": "pluralName",
  "fields.key": "key",
  "fields.dbConfig.columnName": "columnName",
  "fields.dbConfig.type": "type",
  "fields.inputOptions.type": "inputType",
  "fields.inputOptions.label": "label",
  "fields.inputOptions.selectOptions": "selectOptions",
  "relations.key": "key",
  "relations.targetEntityKey": "targetEntityKey",
  "relations.targetFieldKey": "targetFieldKey",
};

const inputIdOf = (path: EntityProblem["path"]): string | undefined => {
  const [list, index] = path;
  const names = path.filter((part) => typeof part === "string");
  const id = INPUT_IDS[names.slice(0, 3).join(".")];
  return id && typeof index === "number" ? `${list === "fields" ? "field" : "relation"}-${index}-${id}` : id;
};

/** A problem as a sentence under an input, with the numbers that fields and options have on the page. */
const toSentence = (message: string) => {
  const numbered = message.replace(
    /\b(fields|selectOptions)\[(\d+)\]/g,
    (_, list, index) => `${list === "fields" ? "Field" : "Option"} #${Number(index) + 1}`,
  );
  return numbered.charAt(0).toUpperCase() + numbered.slice(1);
};

/**
 * What's wrong with a draft: messages by the id of the input to fix ("key", "field-0-columnName", ...), and `general`
 * for the rest. The draft gets the same checks AdminX runs when it starts, so code that passes here is code AdminX
 * accepts. The designer adds a rule for the constant's name, and its own words for options that aren't filled in yet.
 */
export const checkDraft = (entity: EntityDraft) => {
  const errors: Record<string, string> = {};
  const general: string[] = [];
  const add = (id: string, message: string) => {
    if (!(id in errors)) errors[id] = message;
  };

  const singularName = entity.display?.singularName;
  if (singularName && !/^[^\p{L}\p{Nd}]*\p{L}/u.test(singularName.normalize("NFC"))) {
    add(
      "singularName",
      "Start the singular name with a letter: it also names the code's constant, such as BlogPostEntity",
    );
  }
  entity.fields?.forEach(({ inputOptions }, index) => {
    if (!takesOptions(inputOptions.type)) return;
    const options = inputOptions.selectOptions ?? [];
    if (!options.length) add(`field-${index}-selectOptions`, "Add at least one option");
    else if (options.some((option) => !option.label || !option.value)) {
      add(`field-${index}-selectOptions`, "Every option needs a label and a value");
    }
  });

  for (const { path, message, where } of findEntityProblems([cleanDraft(entity)])) {
    const id = inputIdOf(path);
    if (id) add(id, toSentence(message));
    else general.push(`${where}: ${message}`);
  }

  return { errors, general, ok: Object.keys(errors).length === 0 && general.length === 0 };
};
