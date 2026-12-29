import type { EntityDefinition, FieldDefinition, IDbColumnType, OnDelete } from "@/entities";
import { DATE_TIME_TYPES, TEXT_TYPES } from "@/entities/columns";
import { defaultProblem } from "@/entities/defaults";
import { resolveField, toLabel, toSnakeCase } from "@/entities/resolve";
import { identifierProblem, listOr } from "@/entities/shape";
import { holds, parseType } from "@/migrate/column-types";
import { readDefault } from "@/migrate/defaults";
import type { LiveForeignKey } from "@/migrate/live-tables";
import { type FieldType, fieldTypeOf } from "./column-type";
import type { FoundColumn, FoundTable } from "./read-tables";

/** An entity that fields can refer to. */
export type Target = { key: string; table: string; idColumn: string; idType: IDbColumnType };

/** A table with the definition that describes it, and what to tell the person about it. */
export type PulledTable = { table: string; definition: EntityDefinition; notes: string[] };
/** A table that AdminX can't serve, and why. */
export type SkippedTable = { table: string; reason: string };

type Field = FieldDefinition & { dbConfig: { columnName: string } };
/** A table's fields, before the ones that refer to other tables are known. */
type Draft = Target & { found: FoundTable; fields: Field[]; notes: string[] };

const listAnd = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The words of a name, such as "reset_token", that say its values are for nobody to see. */
const SECRET =
  /(?:^|_)(?:password|passwd|passphrase|pwd|secret|salt|otp|totp|token|credentials?|(?:api|private|secret|access|encryption)_?key)(?:_|$)/;
const isSecret = ({ name }: FoundColumn, { type }: FieldType) =>
  (TEXT_TYPES.has(type) || type === "jsonb") && SECRET.test(toSnakeCase(name));

const CLOCK = "(?:now|(?:transaction|statement|clock)_timestamp|(?:current_|local)timestamp\\d?|current_date)";
const NOW = new RegExp(`^${CLOCK}$`, "i");
/** `timezone('utc', now())`, which newer versions of Postgres write as `now() AT TIME ZONE 'utc'`. */
const NOW_IN_UTC = new RegExp(`^(?:timezone'utc', ?${CLOCK}|${CLOCK} at time zone 'utc')$`, "i");
const UPDATED = /^(?:updated?|modified|edited|changed|last_(?:updated?|modified|edited|changed?))(?:_|$)/;

/** Whether the database fills a column with the current time, and when AdminX has to do it again. */
const autoTimestampOf = ({ name, default: value }: FoundColumn, type: IDbColumnType) => {
  if (!DATE_TIME_TYPES.has(type)) return undefined;
  const clock = (value ?? "").replace(/::[a-z ]+/gi, "").replace(/[()]/g, "");
  if (NOW.test(clock)) return UPDATED.test(toSnakeCase(name)) ? "update" : "create";
  // On an update, AdminX writes the time as the connection's time zone has it. Here that can be another one than UTC.
  return NOW_IN_UTC.test(clock) ? "create" : undefined;
};

/** The columns of the plain indexes, which are the ones that a definition can have. The primary key's isn't one. */
const indexesOf = ({ indexes }: FoundTable) => indexes.filter(({ plain, primary }) => plain && !primary);

const isIndexedAlone = (table: FoundTable, column: string, unique: boolean) =>
  indexesOf(table).some(
    (index) => index.unique === unique && index.columns.length === 1 && index.columns[0] === column,
  );

/** The fields that AdminX's `timestamps` adds, when the table has exactly those. */
const hasTimestamps = ({ columns }: FoundTable) =>
  ["created_at", "updated_at"].every((name) =>
    columns.some(
      (column) =>
        column.name === name &&
        column.baseType === "timestamp with time zone" &&
        column.required &&
        autoTimestampOf(column, "timestamptz") === (name === "updated_at" ? "update" : "create"),
    ),
  );

