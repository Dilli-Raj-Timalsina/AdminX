import { z } from "zod";

import { MAX_IDENTIFIER_LENGTH, isIdentifier } from "../core/sql";
import { COLUMN_TYPES, INPUT_TYPES, entitySchema } from "./schema";

// What's wrong with the shape of a definition: properties that are missing, unknown or in the wrong place, and values
// of the wrong type. Definitions are often written by AI agents and in JSON files, which no compiler checks, so each
// message says what to write instead.

export type Path = Array<string | number>;
export type Finding = { path: Path; message: string };

type Issue = z.core.$ZodIssue;

export const startsWith = (path: Path, prefix: Path): boolean => prefix.every((part, index) => path[index] === part);

/** "a, b or c" */
export const listOr = (words: readonly string[]): string =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;

/**
 * Why a name can't be a table or column name, or undefined when it can. Postgres names in AdminX are plain
 * identifiers, the same rule `quoteIdent` enforces.
 */
export const identifierProblem = (name: string): string | undefined => {
  if (!isIdentifier(name)) return "may use only letters, digits and underscores, and must start with a letter or _";
  if (name.length > MAX_IDENTIFIER_LENGTH) {
    return `is ${name.length} characters long, and may have at most ${MAX_IDENTIFIER_LENGTH}`;
  }
  return undefined;
};

/** Text for a message, cut short when it's long. */
const quote = (text: string): string => JSON.stringify(text.length > 80 ? `${text.slice(0, 80)}…` : text);

const describeValue = (value: unknown): string => {
  if (typeof value === "string") return `the text ${quote(value)}`;
  if (typeof value === "function") return "a function";
  if (Array.isArray(value)) return "a list";
  if (typeof value === "object" && value !== null) return value instanceof RegExp ? "a RegExp" : "an object";
  return String(value);
};

/** Where `other` names what this format calls something else: other tools' names, by the name to use here. */
type OtherNames = ReadonlyArray<readonly [use: string, others: string]>;

const OTHER_COLUMN_TYPES: OtherNames = [
  ["varchar", "string str character slug phone"],
  ["varchar with inputOptions.selectOptions", "enum select"],
  ["varchar with saveOptions.format", "email url"],
  ["text", "longtext mediumtext textarea markdown richtext html"],
  ["integer", "int int4 int8 bigint long serial bigserial"],
  ["smallint", "int2 tinyint smallserial"],
  ["integer or float", "number"],
  ["float", "decimal numeric double doubleprecision real money currency float4 float8"],
  ["boolean", "bool bit checkbox"],
  ["timestamptz", "datetime timestampwithtimezone"],
  ["jsonb", "json object array list map"],
  ["uuid", "guid"],
];

const OTHER_INPUT_TYPES: OtherNames = [
  ["text", "string varchar input email url tel"],
  ["textarea", "longtext markdown richtext"],
  ["checkbox", "boolean bool switch toggle"],
  ["select", "dropdown radio enum combobox"],
  ["multi-select", "checkboxes tags"],
  ["number", "integer smallint int float decimal currency"],
  ["date", "datetime datetimelocal timestamp timestamptz"],
  ["json", "jsonb object"],
];

/** A name after a dot is only for a property inside that group: "dbConfig.name" is `name` in `dbConfig`. */
const OTHER_FIELD_PROPERTIES: OtherNames = [
  ["key", "name"],
  ["dbConfig.type", "datatype columntype"],
  ["dbConfig.columnName", "column dbConfig.name dbConfig.column"],
  ["dbConfig.nullable", "optional"],
  ["dbConfig.indexed", "index"],
  ["dbConfig.references", "foreignkey ref relation relatedto relationto belongsto targetentitykey target"],
  ["inputOptions.type", "input inputtype widget"],
  ["inputOptions.label", "title displayname"],
  ["inputOptions.helpText", "description help hint comment"],
  ["inputOptions.selectOptions", "options choices enum enumvalues values allowedvalues"],
  ["saveOptions.min", "minimum"],
  ["saveOptions.max", "maximum"],
  ["saveOptions.maxLength", "length size"],
  ["saveOptions.pattern", "regex regexp"],
  ["saveOptions", "validation validations rules constraints"],
];

