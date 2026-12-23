import { DATE_TIME_TYPES, INTEGER_RANGES, MAX_LENGTHS, NUMBER_TYPES, TEXT_TYPES } from "./columns";
import { COLUMN_INPUT_TYPES, resolveField, timestampFields, toSnakeCase } from "./resolve";
import { compilePattern } from "./rules";
import { type Path, checkShape, closest, identifierProblem, listOr, startsWith } from "./shape";
import type { FieldDefinition, IDbColumnType, IEntity } from "./types";
import { withArticle } from "./utils";

/** Something in a definition that AdminX refuses to start with. */
export type EntityProblem = {
  /** What's wrong and what to do about it, without the place: "\"string\" isn't a column type. Did you mean varchar? …" */
  message: string;
  /** The place in words, such as `Entity "tasks", field "title", dbConfig.type`. */
  where: string;
  /** The entity's index in the list that was checked. */
  entity: number;
  /** The place in the definition, such as ["fields", 0, "dbConfig", "type"]. */
  path: Path;
};

/** Thrown for definitions that AdminX refuses. The message lists every problem, one a line. */
export class EntityDefinitionError extends Error {
  readonly problems: EntityProblem[];

  constructor(problems: EntityProblem[]) {
    const lines = problems.map(({ where, message }) => `${where}: ${message}`);
    super(
      lines.length === 1
        ? lines[0]
        : `${lines.length} problems in the entity definitions:\n${lines.map((line) => `- ${line}`).join("\n")}`,
    );
    this.name = "EntityDefinitionError";
    this.problems = problems;
  }
}

type InputType = IEntity["fields"][number]["inputOptions"]["type"];
type Report = (path: Path, message: string) => void;

// Reading parts of a definition that may have any shape.
const property = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
const keyOf = (value: unknown): string | undefined => {
  const key = property(value, "key");
  return typeof key === "string" && key ? key : undefined;
};
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** ["inputOptions", "selectOptions", 0, "value"] → "inputOptions.selectOptions[0].value" */
const propertyPath = (path: Path): string =>
  path.reduce<string>((text, part) => {
    if (typeof part === "number") return `${text}[${part}]`;
    if (!/^[\w$]+$/.test(part)) return `${text}[${JSON.stringify(part)}]`;
    return text ? `${text}.${part}` : part;
  }, "");

/** Where a path is, in words: `Entity "tasks", field "title", dbConfig.type`. */
const placeOf = (definition: unknown, name: string, path: Path): string => {
  const [list, index, ...rest] = path;
  const parts = [propertyPath(path)];
  if ((list === "fields" || list === "relations") && typeof index === "number") {
    const key = keyOf(listOf(property(definition, list))[index]);
    if (key) parts.splice(0, 1, `${list === "fields" ? "field" : "relation"} "${key}"`, propertyPath(rest));
    else parts.splice(0, 1, propertyPath([list, index]), propertyPath(rest));
  }
  return [name, ...parts].filter(Boolean).join(", ");
};

/** What a column takes and what an input sends, as JSON. Only a value of the same kind can be saved. */
const COLUMN_TAKES: Record<IDbColumnType, string> = {
  boolean: "true or false",
  char: "text",
  varchar: "text",
  text: "text",
  smallint: "a number",
  integer: "a number",
  float: "a number",
  date: "text",
  timestamp: "text",
  timestamptz: "text",
  jsonb: "any JSON",
  uuid: "text",
};
const INPUT_SENDS: Record<InputType, string> = {
  text: "text",
  textarea: "text",
  select: "text",
  date: "text",
  uuid: "text",
  number: "a number",
  checkbox: "true or false",
  "multi-select": "a list",
  json: "any JSON",
};

/** The types of an `id`: what a URL can hold, and what Postgres can generate. */
const ID_TYPES: readonly IDbColumnType[] = ["uuid", "integer", "smallint", "varchar", "text", "char"];

const checkOptions = (field: FieldDefinition, input: InputType, report: Report) => {
  const { type } = field.dbConfig;
  const options = field.inputOptions?.selectOptions ?? [];
  const at: Path = ["inputOptions", "selectOptions"];
  if (input !== "select" && input !== "multi-select") {
    if (!options.length) return;
    const typeAllowsThem = COLUMN_INPUT_TYPES[type].some((other) => other === "select" || other === "multi-select");
    report(
      at,
      typeAllowsThem
        ? `do nothing in ${withArticle(input)} input. Remove them, or leave out inputOptions.type.`
        : `do nothing in ${withArticle(type)} column. Store one of the options in a varchar column, or any number of them in a jsonb column.`,
    );
    return;
  }
  if (!options.length) report(at, `a ${input} needs options, such as [{ "label": "To do", "value": "todo" }]`);
  const longest = MAX_LENGTHS[type];
  options.forEach(({ value }, index) => {
    const first = options.findIndex((option) => option.value === value);
    if (first < index) report([...at, index, "value"], `selectOptions[${first}] has the value "${value}" too`);
    else if (longest !== undefined && value.length > longest) {
      report([...at, index, "value"], `"${value}" doesn't fit in ${withArticle(type)} column. Use varchar or text.`);
    }
  });
};