const toField = (table: FoundTable, column: FoundColumn, fieldType: FieldType, key: string): Field => {
  const { name, comment, required } = column;
  const { type, saveOptions } = fieldType;
  const isId = key === "id";
  const autoTimestamp = isId ? undefined : autoTimestampOf(column, type);
  const unique = !isId && isIndexedAlone(table, name, true);
  const isGenerated = type === "uuid" || type === "integer" || type === "smallint";
  const inputOptions = {
    ...fieldType.inputOptions,
    ...(isId && toSnakeCase(name) !== "id" && { label: toLabel(name) }),
    ...(comment?.trim() && { helpText: comment.trim() }),
    // AdminX takes it that Postgres generates such an id, and only shows it.
    ...(isId && isGenerated && !column.filled && { readOnly: false }),
  };
  const field: Field = {
    key,
    dbConfig: {
      columnName: name,
      type,
      ...(!isId && !required && { nullable: true }),
      ...(unique && { unique }),
      ...(!isId && !unique && isIndexedAlone(table, name, false) && { indexed: true }),
      ...(autoTimestamp && { autoTimestamp }),
    },
    ...(Object.keys(inputOptions).length && { inputOptions }),
    ...(saveOptions && { saveOptions }),
  };
  const value = readDefault(column.default, type);
  const withDefault = { ...field, dbConfig: { ...field.dbConfig, default: value } };
  // One that a definition can't have, such as that of an id or a unique column, stays in the table only.
  return value === undefined || defaultProblem(resolveField(withDefault)) ? field : withDefault;
};

/** The table's id as a field, or why AdminX can't use it. */
const readId = (table: FoundTable): { column: FoundColumn; fieldType: FieldType } | { reason: string } => {
  const names = table.indexes.find(({ primary }) => primary)?.columns ?? [];
  if (!names.length) return { reason: "it has no primary key, and AdminX finds a row by that" };
  if (names.length > 1) {
    return { reason: `its primary key is ${listAnd(names)} together, and AdminX needs one of a single column` };
  }
  const column = table.columns.find(({ name }) => name === names[0]) as FoundColumn;
  const problem = identifierProblem(column.name);
  if (problem) return { reason: `the name of its primary key, ${JSON.stringify(column.name)}, ${problem}` };
  // A bigint counts up from 1 like any other id. `pull` makes sure that none has got further than AdminX does.
  const fieldType: FieldType | undefined = column.baseType === "bigint" ? { type: "integer" } : fieldTypeOf(column);
  if (
    !fieldType ||
    column.options ||
    !(TEXT_TYPES.has(fieldType.type) || /^(?:uuid|integer|smallint)$/.test(fieldType.type))
  ) {
    return {
      reason: `its primary key, ${column.name}, is ${column.type}. It can be ${listOr(["a uuid", "a whole number", "text"])}`,
    };
  }
  if (isSecret(column, fieldType)) return { reason: `its primary key, ${column.name}, looks like a secret` };
  return { column, fieldType };
};

const toDraft = (found: FoundTable, taken: ReadonlySet<string>): Draft | SkippedTable => {
  const table = found.name;
  const problem = identifierProblem(table);
  if (problem) return { table, reason: `its name ${problem}` };
  if (!found.readable) return { table, reason: "the user that AdminX connects as may not read it" };
  const id = readId(found);
  if ("reason" in id) return { table, reason: id.reason };

  let key = table;
  while (taken.has(key)) key += "_table";
  const fields: Field[] = [];
  const notes: string[] = [];
  const missing: string[] = [];
  const names = new Set(found.columns.map(({ name }) => name));
  for (const column of found.columns) {
    const { name } = column;
    const fieldType = column === id.column ? id.fieldType : fieldTypeOf(column);
    const nameProblem = identifierProblem(name);
    let reason: string | undefined;
    if (column === id.column) reason = undefined;
    else if (nameProblem) reason = `a column's name ${nameProblem}`;
    else if (column.generated) reason = "Postgres works it out by itself";
    else if (!fieldType) reason = `AdminX has no type like ${column.type}`;
    else if (isSecret(column, fieldType)) reason = "it looks like a secret. Add it to the fields if it isn't one";
    if (reason || !fieldType) {
      notes.push(`Left out ${nameProblem ? JSON.stringify(name) : name}: ${reason}.`);
      if (column.required && !column.filled) missing.push(name);
      continue;
    }
    let fieldKey = column === id.column ? "id" : name;
    // Another column than the primary key has the name that AdminX uses for that.
    if (column !== id.column && name === "id")
      while (fieldKey === "id" || names.has(fieldKey)) fieldKey = `other_${fieldKey}`;
    fields.push(toField(found, column, fieldType, fieldKey));
  }
  if (missing.length) {
    notes.push(`AdminX can change its rows but not add any, because a new one needs a value for ${listAnd(missing)}.`);
  }
  return { key, table, idColumn: id.column.name, idType: id.fieldType.type, found, fields, notes };
};

const ON_DELETE = new Map<string, OnDelete | undefined>([
  ["a", undefined],
  ["r", undefined],
  ["c", "cascade"],
  ["n", "set-null"],
]);

