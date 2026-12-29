import { DATE_TIME_TYPES, INTEGER_RANGES, MAX_LENGTHS, NUMBER_TYPES, TEXT_TYPES } from "./columns";
import { defaultProblem } from "./defaults";
import { withoutId } from "./references";
import { COLUMN_INPUT_TYPES, resolveField, timestampFields, toSnakeCase } from "./resolve";
import { compilePattern } from "./rules";
import { type Path, type Shape, checkShape, closest, identifierProblem, listOr, startsWith } from "./shape";
import type { FieldDefinition, IDbColumnType, IEntity } from "./types";
import { isRequiredOnCreate, withArticle } from "./utils";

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
  const { type, references } = field.dbConfig;
  const options = field.inputOptions?.selectOptions ?? [];
  const at: Path = ["inputOptions", "selectOptions"];
  if (references !== undefined) {
    if (options.length) report(at, `do nothing with references: the choices are the records of "${references}"`);
    return;
  }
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

/** What's wrong with how a field refers to another entity, whatever that entity is. */
const checkReference = (field: FieldDefinition, report: Report) => {
  const { type, references, onDelete, nullable } = field.dbConfig;
  if (references === undefined) {
    if (onDelete)
      report(["dbConfig", "onDelete"], "does nothing without references, the entity that the field refers to");
    return;
  }
  if (field.key === "id") {
    report(
      ["dbConfig", "references"],
      'the id is this record\'s own. Refer to another one in another field, such as "userId".',
    );
  } else if (!ID_TYPES.includes(type)) {
    report(
      ["dbConfig", "type"],
      `a field with references holds the id of a record, which can be ${listOr(ID_TYPES)}, not ${type}`,
    );
  }
  if (onDelete === "set-null" && !nullable) {
    report(["dbConfig", "onDelete"], "set-null empties the column, so it needs nullable set to true");
  }
};

/** What's wrong with a well-formed field on its own. */
const checkField = (field: FieldDefinition, report: Report) => {
  const { type, autoTimestamp, references } = field.dbConfig;
  if (field.key === "id" && !ID_TYPES.includes(type)) {
    report(["dbConfig", "type"], `the id is the primary key, and can be ${listOr(ID_TYPES)}, not ${type}`);
  }
  if (autoTimestamp && !DATE_TIME_TYPES.has(type)) {
    report(
      ["dbConfig", "autoTimestamp"],
      `needs a date, timestamp or timestamptz column, and this is ${withArticle(type)} column`,
    );
  }

  checkReference(field, report);
  const badDefault = defaultProblem(resolveField(field));
  if (badDefault) report(["dbConfig", "default"], badDefault);

  const isReference = references !== undefined;
  const { type: input, readOnly, hidden } = resolveField(field).inputOptions;
  const [takes, sends] = [COLUMN_TAKES[type], INPUT_SENDS[input]];
  // An input nobody can change sends nothing. A multi-select also decides what the API takes, so it always matters.
  const isUsed = (!readOnly && !hidden) || input === "multi-select";
  // The choices of a select with references are records, and it sends the id of one, whatever type that has.
  const isRecordPicker = isReference && input === "select";
  if (isUsed && !isRecordPicker && takes !== sends && takes !== "any JSON" && sends !== "any JSON") {
    const jsonb = input === "multi-select" && !isReference ? ", or make the column jsonb" : "";
    const inputs = [...new Set([...(isReference ? ["select"] : []), ...COLUMN_INPUT_TYPES[type]])];
    report(
      ["inputOptions", "type"],
      `${withArticle(input)} input sends ${sends}, and ${withArticle(type)} column takes ${takes}. Use ${listOr(inputs)}${jsonb}.`,
    );
  } else {
    checkOptions(field, input, report);
  }
  checkRules(field, report);
};

/**
 * What to write instead of an item of `relations`. AdminX only ever showed those, and never created anything for them,
 * so they're worth the exact words: with the names from the relation, for people and AI agents to paste.
 */
const insteadOf = (relation: unknown, ownKey: string, fields: readonly unknown[]): string => {
  const [key, type, target] = ["key", "type", "targetEntityKey"].map((name) => {
    const value = property(relation, name);
    return typeof value === "string" ? value : "";
  });
  const isToOne = type === "many-to-one" || type === "one-to-one";
  if (!key || !target || (!isToOne && type !== "one-to-many" && type !== "many-to-many")) {
    return 'Remove it, and set references in the dbConfig of a field that holds the other record\'s id, as in { "type": "uuid", "references": "users" }.';
  }
  if (type === "one-to-many")
    return `Remove it: a field of "${target}" with references to "${ownKey}" is all it takes.`;
  if (type === "many-to-many") {
    return `Remove it, and add an entity for the links, with a field that references "${ownKey}" and one that references "${target}".`;
  }
  const unique = type === "one-to-one" ? ', "unique": true' : "";
  const own = fields.map(keyOf).find((other) => other && withoutId(toSnakeCase(other)) === toSnakeCase(key));
  const reference = `"references": "${target}"${unique}`;
  return own
    ? `Remove it, and add ${reference} to the dbConfig of the field "${own}".`
    : `Remove it, and add a field: { "key": "${key}Id", "dbConfig": { "type": "uuid", ${reference} } }`;
};