const checkRules = (field: FieldDefinition, report: Report) => {
  const { type } = field.dbConfig;
  const rules = field.saveOptions ?? {};
  const refuse = (rule: keyof typeof rules, message: string) => {
    if (rules[rule] !== undefined) report(["saveOptions", rule], message);
  };

  const isText = TEXT_TYPES.has(type);
  const isNumber = NUMBER_TYPES.has(type);
  for (const rule of ["min", "max"] as const) {
    const instead = isText ? `. To limit the length of text, use ${rule}Length.` : "";
    if (!isNumber) refuse(rule, `works on number columns, and this is ${withArticle(type)} column${instead}`);
  }
  for (const rule of ["minLength", "maxLength", "pattern", "patternMessage", "format"] as const) {
    const instead = isNumber && rule.endsWith("Length") ? `. To limit a number, use ${rule.slice(0, 3)}.` : "";
    if (!isText) refuse(rule, `works on text columns, and this is ${withArticle(type)} column${instead}`);
  }

  const { min, max, minLength, maxLength, pattern } = rules;
  if (isNumber) {
    const [lowest, highest] = INTEGER_RANGES[type] ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
    for (const rule of ["min", "max"] as const) {
      const value = rules[rule] ?? 0;
      if (value < lowest || value > highest) {
        refuse(rule, `${value} doesn't fit in ${withArticle(type)} column, which holds ${lowest} to ${highest}`);
      }
    }
    if (min !== undefined && max !== undefined && min > max) refuse("min", `${min} is more than max, which is ${max}`);
  }
  if (isText) {
    const longest = MAX_LENGTHS[type] ?? Number.POSITIVE_INFINITY;
    for (const rule of ["minLength", "maxLength"] as const) {
      if ((rules[rule] ?? 0) > longest) {
        const most = `${longest} character${longest === 1 ? "" : "s"}`;
        refuse(rule, `${withArticle(type)} column holds at most ${most}. Use a text column for longer text.`);
      }
    }
    if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
      refuse("minLength", `${minLength} is more than maxLength, which is ${maxLength}`);
    }
    if (pattern === undefined) refuse("patternMessage", "does nothing without a pattern");
    else {
      try {
        compilePattern(pattern);
      } catch (error) {
        refuse("pattern", (error as Error).message);
      }
    }
  }
};

/** What's wrong with a well-formed field on its own. */
const checkField = (field: FieldDefinition, report: Report) => {
  const { type, autoTimestamp } = field.dbConfig;
  if (field.key === "id" && !ID_TYPES.includes(type)) {
    report(["dbConfig", "type"], `the id is the primary key, and can be ${listOr(ID_TYPES)}, not ${type}`);
  }
  if (autoTimestamp && !DATE_TIME_TYPES.has(type)) {
    report(
      ["dbConfig", "autoTimestamp"],
      `needs a date, timestamp or timestamptz column, and this is ${withArticle(type)} column`,
    );
  }

  const { type: input, readOnly, hidden } = resolveField(field).inputOptions;
  const [takes, sends] = [COLUMN_TAKES[type], INPUT_SENDS[input]];
  // An input nobody can change sends nothing. A multi-select also decides what the API takes, so it always matters.
  const isUsed = (!readOnly && !hidden) || input === "multi-select";
  if (isUsed && takes !== sends && takes !== "any JSON" && sends !== "any JSON") {
    const jsonb = input === "multi-select" ? ", or make the column jsonb" : "";
    report(
      ["inputOptions", "type"],
      `${withArticle(input)} input sends ${sends}, and ${withArticle(type)} column takes ${takes}. Use ${listOr(COLUMN_INPUT_TYPES[type])}${jsonb}.`,
    );
  } else {
    checkOptions(field, input, report);
  }
  checkRules(field, report);
};