/** Makes the field refer to the entity of the table that its foreign key is to. Otherwise says why it can't. */
const refer = (draft: Draft, field: Field, key: LiveForeignKey, targets: readonly Target[]): string | undefined => {
  const { dbConfig, saveOptions } = field;
  const plain = (why: string) => `${dbConfig.columnName} refers to ${key.table}, ${why}. It's a plain field.`;
  const target = targets.find(({ table }) => table === key.table);
  if (!target) return plain("which has no entity");
  if (key.targets[0] !== target.idColumn) return plain(`but to its ${key.targets[0]} and not to its id`);
  if (!ON_DELETE.has(key.onDelete))
    return plain("with a default for when that row is deleted, which AdminX doesn't have");

  const column = draft.found.columns.find(({ name }) => name === dbConfig.columnName) as FoundColumn;
  const live = parseType(column.type);
  const isWhole = target.idType === "integer" || target.idType === "smallint";
  const fits = column.baseType === "bigint" ? isWhole : live && holds(live, target.idType, saveOptions?.maxLength);
  if (!fits) return plain(`whose id has another type than ${column.type}`);

  const onDelete = ON_DELETE.get(key.onDelete);
  if (onDelete === "set-null" && column.required) {
    return plain("and is emptied when that row is deleted, although it can't be empty");
  }
  const { columnName, nullable, unique, indexed } = dbConfig;
  field.dbConfig = {
    columnName,
    type: target.idType,
    ...(nullable && { nullable }),
    references: target.key,
    ...(onDelete && { onDelete }),
    ...(unique && { unique }),
    // A field that refers to another entity has an index unless it says not.
    ...(!unique && !indexed && { indexed: false }),
  };
  return undefined;
};

/** The field without what `defineEntity` fills in. */
const shorten = ({ key, dbConfig: { columnName, ...dbConfig }, ...others }: Field): FieldDefinition => ({
  key,
  dbConfig: { ...(toSnakeCase(key) !== columnName && { columnName }), ...dbConfig },
  ...others,
});

const toDefinition = ({ key, table, idColumn, found, fields }: Draft): EntityDefinition => {
  const timestamps = hasTimestamps(found);
  const isAdded = ({ key, dbConfig, inputOptions }: Field) => {
    // AdminX adds an id like this one, and these two columns, by itself.
    if (key === "id") return idColumn === "id" && dbConfig.type === "uuid" && !inputOptions;
    return timestamps && (dbConfig.columnName === "created_at" || dbConfig.columnName === "updated_at");
  };
  const shown = fields.filter((field) => !isAdded(field));
  const keyOf = (column: string) => shown.find(({ dbConfig }) => dbConfig.columnName === column)?.key ?? column;
  const indexes = indexesOf(found)
    .filter(({ columns }) => columns.length > 0)
    .filter(({ columns }) => columns.every((name) => fields.some(({ dbConfig }) => dbConfig.columnName === name)))
    // The others are the fields' own.
    .filter(
      ({ columns: [first, ...more] }) => more.length || !shown.some(({ dbConfig }) => dbConfig.columnName === first),
    )
    .map(({ columns, unique }) => ({ fields: columns.map(keyOf), ...(unique && { unique }) }));
  const once = indexes.filter(
    (index, position) => indexes.findIndex((other) => JSON.stringify(other) === JSON.stringify(index)) === position,
  );
  const dbConfig = {
    ...(toSnakeCase(key) !== table && { tableName: table }),
    ...(timestamps && { timestamps }),
    ...(once.length && { indexes: once }),
  };
  const description = found.comment?.trim();
  return {
    key,
    ...(Object.keys(dbConfig).length && { dbConfig }),
    ...(description && { display: { description } }),
    fields: shown.map(shorten),
  };
};

/**
 * A definition for each of these tables, so that AdminX serves them as they are. `others` are the entities that the
 * project has already: these can refer to them, and don't take their keys.
 */
export const toDefinitions = (
  found: readonly FoundTable[],
  others: readonly Target[] = [],
  keys: ReadonlySet<string> = new Set(others.map(({ key }) => key)),
): { pulled: PulledTable[]; skipped: SkippedTable[] } => {
  const read = found.map((table) => toDraft(table, keys));
  const drafts = read.filter((table): table is Draft => "fields" in table);
  const skipped = read.filter((table): table is SkippedTable => "reason" in table);
  const pulled = drafts.map((draft): PulledTable => {
    const { table, fields, notes } = draft;
    for (const field of fields) {
      if (field.key === "id") continue;
      const isOwn = ({ columns }: LiveForeignKey) => columns.length === 1 && columns[0] === field.dbConfig.columnName;
      const key = draft.found.foreignKeys.find(isOwn);
      const problem = key && refer(draft, field, key, [...others, ...drafts]);
      if (problem) notes.push(problem);
    }
    return { table, definition: toDefinition(draft), notes };
  });
  return { pulled, skipped };
};