const OTHER_ENTITY_PROPERTIES: OtherNames = [
  ["key", "name"],
  ["dbConfig.tableName", "table dbConfig.name dbConfig.table"],
  ["display.singularName", "label title singular display.name"],
  ["display.pluralName", "plural"],
  ["display.titleFields", "titlefield display.title recordtitle useastitle labelfield mainfield displayfield"],
  ["fields", "columns properties attributes"],
];

/** For the objects in a list inside a group: the options of a select, and the indexes. */
const OTHER_ITEM_PROPERTIES: OtherNames = [
  ["label", "text name title"],
  ["value", "id key"],
  ["fields", "columns keys"],
];

/** What this format doesn't have, and what to do instead. */
const NOT_SUPPORTED: OtherNames = [
  [
    'The primary key is the field with the key "id". AdminX adds a uuid one when no field has it.',
    "primarykey primary",
  ],
  ["Columns can't be empty unless dbConfig.nullable is true, so leave it out.", "notnull"],
  ["There are no default values yet: leave it out, and send a value on create.", "default defaultvalue"],
  [
    "The other entity has a field that references this one, and that's all it takes, so leave it out.",
    "hasmany hasone onetomany backref inverse mappedby",
  ],
  [
    "For any number of records on both sides, add an entity for the links between them, with a field that references each side.",
    "manytomany belongstomany through jointable",
  ],
];

/** Letters and digits only, so "read_only", "ReadOnly" and "readOnly" are the same name. */
const squash = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");

const findOther = (names: OtherNames, other: string): string | undefined =>
  names.find(([, others]) => others.split(" ").includes(other))?.[0];

/** How many letters to add, remove, change or swap to get from one word to the other. */
const editDistance = (a: string, b: string): number => {
  let [beforePrevious, previous] = [[] as number[], Array.from({ length: b.length + 1 }, (_, index) => index)];
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      current[j] = Math.min(change, previous[j] + 1, current[j - 1] + 1);
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      if (swapped) current[j] = Math.min(current[j], beforePrevious[j - 2] + 1);
    }
    [beforePrevious, previous] = [previous, current];
  }
  return previous[b.length];
};

/** The candidate a misspelled word is most likely meant to be, if one is close enough. */
export const closest = (word: string, candidates: readonly string[]): string | undefined => {
  const wanted = squash(word);
  // No name is longer, and comparing long texts letter by letter would take long.
  if (wanted.length > MAX_IDENTIFIER_LENGTH) return undefined;
  const allowed = Math.max(1, Math.floor(wanted.length / 3));
  let best: { candidate: string; distance: number } | undefined;
  for (const candidate of candidates) {
    const target = squash(candidate.slice(candidate.lastIndexOf(".") + 1));
    if (Math.abs(target.length - wanted.length) > allowed) continue;
    const distance = editDistance(wanted, target);
    if (distance <= allowed && (!best || distance < best.distance)) best = { candidate, distance };
  }
  return best?.candidate;
};

const unwrap = (schema: unknown): unknown => (schema instanceof z.ZodOptional ? unwrap(schema.unwrap()) : schema);

/** The schema of the value at a path. */
const schemaAt = (path: Path): z.ZodType | undefined => {
  let schema: unknown = entitySchema();
  for (const part of path) {
    const parent = unwrap(schema);
    if (parent instanceof z.ZodArray) schema = parent.element;
    else if (parent instanceof z.ZodObject && Object.hasOwn(parent.shape, part)) schema = parent.shape[part];
    else return undefined;
  }
  return schema as z.ZodType;
};

const propertiesAt = (path: Path): string[] => {
  const schema = unwrap(schemaAt(path));
  return schema instanceof z.ZodObject ? Object.keys(schema.shape) : [];
};

const valueAt = (root: unknown, path: Path): unknown =>
  path.reduce<any>((value, part) => (value === null || value === undefined ? undefined : value[part]), root);

/** The start of the path of the field or entity that a path is in: ["fields", 0] or []. */
const ownerOf = (path: Path): Path => (path[0] === "fields" ? path.slice(0, 2) : []);

/**
 * Where a property that isn't in the format belongs, as a path within its field or entity such as "dbConfig.type": the
 * property with this name in another group, the one that other tools call this, or the one with the closest spelling.
 */