/** What's wrong between the parts of one entity: repeated keys and columns, and indexes on fields it doesn't have. */
const checkEntity = (definition: unknown, isWellFormed: (path: Path) => boolean, report: Report) => {
  const written = listOf(property(definition, "fields"));
  const dbConfig = property(definition, "dbConfig");
  const added = property(dbConfig, "timestamps") === true ? timestampFields() : [];
  const keys = new Map<string, number>();
  const columns = new Map<string, FieldDefinition>();

  written.forEach((item, index) => {
    if (!isWellFormed(["fields", index])) return;
    const field = item as FieldDefinition;
    const sameKey = keys.get(field.key);
    if (sameKey !== undefined) {
      report(["fields", index, "key"], `fields[${sameKey}] has this key too`);
      return;
    }
    keys.set(field.key, index);

    const { columnName } = resolveField(field).dbConfig;
    const isNamed = field.dbConfig.columnName !== undefined;
    const at: Path = isNamed ? ["fields", index, "dbConfig", "columnName"] : ["fields", index, "key"];
    const column = isNamed ? "this column" : `the column "${columnName}"`;
    const badName = identifierProblem(columnName);
    if (badName) report(at, `the column name "${columnName}" ${badName}. Set a shorter one in dbConfig.columnName.`);
    const sameColumn = columns.get(columnName);
    if (sameColumn) {
      report(at, `field "${sameColumn.key}" uses ${column} too. Give each field a column of its own.`);
      return;
    }
    columns.set(columnName, field);

    if (columnName === "id" && field.key !== "id" && !written.some((other) => keyOf(other) === "id")) {
      report(at, `AdminX adds ${column} as the primary key. To define it yourself, give the field the key "id".`);
    }
    const timestamp = added.find((other) => other.dbConfig.columnName === columnName);
    if (timestamp && field.dbConfig.autoTimestamp !== timestamp.dbConfig.autoTimestamp) {
      report(at, `dbConfig.timestamps adds ${column} too. Remove this field, or turn dbConfig.timestamps off.`);
    }
  });

  // An index names fields by key or by column. A misshapen field still counts, by the names that can be read.
  const names = new Set(["id", ...added.flatMap((field) => [field.key, field.dbConfig.columnName])]);
  for (const field of written) {
    const key = keyOf(field);
    if (key) names.add(key).add(toSnakeCase(key));
    const columnName = property(property(field, "dbConfig"), "columnName");
    if (typeof columnName === "string") names.add(columnName);
  }
  listOf(property(dbConfig, "indexes")).forEach((index, position) => {
    listOf(property(index, "fields")).forEach((name, place) => {
      const path: Path = ["dbConfig", "indexes", position, "fields", place];
      if (typeof name !== "string" || !isWellFormed(path) || names.has(name)) return;
      const meant = closest(name, [...names]);
      report(path, `there's no field "${name}"${meant ? `. Did you mean "${meant}"?` : ""}`);
    });
  });
};

/**
 * Everything in these definitions that AdminX would refuse to start with, or that would do nothing or break later: an
 * empty list means AdminX accepts them. They can be plain JSON of any shape, with the defaults left out or filled in.
 *
 * `names` says what to call each definition in `where`, such as the file it's from. Without one, it's called by its key.
 */
export const findEntityProblems = (
  definitions: readonly unknown[],
  names: ReadonlyArray<string | undefined> = [],
): EntityProblem[] => {
  const shapes = definitions.map(checkShape);
  const keys = new Map<string, number>();
  const tables = new Map<string, number>();
  const nameOf = (entity: number) => {
    const key = keyOf(shapes[entity].corrected);
    return names[entity] ?? (key ? `Entity "${key}"` : `entities[${entity}]`);
  };

  return shapes.flatMap(({ problems: misshapen, corrected, broken, written }, entity) => {
    // Each problem with its place in the corrected definition, which is where the checks look.
    const found: Array<{ at: Path; problem: EntityProblem }> = [];
    const report = (at: Path, message: string, path = written(at)) =>
      found.push({ at, problem: { message, where: placeOf(corrected, nameOf(entity), path), entity, path } });

    if (corrected === undefined || corrected === null) {
      report([], `is ${corrected}. If it's imported, check the name that its file exports.`);
      return found.map(({ problem }) => problem);
    }
    for (const { at, path, message } of misshapen) report(at, message, path);
    // Whether the value at this path has the right shape: nothing in it is broken, and neither is anything it's in.
    const isWellFormed = (path: Path) => !broken.some((bad) => startsWith(bad, path) || startsWith(path, bad));

    const key = keyOf(corrected);
    const tableName = property(property(corrected, "dbConfig"), "tableName");
    if (key && isWellFormed(["key"]) && isWellFormed(["dbConfig", "tableName"])) {
      const table = typeof tableName === "string" ? tableName : toSnakeCase(key);
      const at: Path = tableName === undefined ? ["key"] : ["dbConfig", "tableName"];
      const [sameKey, sameTable] = [keys.get(key), tables.get(table)];
      const badName = identifierProblem(table);
      if (sameKey !== undefined) report(["key"], `${names[sameKey] ?? `entities[${sameKey}]`} has this key too`);
      else if (sameTable !== undefined) report(at, `${nameOf(sameTable)} uses the table "${table}" too`);
      else if (badName) report(at, `the table name "${table}" ${badName}. Set a shorter one in dbConfig.tableName.`);
      if (sameKey === undefined) keys.set(key, entity);
      if (sameTable === undefined) tables.set(table, entity);
    }

    listOf(property(corrected, "fields")).forEach((field, index) => {
      if (!isWellFormed(["fields", index])) return;
      checkField(field as FieldDefinition, (path, message) => report(["fields", index, ...path], message));
    });
    checkEntity(corrected, isWellFormed, report);

    // The entity's own problems first, then each field's together, in order.
    const lists = ["fields", "relations"];
    const order = ({ at: [list, index] }: { at: Path }) => [lists.indexOf(String(list)), Number(index) || 0];
    found.sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1]);
    return found.map(({ problem }) => problem);
  });
};