/** What's wrong between the parts of one entity: repeated keys and columns, and names of fields it doesn't have. */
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

  // Indexes and titleFields name fields by key or by column. A misshapen field still counts, by the names it has.
  const names = new Set(["id", ...added.flatMap((field) => [field.key, field.dbConfig.columnName])]);
  for (const field of written) {
    const key = keyOf(field);
    if (key) names.add(key).add(toSnakeCase(key));
    const columnName = property(property(field, "dbConfig"), "columnName");
    if (typeof columnName === "string") names.add(columnName);
  }
  const checkNames = (list: unknown, at: Path) =>
    listOf(list).forEach((name, place) => {
      const path: Path = [...at, place];
      if (typeof name !== "string" || !isWellFormed(path) || names.has(name)) return;
      const meant = closest(name, [...names]);
      report(path, `there's no field "${name}"${meant ? `. Did you mean "${meant}"?` : ""}`);
    });
  listOf(property(dbConfig, "indexes")).forEach((index, position) => {
    checkNames(property(index, "fields"), ["dbConfig", "indexes", position, "fields"]);
  });
  const titleFields = property(property(definition, "display"), "titleFields");
  checkNames(titleFields, ["display", "titleFields"]);
  listOf(titleFields).forEach((name, place) => {
    const [, field] = [...columns].find(([column, { key }]) => column === name || key === name) ?? [];
    const isReference = field?.dbConfig.references !== undefined;
    if (!isReference && field?.dbConfig.type !== "jsonb") return;
    report(
      ["display", "titleFields", place],
      `"${name}" holds ${isReference ? "another record's id" : "JSON"}, which doesn't tell people what record this is. Use text, a number or a date.`,
    );
  });

  const ownKey = keyOf(definition) ?? "";
  listOf(property(definition, "relations")).forEach((relation, index) => {
    report(["relations", index], `relations aren't used any more. ${insteadOf(relation, ownKey, written)}`);
  });
};

/** What an entity is called and has as its id, for the fields that refer to it. */
type Target = { key: string; table?: string; idType?: IDbColumnType };

/** The entities that fields can refer to, by key. */
const findTargets = (shapes: readonly Shape[]): Map<string, Target> => {
  const targets = new Map<string, Target>();
  for (const { corrected } of shapes) {
    const key = keyOf(corrected);
    if (!key || targets.has(key)) continue;
    const tableName = property(property(corrected, "dbConfig"), "tableName");
    const id = listOf(property(corrected, "fields")).find((field) => keyOf(field) === "id");
    const idType = id === undefined ? "uuid" : property(property(id, "dbConfig"), "type");
    targets.set(key, {
      key,
      table: typeof tableName === "string" ? tableName : toSnakeCase(key),
      ...(ID_TYPES.includes(idType as IDbColumnType) && { idType: idType as IDbColumnType }),
    });
  }
  return targets;
};

/** What's wrong with a well-formed field's reference, given the entity that it's to. */
const checkTarget = (field: FieldDefinition, targets: Map<string, Target>, isPartial: boolean, report: Report) => {
  const { type, references } = field.dbConfig;
  if (references === undefined || field.key === "id") return;
  const target = targets.get(references);
  if (!target) {
    if (isPartial) return; // It may be among the ones that aren't here.
    const keys = [...targets.keys()];
    const meant = [...targets.values()].find(({ table }) => table === references)?.key ?? closest(references, keys);
    const others = keys.length === 1 ? `The only entity is ${keys[0]}.` : `The entities are ${keys.join(", ")}.`;
    const instead = meant ? `Did you mean "${meant}"?` : others;
    report(["dbConfig", "references"], `there's no entity "${references}"${keys.length ? `. ${instead}` : ""}`);
  } else if (target.idType && target.idType !== type && ID_TYPES.includes(type)) {
    report(
      ["dbConfig", "type"],
      `holds the id of a record of "${references}", which is ${withArticle(target.idType)}, not ${withArticle(type)}. Use ${target.idType}.`,
    );
  }
};

export type CheckOptions = {
  /** Whether these may not be all of the project's entities. A field can then refer to one that isn't here. */
  partial?: boolean;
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
  { partial = false }: CheckOptions = {},
): EntityProblem[] => {
  const shapes = definitions.map(checkShape);
  const targets = findTargets(shapes);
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
      const reportField: Report = (path, message) => report(["fields", index, ...path], message);
      checkField(field as FieldDefinition, reportField);
      checkTarget(field as FieldDefinition, targets, partial, reportField);
    });
    checkEntity(corrected, isWellFormed, report);

    // The entity's own problems first, then each field's together, in order.
    const lists = ["fields", "relations"];
    const order = ({ at: [list, index] }: { at: Path }) => [lists.indexOf(String(list)), Number(index) || 0];
    found.sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1]);
    return found.map(({ problem }) => problem);
  });
};

/**
 * Things in valid definitions that still work over the API, but keep the admin panel's create form from succeeding —
 * such as a required field that is hidden or read-only with no default and not filled in by Postgres.
 */
export const findEntityWarnings = (entities: readonly IEntity[]): string[] =>
  entities.flatMap((entity) =>
    entity.fields
      .filter(
        (field) => (field.inputOptions.hidden || field.inputOptions.readOnly) && isRequiredOnCreate(entity, field),
      )
      .map(
        (field) =>
          `${entity.key}, field "${field.key}": the create form leaves it out, and the API requires it. Make it nullable, add a default, or let people edit it.`,
      ),
  );
