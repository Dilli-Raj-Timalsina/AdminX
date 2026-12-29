import {
  COLUMN_INPUT_TYPES,
  type EntityProblem,
  type IDbColumnType,
  type IEntity,
  type IEntityField,
  INTEGER_RANGES,
  type OnDelete,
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

/** What happens to a record when the one that a field refers to is deleted, as the designer's menu says it. */
export const ON_DELETE_LABELS: Record<OnDelete, string> = {
  restrict: "Keep it: it can't be deleted while this refers to it",
  cascade: "Delete this record too",
  "set-null": "Keep this record, and empty this field",
};

/** Stands for the draft's own key in a field that refers to the same entity, because the key can still change. */
export const THIS_ENTITY = "(this entity)";

/** Whether the field's choices are the ones in its `selectOptions`. With a reference, they're records. */
const takesOptions = ({ dbConfig, inputOptions: { type } }: DraftField) =>
  !dbConfig.references && (type === "select" || type === "multi-select");

/** A default that the designer's input holds isn't JSON, for a column that takes JSON. */
const isBrokenJson = ({ dbConfig: { type, default: text } }: DraftField) => {
  if (type !== "jsonb" || typeof text !== "string" || !text.trim()) return false;
  try {
    JSON.parse(text);
    return false;
  } catch {
    return true;
  }
};

/**
 * The value that the text in the Default input stands for, by the column's type. Text that isn't one stays as it is, for
 * the checks to refuse. Undefined when the input is empty, or when the field can't have a default.
 */
const defaultOf = (field: DraftField): unknown => {
  const { type, references, default: text } = field.dbConfig;
  if (references || typeof text !== "string" || !text.trim()) return undefined;
  if (type === "boolean") return { true: true, false: false }[text.trim().toLowerCase()] ?? text;
  if (type === "float" || INTEGER_RANGES[type]) return Number.isFinite(Number(text)) ? Number(text) : text;
  return type === "jsonb" && !isBrokenJson(field) ? JSON.parse(text) : text;
};

const idTypeOf = ({ fields = [] }: EntityDraft): IDbColumnType =>
  fields.find(({ key }) => key === "id")?.dbConfig.type ?? "uuid";

/** The field as one that refers to an entity: its column holds that entity's ids, and its input picks a record. */
export const referTo = (field: DraftField, key: string, target: EntityDraft): DraftField => ({
  ...field,
  // An index is what AdminX adds by default, so the designer's checkbox says so.
  dbConfig: { ...field.dbConfig, type: idTypeOf(target), references: key, indexed: true },
  inputOptions: { ...field.inputOptions, type: "select" },
});

/** The field as one that holds a value of its own again. */
export const referToNothing = (field: DraftField): DraftField => {
  const { references, onDelete, ...dbConfig } = field.dbConfig;
  return { ...field, dbConfig, inputOptions: { ...field.inputOptions, type: COLUMN_INPUT_TYPES[dbConfig.type][0] } };
};

/** The inputs that can edit the field's column. One that refers to an entity can have a record picker, a select. */
export const inputTypesFor = ({ dbConfig }: DraftField): InputType[] => [
  ...new Set<InputType>([...(dbConfig.references ? (["select"] as const) : []), ...COLUMN_INPUT_TYPES[dbConfig.type]]),
];

/**
 * The input a field gets when its column type changes: its current one if the new type takes it, then a select or
 * multi-select if the field has options and the type offers one, then the type's default.
 */
export const inputTypeFor = (field: DraftField, type: IDbColumnType): InputType => {
  const allowed = inputTypesFor({ ...field, dbConfig: { ...field.dbConfig, type } });
  if (allowed.includes(field.inputOptions.type)) return field.inputOptions.type;
  if (field.inputOptions.selectOptions?.length) {
    return allowed.find((input) => input === "select" || input === "multi-select") ?? allowed[0];
  }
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

/**
 * The draft as the copied code has it: options only on the inputs that use them, defaults as values of their column's
 * type, and the entity's key in full.
 */
export const cleanDraft = (entity: EntityDraft): EntityDraft => ({
  ...entity,
  fields: entity.fields?.map((field) => {
    const { selectOptions, ...inputOptions } = field.inputOptions;
    const { default: _text, ...dbConfig } = field.dbConfig;
    const value = defaultOf(field);
    return {
      ...field,
      dbConfig: {
        ...dbConfig,
        ...(value !== undefined && { default: value }),
        ...(field.dbConfig.references === THIS_ENTITY && { references: entity.key ?? "" }),
      },
      inputOptions: { ...inputOptions, ...(takesOptions(field) && { selectOptions }) },
    } as DraftField;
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
  "fields.dbConfig.references": "references",
  "fields.dbConfig.onDelete": "onDelete",
  "fields.dbConfig.default": "default",
  "fields.dbConfig.type": "type",
  "fields.inputOptions.type": "inputType",
  "fields.inputOptions.label": "label",
  "fields.inputOptions.selectOptions": "selectOptions",
};

const inputIdOf = (path: EntityProblem["path"]): string | undefined => {
  const [, index] = path;
  const names = path.filter((part) => typeof part === "string");
  const id = INPUT_IDS[names.slice(0, 3).join(".")];
  return id && typeof index === "number" ? `field-${index}-${id}` : id;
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
 * for the rest. The draft gets the same checks AdminX runs when it starts, together with the entities that are there
 * already, so code that passes here is code AdminX accepts. The designer adds a rule for the constant's name, and its
 * own words for options that aren't filled in yet.
 */
export const checkDraft = (entity: EntityDraft, entities: readonly IEntity[] = []) => {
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
  entity.fields?.forEach((field, index) => {
    if (isBrokenJson(field))
      add(`field-${index}-default`, 'Write the default as JSON, such as "text", 5 or ["a", "b"]');
    if (!takesOptions(field)) return;
    const options = field.inputOptions.selectOptions ?? [];
    if (!options.length) add(`field-${index}-selectOptions`, "Add at least one option");
    else if (options.some((option) => !option.label || !option.value)) {
      add(`field-${index}-selectOptions`, "Every option needs a label and a value");
    }
  });

  // Last, so that a key or a table that's taken is the draft's problem, and not that of the entity that has it.
  const names = entities.map(({ display }) => `the entity ${display.pluralName}`);
  const problems = findEntityProblems([...entities, cleanDraft(entity)], names);
  for (const { path, message, where } of problems.filter((problem) => problem.entity === entities.length)) {
    const id = inputIdOf(path);
    if (id) add(id, toSentence(message));
    else general.push(`${where}: ${message}`);
  }

  return { errors, general, ok: Object.keys(errors).length === 0 && general.length === 0 };
};
