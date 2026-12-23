import { generateCreateSchema } from "@/core/crud-schema";
import { errorMap } from "@/core/zod-error";
import type { IEntity } from "@/entities";
import { closest } from "@/entities/shape";
import { type EntityField, getPrimaryKeyField, isAutoTimestamp } from "@/entities/utils";
import { type Fill, MigrationError, type TableRequests } from "./compare";

/** The options of `adminx migrate` that say what only a person can decide, as they were typed. */
export type RequestOptions = {
  /** `table.old=new` */
  rename?: readonly string[];
  /** `table.column=value` */
  fill?: readonly string[];
  /** `table.column` */
  drop?: readonly string[];
};

type MutableRequests = { rename: Map<string, string>; fill: Map<string, Fill>; drop: Set<string> };

/** How each option is written. A column that's renamed or deleted can have any name; the others are the definition's. */
const FORMS = {
  rename: { form: "table.old=new", pattern: /^([^.=]+)\.(.+)=([^=]+)$/s },
  fill: { form: "table.column=value", pattern: /^([^.=]+)\.([^=]+)=(.*)$/s },
  drop: { form: "table.column", pattern: /^([^.=]+)\.(.+)$/s },
} as const;

const didYouMean = (name: string, candidates: readonly string[], otherwise: string) => {
  const meant = closest(name, candidates);
  return meant ? `Did you mean ${meant}?` : `${otherwise} ${candidates.join(", ")}.`;
};

/** The field that a name stands for: its column name, or its key. */
const findField = (entity: IEntity, name: string): EntityField => {
  const field = entity.fields.find(({ key, dbConfig }) => dbConfig.columnName === name || key === name);
  if (field) return field;
  const names = entity.fields.map(({ dbConfig }) => dbConfig.columnName);
  throw new MigrationError(`the definition has no field ${name}. ${didYouMean(name, names, "It has")}`);
};

/** The JSON value that the text of an option stands for in this column. Text that isn't one is left for the schema. */
const readValue = ({ dbConfig: { type } }: EntityField, text: string): unknown => {
  if (type === "boolean") return text === "true" ? true : text === "false" ? false : text;
  if (type === "smallint" || type === "integer" || type === "float") {
    return text.trim() === "" || Number.isNaN(Number(text)) ? text : Number(text);
  }
  if (type !== "jsonb") return text;
  try {
    return JSON.parse(text);
  } catch {
    throw new MigrationError(`${text} isn't JSON. Text in JSON has quotes: '"${text}"'`);
  }
};

/** The value as the API would store it: checked by the field's rules, and changed by its trim and transform. */
const readFill = (entity: IEntity, field: EntityField, text: string): Fill => {
  const { columnName } = field.dbConfig;
  if (field === getPrimaryKeyField(entity)) throw new MigrationError("each row needs an id of its own.");
  if (isAutoTimestamp(field)) throw new MigrationError("AdminX fills this column in with the current time.");
  const schema = generateCreateSchema(entity).shape[columnName];
  const result = schema.safeParse(readValue(field, text), { error: errorMap });
  if (!result.success) throw new MigrationError(result.error.issues.map(({ message }) => message).join("; "));
  return { value: result.data, shown: JSON.stringify(text) };
};

/**
 * Reads the options, by the name of the table they're for. A table and a field can be given by key as well. Throws a
 * `MigrationError` for one that can't be understood.
 */
export const readRequests = (entities: readonly IEntity[], options: RequestOptions): Map<string, TableRequests> => {
  const requests = new Map<string, MutableRequests>();

  const read = (
    name: keyof typeof FORMS,
    add: (requests: MutableRequests, entity: IEntity, column: string, value: string) => void,
  ) => {
    const { form, pattern } = FORMS[name];
    for (const text of options[name] ?? []) {
      try {
        const [, table, column, value] = pattern.exec(text) ?? [];
        if (table === undefined) throw new MigrationError(`it has to be --${name} ${form}`);
        const entity = entities.find(({ key, dbConfig }) => dbConfig.tableName === table || key === table);
        if (!entity) {
          const tables = entities.map(({ dbConfig }) => dbConfig.tableName);
          throw new MigrationError(`no entity has the table ${table}. ${didYouMean(table, tables, "The tables are")}`);
        }
        const { tableName } = entity.dbConfig;
        const found = requests.get(tableName) ?? { rename: new Map(), fill: new Map(), drop: new Set() };
        requests.set(tableName, found);
        add(found, entity, column, value);
      } catch (error) {
        throw error instanceof MigrationError ? new MigrationError(`--${name} ${text}: ${error.message}`) : error;
      }
    }
  };

  read("rename", ({ rename }, entity, from, to) => rename.set(from, findField(entity, to).dbConfig.columnName));
  read("fill", ({ fill }, entity, name, text) => {
    const field = findField(entity, name);
    fill.set(field.dbConfig.columnName, readFill(entity, field, text));
  });
  // The definition doesn't have most of the columns that go, so their names are checked against the table later.
  read("drop", ({ drop }, _entity, column) => drop.add(column));
  return requests;
};
