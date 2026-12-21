import {
  COLUMN_INPUT_TYPES,
  type IDbColumnType,
  type IEntity,
  type IEntityField,
  findEntityProblems,
  identifierProblem,
  resolveEntity,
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

/** Column types that can be the primary key: Postgres generates uuid and integer ids, and clients send the others. */
const ID_TYPES = new Set<IDbColumnType>(["uuid", "integer", "smallint", "char", "varchar", "text"]);

const list = (words: readonly string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;

/**
 * What's wrong with a draft: messages by the id of the input to fix ("key", "field-0-columnName", ...), and `general`
 * for the rest. The designer's own rules come first; then the draft gets the same checks AdminX runs when it starts,
 * so code that passes here is code AdminX accepts.
 */
export const checkDraft = (entity: EntityDraft) => {
  const errors: Record<string, string> = {};
  const general: string[] = [];
  const add = (id: string, message: string) => {
    if (!(id in errors)) errors[id] = message;
  };

  const { key = "", display } = entity;
  const tableName = entity.dbConfig?.tableName ?? "";
  if (!key) add("key", "Entity key is required");
  const keyProblem = identifierProblem(key);
  if (key && keyProblem) add("key", `The entity key ${keyProblem}`);
  if (!tableName) add("tableName", "Table name is required");
  const tableProblem = identifierProblem(tableName);
  if (tableName && tableProblem) add("tableName", `The table name ${tableProblem}`);

  const singularName = display?.singularName ?? "";
  if (!singularName) add("singularName", "Singular name is required");
  else if (!/^[^\p{L}\p{Nd}]*\p{L}/u.test(singularName.normalize("NFC"))) {
    add(
      "singularName",
      "Start the singular name with a letter: it also names the code's constant, such as BlogPostEntity",
    );
  }
  if (!display?.pluralName) add("pluralName", "Plural name is required");

  const fields = entity.fields ?? [];
  const keys = new Map<string, number>();
  const columns = new Map<string, number>();
  fields.forEach((field, index) => {
    const at = (name: string) => `field-${index}-${name}`;
    const { columnName, type } = field.dbConfig;

    if (!field.key) add(at("key"), "Field key is required");
    const fieldKeyProblem = identifierProblem(field.key);
    if (field.key && fieldKeyProblem) add(at("key"), `The field key ${fieldKeyProblem}`);
    if (field.key && keys.has(field.key)) add(at("key"), `Field #${(keys.get(field.key) ?? 0) + 1} has this key too`);
    if (field.key && !keys.has(field.key)) keys.set(field.key, index);

    if (!columnName) add(at("columnName"), "Column name is required");
    const columnProblem = identifierProblem(columnName);
    if (columnName && columnProblem) add(at("columnName"), `The column name ${columnProblem}`);
    if (columnName && columns.has(columnName)) {
      add(at("columnName"), `Field #${(columns.get(columnName) ?? 0) + 1} uses this column too`);
    }
    if (columnName && !columns.has(columnName)) columns.set(columnName, index);

    if (field.key === "id" && !ID_TYPES.has(type)) {
      add(at("type"), `The id is the primary key: make it ${list([...ID_TYPES])}`);
    }
    const inputTypes = COLUMN_INPUT_TYPES[type];
    if (!inputTypes.includes(field.inputOptions.type)) {
      add(at("inputType"), `A ${type} column takes ${list(inputTypes.map((input) => INPUT_TYPE_LABELS[input]))} input`);
    }
    if (!field.inputOptions.label) add(at("label"), "Label is required");

    if (takesOptions(field.inputOptions.type)) {
      const options = field.inputOptions.selectOptions ?? [];
      const values = options.map((option) => option.value);
      if (!options.length) add(at("selectOptions"), "Add at least one option");
      else if (options.some((option) => !option.label || !option.value)) {
        add(at("selectOptions"), "Every option needs a label and a value");
      } else if (new Set(values).size < values.length) {
        add(at("selectOptions"), "Each option needs a value of its own");
      }
    }
  });

  entity.relations?.forEach((relation, index) => {
    if (!relation.key) add(`relation-${index}-key`, "Relation key is required");
    if (!relation.targetEntityKey) add(`relation-${index}-targetEntityKey`, "Target entity is required");
    if (!relation.targetFieldKey) add(`relation-${index}-targetFieldKey`, "Target field is required");
  });

  // defineEntity adds a uuid id first when no field has the key "id", so a resolved field is one further on.
  const offset = fields.some((field) => field.key === "id") ? 0 : 1;
  let resolved: IEntity;
  try {
    resolved = resolveEntity(cleanDraft(entity) as IEntity);
  } catch (error) {
    general.push((error as Error).message);
    return { errors, general, ok: false };
  }
  for (const problem of findEntityProblems([resolved])) {
    const index = problem.field === undefined ? -1 : problem.field - offset;
    if (problem.property === "tableName") add("tableName", problem.message);
    else if (index >= 0 && index < fields.length && problem.property !== "fields" && problem.property !== "indexes") {
      add(`field-${index}-${problem.property}`, problem.message);
    } else general.push(problem.message);
  }

  return { errors, general, ok: Object.keys(errors).length === 0 && general.length === 0 };
};