const meantProperty = (owner: Path, group: string | undefined, name: string): string | undefined => {
  const own = propertiesAt(group ? [...owner, group] : owner).map((property) =>
    group ? `${group}.${property}` : property,
  );
  const groups = propertiesAt(owner).filter((property) => property !== group);
  const elsewhere = groups.flatMap((other) =>
    propertiesAt([...owner, other]).map((property) => `${other}.${property}`),
  );
  const sameName = (candidate: string) => squash(candidate.slice(candidate.lastIndexOf(".") + 1)) === squash(name);
  const others = owner.length ? OTHER_FIELD_PROPERTIES : OTHER_ENTITY_PROPERTIES;
  return (
    [...own, ...elsewhere].find(sameName) ??
    (group && findOther(others, `${group}.${squash(name)}`)) ??
    findOther(others, squash(name)) ??
    closest(name, own) ??
    closest(name, elsewhere)
  );
};

/** The property of an option or an index that a name which isn't in the format is meant to be. */
const meantItemProperty = (item: Path, name: string): string | undefined => {
  const properties = propertiesAt(item);
  const other = findOther(OTHER_ITEM_PROPERTIES, squash(name));
  return closest(name, properties) ?? properties.find((property) => property === other);
};

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What to say about a property that isn't in the format, and the place its value belongs in, when that's free. */
const explainUnknown = (root: unknown, path: Path): { message: string; use?: Path } => {
  const parent = path.slice(0, -1);
  const name = String(path[path.length - 1]);
  const unsupported = findOther(NOT_SUPPORTED, squash(name));
  if (unsupported) return { message: `unknown property. ${unsupported}` };

  const owner = ownerOf(parent);
  const inside = parent.slice(owner.length);
  const isInGroup = inside.length <= 1;
  const meant = isInGroup
    ? meantProperty(owner, inside[0] as string | undefined, name)
    : meantItemProperty(parent, name);
  const use = meant && [...(isInGroup ? owner : parent), ...meant.split(".")];
  // It isn't the answer when the definition has that property as well.
  if (!use || valueAt(root, use) !== undefined) {
    return { message: `unknown property. The properties here are ${propertiesAt(parent).join(", ")}.` };
  }
  const isBesideIt = use.length === path.length && startsWith(use, parent);
  const message = `unknown property. ${isBesideIt ? `Did you mean "${use[use.length - 1]}"?` : `Use ${meant} instead.`}`;
  const group = valueAt(root, use.slice(0, -1));
  return group === undefined || isObject(group) ? { message, use } : { message };
};

const KINDS: Record<string, string> = {
  string: "text",
  number: "a number",
  int: "a whole number",
  boolean: "true or false",
  array: "a list",
  object: "an object",
};

/** "varchar(100)" → "varchar", "timestamp(6) with time zone" → "timestamp with time zone" */
const withoutArguments = (type: string): string => {
  const [start, end] = [type.indexOf("("), type.lastIndexOf(")")];
  return start >= 0 && end > start ? type.slice(0, start) + type.slice(end + 1) : type;
};

const explainChoice = (place: Path, values: readonly unknown[], value: unknown): string => {
  const choices = values.map(String);
  const [group, property] = place.slice(-2);
  const isType = property === "type" && (group === "dbConfig" || group === "inputOptions");
  if (!isType || typeof value !== "string") {
    return `must be ${listOr(isType ? choices : choices.map((choice) => `"${choice}"`))}, not ${describeValue(value)}`;
  }
  const [what, types, others] =
    group === "dbConfig"
      ? (["a column type", COLUMN_TYPES, OTHER_COLUMN_TYPES] as const)
      : (["an input type", INPUT_TYPES, OTHER_INPUT_TYPES] as const);
  // A length, as in varchar(100), isn't part of the type here.
  const base = withoutArguments(value);
  const meant = closest(base, types) ?? findOther(others, squash(base));
  const limit = meant === "varchar" && base !== value ? " Limit its length with saveOptions.maxLength." : "";
  const hint = meant ? `Did you mean ${meant}?${limit}` : `The types are ${choices.join(", ")}.`;
  return `${quote(value)} isn't ${what}. ${hint}`;
};

/** What to tell someone about one of Zod's issues with a definition whose properties all have the right names. */
const explain = (definition: unknown, issue: Issue): Finding => {
  const path = issue.path as Path;
  const value = valueAt(definition, path);
  const help = schemaAt(path)?.description;
  const withHelp = (message: string) => (help ? `${message}. ${help}` : message);
  if (value === undefined && path.length) return { path, message: withHelp("missing") };

  switch (issue.code) {
    case "invalid_type": {
      const message = `must be ${KINDS[issue.expected] ?? issue.expected}, not ${describeValue(value)}`;
      // Whoever mixes up text and an object needs to know what goes there, as in references: { entity: "users" }.
      const isMixedUp = issue.expected === "array" || issue.expected === "object" || isObject(value);
      return { path, message: isMixedUp ? withHelp(message) : message };
    }
    case "invalid_value":
      return { path, message: explainChoice(path, issue.values, value) };
    case "too_small": {
      const empty = issue.origin === "string" || issue.origin === "array";
      return { path, message: empty ? "can't be empty" : `must be ${issue.minimum} or more, not ${value}` };
    }
    case "too_big":
    case "invalid_format":
      // Only names have these rules. An empty one has been reported as too small, or is caught here.
      if (typeof value !== "string") return { path, message: issue.message };
      return { path, message: value ? `${quote(value)} ${identifierProblem(value)}` : "can't be empty" };
    case "custom":
      return {
        path,
        message: `must be a function, not ${describeValue(value)}. JSON can't hold functions: use the rules min, max, minLength, maxLength, pattern and format, or define the entity in TypeScript.`,
      };
    default:
      return { path, message: issue.message };
  }
};

const issuesWith = (definition: unknown): readonly Issue[] => entitySchema().safeParse(definition).error?.issues ?? [];

const unknownProperties = (definition: unknown): Path[] =>
  issuesWith(definition).flatMap((issue) =>
    issue.code === "unrecognized_keys" ? issue.keys.map((key) => [...(issue.path as Path), key]) : [],
  );

/** A copy with another value at this path, or none when it's undefined. The parts beside the path are shared. */
const replaceAt = (value: unknown, path: Path, replacement: unknown): unknown => {
  if (!path.length) return replacement;
  const [part, ...rest] = path;
  const copy: any = Array.isArray(value) ? [...value] : { ...(value as object) };
  const child = replaceAt(copy[part], rest, replacement);
  if (child === undefined) delete copy[part];
  else copy[part] = child;
  return copy;
};

export type Shape = {
  /** What's wrong. `path` is in the definition as it's written, and `at` is the same place in `corrected`. */
  problems: Array<Finding & { at: Path }>;
  /**
   * The definition with misnamed and misplaced properties where they belong, and without unknown ones. Checking this
   * one finds the mistakes that a wrong name would hide, so they can all be fixed at once.
   */
  corrected: unknown;
  /** The paths in `corrected` that are missing or have the wrong type. With none, it's an `EntityDefinition`. */
  broken: Path[];
  /** Where a path in `corrected` is in the definition as it's written. */
  written: (path: Path) => Path;
};

/** What's wrong with the shape of one definition, which can be anything. */
export const checkShape = (definition: unknown): Shape => {
  const problems: Shape["problems"] = [];
  const moves: Array<{ from: Path; to: Path }> = [];
  const written = (path: Path) =>
    moves.reduceRight((at, { from, to }) => (startsWith(at, to) ? [...from, ...at.slice(to.length)] : at), path);

  let corrected = definition;
  // A value that moves can hold unknown properties of its own, so look again until there are none.
  for (let unknown = unknownProperties(corrected); unknown.length; unknown = unknownProperties(corrected)) {
    for (const path of unknown) {
      const { message, use } = explainUnknown(corrected, path);
      problems.push({ path: written(path), at: path, message });
      const value = valueAt(corrected, path);
      corrected = replaceAt(corrected, path, undefined);
      if (!use) continue;
      corrected = replaceAt(corrected, use, value);
      moves.push({ from: path, to: use });
    }
  }

  // One problem for each value: a name can be too long as well as badly formed.
  const broken = new Map<string, Finding>();
  for (const issue of issuesWith(corrected)) {
    const at = JSON.stringify(issue.path);
    if (!broken.has(at)) broken.set(at, explain(corrected, issue));
  }
  for (const { path, message } of broken.values()) problems.push({ path: written(path), at: path, message });
  return { problems, corrected, broken: [...broken.values()].map(({ path }) => path), written };
};
