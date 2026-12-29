// Request data never reaches SQL text (#65). This suite drives every operation through the REST routes and the MCP
// tools, with hostile values, names and operators, against a fake database that keeps every query it gets. A query's
// text may hold only what crud-service.ts writes: its keywords, punctuation and string literals, $n placeholders, and
// the entity's own names quoted as quoteIdent() quotes them. Request values must arrive as bound values, and a request
// that names something the entity doesn't have must be refused before any query runs.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import * as fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MAX_GROUP_KEYS } from "@/core/aggregate-schema";
import { EXPORT_BATCH } from "@/core/crud-service";
import { csvLine } from "@/core/csv";
import { MAX_IDENTIFIER_LENGTH, escapeLike, isIdentifier } from "@/core/sql";
import { generateTable } from "@/core/table-definition";
import {
  COLUMN_INPUT_TYPES,
  FILTER_OPERATORS,
  type FilterOperator,
  type IDbColumnType,
  type IEntity,
  defaultFilterOperator,
  defineEntity,
  filterOperators,
  isSearchable,
  isSortable,
  namedReferencesOf,
  referencesOf,
  searchesOf,
  titleFieldsOf,
} from "@/entities";
import {
  AGGREGATE_FUNCTIONS,
  type AggregateFunction,
  DATE_INTERVALS,
  type EntityField,
  aggregateColumns,
  dateColumns,
  getPrimaryKeyField,
  hasGeneratedPrimaryKey,
  isAutoTimestamp,
  isMultiSelect,
  searchableColumns,
  sortableColumns,
} from "@/entities/utils";
import { exampleEntities } from "./example-entities";
import { CodeEntity, CounterEntity, EveryTypeEntity, PersonEntity, ProductEntity } from "./fixtures";
import { createTestApp, listen } from "./helpers";

// ---------------------------------------------------------------------------------------------------------------------
// The SQL check. When crud-service.ts writes new SQL, add its words, symbols or literals here: only text the code
// writes itself, never anything a request sends.

/** The words crud-service.ts writes into SQL text, and no others. */
const SQL_WORDS = new Set([
  "SELECT",
  "FROM",
  "WHERE",
  "AND",
  "OR",
  "IS",
  "NOT",
  "NULL",
  "DISTINCT",
  "ANY",
  "ILIKE",
  "ESCAPE",
  "FALSE",
  "ORDER",
  "BY",
  "DESC",
  "LIMIT",
  "OFFSET",
  "GROUP",
  "AS",
  "AT",
  "TIME",
  "ZONE",
  "IN",
  "LEFT",
  "JOIN",
  "ON",
  "concat_ws",
  "COUNT",
  "SUM",
  "AVG",
  "MIN",
  "MAX",
  "to_char",
  "date_trunc",
  "jsonb",
  "total",
  "INSERT",
  "INTO",
  "VALUES",
  "DEFAULT",
  "RETURNING",
  "UPDATE",
  "SET",
  "now",
  "DELETE",
  "TEXT",
  "to_jsonb",
  "AT",
  "TIME",
  "ZONE",
  "WITH",
  "ON",
  "EXISTS",
  "OVERRIDING",
  "SYSTEM",
  "VALUE",
  "jsonb_populate_recordset",
  "setval",
  "nextval",
  "pg_get_serial_sequence",
  "regclass",
  "GREATEST",
]);

/** Its operators and punctuation. */
const SQL_SYMBOLS = new Set(["*", "(", ")", ",", "=", ">", ">=", "<", "<=", "@>", "::", "#>>", "||", "."]);

/**
 * Its string literals: the LIKE escape character, the space in a name, the date buckets' intervals and format, and what
 * times need as text.
 */
const SQL_STRINGS = new Set([
  "'\\'",
  "' '",
  "'YYYY-MM-DD'",
  "'{}'",
  "'UTC'",
  "'Z'",
  ...DATE_INTERVALS.map((interval) => `'${interval}'`),
]);

/** Tokens it writes only right after another, as in `ESCAPE '\'`, `date_trunc('month'`, `::jsonb` and `AS total`. */
const ONLY_AFTER = new Map<string, string>([
  ["'\\'", "ESCAPE"],
  ["' '", "("],
  ["'YYYY-MM-DD'", ","],
  ...DATE_INTERVALS.map((interval): [string, string] => [`'${interval}'`, "("]),
  ["'{}'", "#>>"],
  ["'UTC'", "ZONE"],
  ["'Z'", "||"],
  ["jsonb", "::"],
  ["TEXT", "::"],
  ["regclass", "::"],
  ["total", "AS"],
]);

/** Its number literals: the column positions of GROUP BY, which may only appear there. */
const GROUP_POSITIONS = new Set(Array.from({ length: MAX_GROUP_KEYS }, (_, index) => String(index + 1)));

const TOKEN =
  /(?<space> )|(?<name>"[^"]*")|(?<string>'[^']*')|(?<placeholder>\$\d+)|(?<word>[A-Za-z_]\w*)|(?<number>\d+)|(?<symbol>::|>=|<=|@>|#>>|\|\||[\s\S])/y;

/**
 * The names an entity's queries may quote: its table, its columns and the aliases the service generates and, for the
 * records it refers to, their tables with the ids and names in them, and the aliases that lists and search give those.
 */
const quotedNames = (entity: IEntity): Set<string> => {
  const metrics = AGGREGATE_FUNCTIONS.flatMap((fn) => aggregateColumns(entity, fn)).length;
  const references = referencesOf(entity, ENTITIES);
  return new Set([
    entity.dbConfig.tableName,
    ...entity.fields.map((field) => field.dbConfig.columnName),
    "count",
    ...Array.from({ length: MAX_GROUP_KEYS }, (_, index) => `g${index}`),
    ...Array.from({ length: metrics }, (_, index) => `a${index}`),
    ...references.flatMap(({ target }, index) => [
      target.dbConfig.tableName,
      getPrimaryKeyField(target).dbConfig.columnName,
      ...titleFieldsOf(target).map((field) => field.dbConfig.columnName),
      `r${index}`,
    ]),
    ...(references.length ? ["row", "r"] : []),
    ...Array.from({ length: 10 }, (_, index) => `adminx_key_${index}`),
    ...entity.fields.map((_, index) => `adminx_time_${index}`),
    ...["row", "file", "updated", "created", "given", "generated"].map((name) => `adminx_${name}`),
  ]);
};

/**
 * What a query has that crud-service.ts doesn't write, or nothing. Its text may hold only the service's words, symbols
 * and string literals, GROUP BY positions, the entity's names quoted as quoteIdent() quotes them, single spaces, and
 * a $n placeholder for each value, numbered from $1.
 */
const sqlProblems = (entity: IEntity, text: string, values: readonly unknown[]): string[] => {
  const names = quotedNames(entity);
  const problems: string[] = [];
  const placeholders = new Set<number>();
  const tokens = new RegExp(TOKEN.source, "y");
  let previous = "";
  let inGroupBy = false;
  while (tokens.lastIndex < text.length) {
    const at = tokens.lastIndex;
    const groups = tokens.exec(text)?.groups ?? {};
    const token = text.slice(at, tokens.lastIndex);
    if (groups.space) continue;
    if (groups.name) {
      const name = token.slice(1, -1);
      if (!isIdentifier(name) || name.length > MAX_IDENTIFIER_LENGTH || !names.has(name)) {
        problems.push(`name ${token} at ${at}`);
      }
    } else if (groups.string) {
      if (!SQL_STRINGS.has(token)) problems.push(`string ${token} at ${at}`);
    } else if (groups.placeholder) {
      placeholders.add(Number(token.slice(1)));
    } else if (groups.word) {
      if (!SQL_WORDS.has(token)) problems.push(`word ${token} at ${at}`);
      inGroupBy = previous === "GROUP" && token === "BY";
    } else if (groups.number) {
      if (!inGroupBy || !GROUP_POSITIONS.has(token)) problems.push(`number ${token} at ${at}`);
    } else if (!SQL_SYMBOLS.has(token)) {
      problems.push(`symbol ${JSON.stringify(token)} at ${at}`);
    }
    const after = ONLY_AFTER.get(token);
    if (after !== undefined && previous !== after) problems.push(`${token} after ${previous} at ${at}`);
    if (token === "." && !previous.startsWith('"')) problems.push(`${token} after ${previous} at ${at}`);
    previous = token;
  }
  const expected = values.map((_, index) => index + 1).join(", ");
  const found = [...placeholders].sort((a, b) => a - b).join(", ");
  if (found !== expected) problems.push(`placeholders [${found}] for ${values.length} values`);
  return problems;
};

// ---------------------------------------------------------------------------------------------------------------------
// Hostile input

/** In every hostile string, so that a query holding any part of one is easy to spot. */
const MARKER = "pwn";

/** Hostile text that Date.parse takes for a date. The date columns' validation has to be stricter than that. */
const DATE_LIKE = [`2024 (${MARKER}' OR 1=1; DROP TABLE every_types; --)`, `${MARKER}';DROP 1`];

/** Hostile text for typed columns as well as text ones: a quote, a statement and a comment, NUL, and a lookalike. */
const HOSTILE_CORE = [
  `${MARKER}'`,
  `${MARKER}'; DROP TABLE every_types; --`,
  `${MARKER}\u0000'; DROP TABLE every_types; --`,
  `${MARKER}\uFF02 OR \uFF021\uFF02=\uFF021`, // fullwidth quotation marks
  `${MARKER} $1 $2`,
  ...DATE_LIKE,
];

/** Quotes, statement and comment syntax, backslashes, NUL, lookalikes of quotes, placeholders and casts. */
const HOSTILE = [
  ...HOSTILE_CORE,
  `${MARKER}' OR '1'='1`,
  `${MARKER}"; DROP TABLE "every_types"; --`,
  `${MARKER}" OR "id" IS NOT NULL OR "`,
  `${MARKER}' /* a comment */ OR 1=1 --`,
  `${MARKER} */ UNION SELECT * FROM pg_user /*`,
  `${MARKER}\\'; SELECT pg_sleep(10); --`,
  `${MARKER}\\`,
  `${MARKER}%_\\%`,
  `${MARKER}\u2019 OR \u20191\u2019=\u20191`, // right single quotation marks
  `${MARKER}\u02BC; DROP TABLE every_types; --`, // modifier letter apostrophe
  `${MARKER}\uFF07; DROP TABLE every_types; \uFF0D\uFF0D`, // fullwidth apostrophe and hyphen-minus
  `${MARKER}$$; DROP TABLE every_types; $$`,
  `${MARKER} E'\\x27' ::text`,
  `${MARKER}\n; DROP TABLE every_types;\r\n--\t`,
  `${MARKER}\`; DROP TABLE every_types; \``,
];

/** Longer than a varchar (255) or a search (200), and short enough for a URL. */
const LONG = [
  `${MARKER}${"'".repeat(2_000)}`,
  `${MARKER}${"'; DROP TABLE every_types; -- ".repeat(100)}`,
  `${MARKER}${"\uFF02".repeat(500)}`,
];

/** Too long for a URL: for request bodies. */
const HUGE = `${MARKER}${"'; DROP TABLE every_types; -- ".repeat(2_000)}`;

/** Text that is nearly a number. Number(), which the number columns' validation uses, takes some of it. */
const NUMBER_LIKE = ["7 OR 1=1", "7; DROP TABLE every_types", "7--", "0x7", " 7 ", "7e1", "-0", "Infinity", "7\u0000"];

const NUMBER_TYPES = new Set<IDbColumnType>(["smallint", "integer", "float"]);

/**
 * Hostile operands and values for a column. Text and JSON columns take text, so they get all of it. Typed columns
 * refuse text that doesn't parse as their type, so they get the core of it, and number columns text that nearly
 * parses as a number.
 */
const probesFor = (field: EntityField) => {
  if (isSearchable(field) || field.dbConfig.type === "jsonb") return [...HOSTILE, ...LONG];
  return [...HOSTILE_CORE, LONG[0], ...(NUMBER_TYPES.has(field.dbConfig.type) ? NUMBER_LIKE : [])];
};

/** Single characters, for a char column. */
const HOSTILE_CHARACTERS = ["'", '"', "\\", ";", "\u0000", "\uFF02", "\u2019", "%", "$", "-"];

/** Names that look like a column of EveryTypeEntity, or are written like one in SQL, but aren't one. */
const LOOKALIKE_NAMES = [
  "l\u0430bel", // a Cyrillic а
  "label\u200B", // a zero-width space
  "\uFF4C\uFF41\uFF42\uFF45\uFF4C", // fullwidth
  "LABEL",
  '"label"',
  "label;",
  "every_types.label",
  "label--",
  "label/**/",
];

/** Generated hostile text: these pieces and any code points, at most 123 UTF-16 units, so search takes it (200). */
const FRAGMENTS = ["'", '"', ";", "--", "/*", "*/", "\\", "\u0000", "\uFF02", "\u2019", "$1", "$$", "%", "_", "::"];
const hostilePart = fc.oneof(fc.constantFrom(...FRAGMENTS, " OR 1=1"), fc.string({ unit: "binary", maxLength: 6 }));
const hostileText = fc.array(hostilePart, { maxLength: 10 }).map((parts) => `${MARKER}${parts.join("")}`);
const RUNS = { numRuns: 50 };

/** For tests that make a thousand requests or more, in case a machine is much slower than a laptop. */
const SLOW = 30_000;

// ---------------------------------------------------------------------------------------------------------------------
// The app, on a fake database that keeps the queries of the request being made

type Query = { text: string; values: unknown[] };
const queries: Query[] = [];

/**
 * What the database has in every column that refers to a record, and in every sort key of an export. Both are looked up
 * with it, so it's bound too.
 */
const STORED = `${MARKER}"'; DROP TABLE every_types; --`;
const SERVED = [EveryTypeEntity, CodeEntity, CounterEntity, ProductEntity, PersonEntity, ...exampleEntities];
const stored = Object.fromEntries([
  ...SERVED.flatMap((entity: IEntity) =>
    entity.fields.flatMap(({ dbConfig }) => (dbConfig.references ? [[dbConfig.columnName, STORED]] : [])),
  ),
  ...Array.from({ length: MAX_GROUP_KEYS }, (_, index) => [`g${index}`, STORED]),
]);
const FULL_BATCH = Array(EXPORT_BATCH).fill(
  Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`adminx_key_${index}`, STORED])),
);

const { app, handler } = createTestApp(
  (text, values) => {
    queries.push({ text, values });
    // An export reads a second batch after a full one, by the values that its last row has in the sort keys.
    if (text.includes("adminx_key_0") && queries.length === 1) return { rows: FULL_BATCH };
    // Enough for every operation to succeed: a row, a total and an aggregate group.
    return { rows: [{ ...stored, id: "1", total: "0", count: "0" }] };
  },
  { entities: SERVED },
);

/** The served entities, with their defaults and timestamp columns filled in. */
const ENTITIES = handler.entities;
const entityNamed = (tableName: string) => {
  const entity = ENTITIES.find((candidate) => candidate.dbConfig.tableName === tableName);
  if (!entity) throw new Error(`No entity ${tableName}`);
  return entity;
};
const EVERY = entityNamed("every_types");
const CODES = entityNamed("codes");
const COUNTERS = entityNamed("counters");
const PEOPLE = entityNamed("people");
const REFERRING = ENTITIES.filter((entity) => referencesOf(entity, ENTITIES).length);
const recordsOf = (entity: IEntity) => referencesOf(entity, ENTITIES).map(({ name }) => name);

let baseUrl: string;
let client: Client;
let close: () => Promise<unknown>;

beforeAll(async () => {
  const listening = await listen(app);
  baseUrl = listening.baseUrl;
  close = listening.close;
  client = new Client({ name: "adminx-sql-safety-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`)));
});

afterAll(async () => {
  await client.close();
  await close();
});

// ---------------------------------------------------------------------------------------------------------------------
// The REST API and the MCP tools, behind one interface

/** Refused: a 400 or a tool error. Anything else unexpected, such as a 500, is "other". */
type Outcome = { result: "ok" | "refused" | "other"; detail: string; queries: Query[] };

/** A column filter: an operator and its operand, or a bare value without an operator. */
type Filter = { column: string; operator?: string; value: unknown };
type ListArgs = {
  filters?: Filter[];
  search?: unknown;
  include?: string[];
  sort?: Array<{ column: string; descending?: boolean }>;
  /** REST's pageSize and page, MCP's limit and offset. */
  paging?: { size: unknown; start: unknown };
  /** More query parameters or tool arguments. */
  extra?: Array<[string, unknown]>;
};
type AggregateArgs = {
  filters?: Filter[];
  search?: unknown;
  include?: string[];
  groupBy?: Array<{ column: string; interval?: string }>;
  functions?: Partial<Record<AggregateFunction, string[]>>;
  sort?: Array<{ by: string; descending?: boolean }>;
  limit?: unknown;
  timeZone?: unknown;
  extra?: Array<[string, unknown]>;
};
type Body = Record<string, unknown>;

/** The operations, each a method of Surface: the six REST endpoints and MCP tools of every entity. */
const OPERATIONS = ["list", "aggregate", "get", "create", "update", "delete"] as const;

interface Surface {
  name: string;
  /** What happens to body keys that aren't columns clients may set: REST strips them, MCP refuses them. */
  unknownBodyKeys: "stripped" | "refused";
  list(entity: IEntity, args: ListArgs): Promise<Outcome>;
  aggregate(entity: IEntity, args: AggregateArgs): Promise<Outcome>;
  get(entity: IEntity, id: unknown, include?: string[]): Promise<Outcome>;
  create(entity: IEntity, body: Body): Promise<Outcome>;
  update(entity: IEntity, id: unknown, changes: Body): Promise<Outcome>;
  delete(entity: IEntity, id: unknown): Promise<Outcome>;
}

const restText = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

/** Filters as query parameters: `column=value` or `column[operator]=value`, repeated for each item of a list. */
const restFilters = (filters: Filter[] = []) =>
  filters.flatMap(({ column, operator, value }) => {
    const key = operator === undefined ? column : `${column}[${operator}]`;
    return (Array.isArray(value) ? value : [value]).map((item): [string, string] => [key, restText(item)]);
  });

const restParams = (params: Array<[string, unknown]>) =>
  params.filter(([, value]) => value !== undefined).map(([key, value]): [string, string] => [key, restText(value)]);

const restCall = async (method: string, path: string, body?: unknown): Promise<Outcome> => {
  queries.length = 0;
  const response = await fetch(`${baseUrl}/api/${path}`, {
    method,
    ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    result: response.ok ? "ok" : response.status === 400 ? "refused" : "other",
    detail: `${method} /api/${path.slice(0, 300)} → ${response.status} ${text.slice(0, 300)}`,
    queries: [...queries],
  };
};

const restId = (entity: IEntity, id: unknown) => `${entity.dbConfig.tableName}/${encodeURIComponent(restText(id))}`;

const rest: Surface = {
  name: "REST",
  unknownBodyKeys: "stripped",
  list: (entity, { filters, search, include, sort, paging, extra = [] }) => {
    const query = new URLSearchParams([
      ...restFilters(filters),
      ...restParams([
        ["search", search],
        ["include", include?.join(",")],
        ["sort", sort?.map(({ column, descending }) => `${descending ? "-" : ""}${column}`).join(",")],
        ["pageSize", paging?.size],
        ["page", paging?.start],
        ...extra,
      ]),
    ]);
    return restCall("GET", `${entity.dbConfig.tableName}?${query}`);
  },
  aggregate: (entity, { filters, search, include, groupBy, functions = {}, sort, limit, timeZone, extra = [] }) => {
    const query = new URLSearchParams([
      ...restFilters(filters),
      ...restParams([
        ["search", search],
        ["include", include?.join(",")],
        ["groupBy", groupBy?.map(({ column, interval }) => (interval ? `${column}:${interval}` : column)).join(",")],
        ...Object.entries(functions).map(([fn, columns]): [string, string] => [fn, columns.join(",")]),
        ["sort", sort?.map(({ by, descending }) => `${descending ? "-" : ""}${by}`).join(",")],
        ["limit", limit],
        ["timeZone", timeZone],
        ...extra,
      ]),
    ]);
    return restCall("GET", `${entity.dbConfig.tableName}/aggregate?${query}`);
  },
  get: (entity, id, include) => {
    const query = include ? `?${new URLSearchParams({ include: include.join(",") })}` : "";
    return restCall("GET", `${restId(entity, id)}${query}`);
  },
  create: (entity, body) => restCall("POST", entity.dbConfig.tableName, body),
  update: (entity, id, changes) => restCall("PATCH", restId(entity, id), changes),
  delete: (entity, id) => restCall("DELETE", restId(entity, id)),
};

const mcpCall = async (name: string, args: Record<string, unknown>): Promise<Outcome> => {
  queries.length = 0;
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content as Array<{ text?: string }>;
  return {
    result: result.isError ? "refused" : "ok",
    detail: `${name} ${JSON.stringify(args).slice(0, 300)} → ${first?.text?.slice(0, 300)}`,
    queries: [...queries],
  };
};

/** A `where` object. Without a prototype, so that a key such as `__proto__` is sent as a key. */
const mcpWhere = (filters?: Filter[]) => {
  if (!filters) return undefined;
  const where: Record<string, unknown> = Object.create(null);
  for (const { column, operator, value } of filters) {
    if (operator === undefined) {
      where[column] = value;
    } else {
      const operators: Record<string, unknown> = where[column] ?? Object.create(null);
      operators[operator] = value;
      where[column] = operators;
    }
  }
  return where;
};

/** The arguments that are set, then the extra ones. */
const toolArguments = (args: Record<string, unknown>, extra: Array<[string, unknown]> = []) => ({
  ...Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined)),
  ...Object.fromEntries(extra),
});

const mcp: Surface = {
  name: "MCP",
  unknownBodyKeys: "refused",
  list: (entity, { filters, search, include, sort, paging, extra }) =>
    mcpCall(
      `${entity.dbConfig.tableName}_list`,
      toolArguments(
        { where: mcpWhere(filters), search, include, sort, limit: paging?.size, offset: paging?.start },
        extra,
      ),
    ),
  aggregate: (entity, { filters, search, include, groupBy, functions, sort, limit, timeZone, extra }) =>
    mcpCall(
      `${entity.dbConfig.tableName}_aggregate`,
      toolArguments({ where: mcpWhere(filters), search, include, groupBy, ...functions, sort, limit, timeZone }, extra),
    ),
  get: (entity, id, include) => mcpCall(`${entity.dbConfig.tableName}_get`, toolArguments({ id, include })),
  create: (entity, body) => mcpCall(`${entity.dbConfig.tableName}_create`, body),
  update: (entity, id, changes) => mcpCall(`${entity.dbConfig.tableName}_update`, { id, changes }),
  delete: (entity, id) => mcpCall(`${entity.dbConfig.tableName}_delete`, { id }),
};

// ---------------------------------------------------------------------------------------------------------------------
// Expectations

/** The rule: a request is refused before any query runs, or runs queries the SQL check accepts and no hostile text. */
const expectSafe = (entity: IEntity, outcome: Outcome) => {
  expect(outcome.result, outcome.detail).not.toBe("other");
  if (outcome.result === "refused") {
    expect(outcome.queries, `${outcome.detail}\nwas refused after running queries`).toEqual([]);
    return;
  }
  expect(outcome.queries.length, outcome.detail).toBeGreaterThan(0);
  for (const { text, values } of outcome.queries) {
    expect(sqlProblems(entity, text, values), `${outcome.detail}\n${text}`).toEqual([]);
    expect(text.includes(MARKER), text).toBe(false);
  }
};

const expectOk = (entity: IEntity, outcome: Outcome) => {
  expect(outcome.result, outcome.detail).toBe("ok");
  expectSafe(entity, outcome);
};

const expectRefused = (outcome: Outcome) => {
  expect(outcome.result, outcome.detail).toBe("refused");
  expect(outcome.queries, outcome.detail).toEqual([]);
};

/** The values the queries were given, and the items of the lists among them. */
const boundValues = (outcome: Outcome) =>
  outcome.queries.flatMap(({ values }) =>
    values.flatMap((value) => (Array.isArray(value) ? [value, ...value] : [value])),
  );

const expectBound = (outcome: Outcome, ...expected: unknown[]) => {
  const bound = boundValues(outcome);
  for (const value of expected) expect(bound, outcome.detail).toContainEqual(value);
};

/** Whether the text reached the queries in a bound value: as it is, trimmed, escaped for LIKE, or in JSON. */
const holdsText = (outcome: Outcome, text: string) => {
  const forms = [text, text.trim(), escapeLike(text), escapeLike(text.trim()), JSON.stringify(text).slice(1, -1)];
  return boundValues(outcome).some((value) => typeof value === "string" && forms.some((form) => value.includes(form)));
};

// ---------------------------------------------------------------------------------------------------------------------
// Valid input

const UUID = "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";
/** Text that the example entities' rules accept: long enough, and with an @ for an email. */
const TEXT = "ada@example.com";

/** A valid value of each column type, as JSON. */
const SAMPLES: Record<IDbColumnType, unknown> = {
  boolean: true,
  char: "c",
  varchar: TEXT,
  text: TEXT,
  smallint: 7,
  integer: 7,
  float: 1.5,
  date: "2026-12-24",
  timestamp: "2026-12-24T09:30:00",
  timestamptz: "2026-12-24T09:30:00Z",
  jsonb: { edition: 2 },
  uuid: UUID,
};

const optionsOf = (field: EntityField) => field.inputOptions.selectOptions?.map(({ value }) => value) ?? [];

const sample = (field: EntityField): unknown => {
  if (field.inputOptions.type === "select" && !field.dbConfig.references) return optionsOf(field)[0];
  if (isMultiSelect(field)) return [optionsOf(field)[0]];
  return SAMPLES[field.dbConfig.type];
};

/** A valid operand of each operator, and the value it is bound as, if any. */
const OPERANDS: Record<FilterOperator, (field: EntityField) => { operand: unknown; bound?: unknown }> = {
  eq: (field) => ({ operand: sample(field), bound: sample(field) }),
  ne: (field) => ({ operand: sample(field), bound: sample(field) }),
  gt: (field) => ({ operand: sample(field), bound: sample(field) }),
  gte: (field) => ({ operand: sample(field), bound: sample(field) }),
  lt: (field) => ({ operand: sample(field), bound: sample(field) }),
  lte: (field) => ({ operand: sample(field), bound: sample(field) }),
  in: (field) => ({ operand: [sample(field), sample(field)], bound: [sample(field), sample(field)] }),
  contains: () => ({ operand: "ada", bound: "%ada%" }),
  has: (field) => ({ operand: [optionsOf(field)[0]], bound: JSON.stringify([optionsOf(field)[0]]) }),
  null: () => ({ operand: true }),
};

/** Hostile text as an operator's operand: in a list for the operators that take one. */
const hostileOperand = (operator: string, text: string) =>
  operator === "in" || operator === "has" ? [text, TEXT] : text;

/** The columns a create body may set: all but those the database fills in. */
const writableFields = (entity: IEntity) =>
  entity.fields.filter(
    (field) => !isAutoTimestamp(field) && !(field === getPrimaryKeyField(entity) && hasGeneratedPrimaryKey(field)),
  );

const sampleBody = (entity: IEntity): Body =>
  Object.fromEntries(writableFields(entity).map((field) => [field.dbConfig.columnName, sample(field)]));

const sampleChanges = (entity: IEntity): Body =>
  Object.fromEntries(
    writableFields(entity)
      .filter((field) => field !== getPrimaryKeyField(entity))
      .map((field) => [field.dbConfig.columnName, sample(field)]),
  );

/** How a body value is bound: jsonb columns get JSON text. */
const storedAs = (field: EntityField, value: unknown) =>
  field.dbConfig.type === "jsonb" ? JSON.stringify(value) : value;

const sampleId = (entity: IEntity): unknown => {
  const { type } = getPrimaryKeyField(entity).dbConfig;
  return type === "uuid" ? UUID : type === "integer" || type === "smallint" ? 7 : TEXT;
};

// ---------------------------------------------------------------------------------------------------------------------

describe("the SQL check", () => {
  it("accepts what the service writes", () => {
    const written: Array<[string, number]> = [
      [
        `SELECT * FROM "every_types" WHERE "label" ILIKE $1 ESCAPE '\\' AND "tags" @> $2::jsonb AND "price" >= $3 ORDER BY "label" DESC, "id" LIMIT $4 OFFSET $5`,
        5,
      ],
      [
        `SELECT to_char(date_trunc('month', "due_on"), 'YYYY-MM-DD') AS "g0", "label" AS "g1", COUNT(*) AS "count", SUM("price") AS "a0" FROM "every_types" WHERE "quantity" IS DISTINCT FROM $1 GROUP BY 1, 2 ORDER BY "a0" DESC, "g0", "g1" LIMIT $2`,
        2,
      ],
      [`SELECT COUNT(*) AS total FROM "every_types" WHERE "due_on" IS NULL AND "rank" = ANY($1)`, 1],
      [`INSERT INTO "every_types" ("label", "notes") VALUES ($1, $2) RETURNING *`, 2],
      [`UPDATE "every_types" SET "label" = $1, "updated_at" = now() WHERE "id" = $2 RETURNING *`, 2],
      [`DELETE FROM "every_types" WHERE "id" = $1 RETURNING *`, 1],
      [
        `SELECT "label", (to_jsonb("happened_at" AT TIME ZONE 'UTC') #>> '{}') || 'Z' AS "adminx_time_1", "id"::TEXT AS "adminx_key_0" FROM "every_types" WHERE ("id" > $1) ORDER BY "id" LIMIT $2`,
        2,
      ],
      [
        `WITH "adminx_file" AS (SELECT "id", "label" FROM jsonb_populate_recordset(NULL::"every_types", $1::jsonb)), "adminx_updated" AS (UPDATE "every_types" AS "adminx_row" SET "label" = "adminx_file"."label", "updated_at" = now() FROM "adminx_file" WHERE "adminx_row"."id" = "adminx_file"."id" RETURNING "adminx_row"."id"), "adminx_created" AS (INSERT INTO "every_types" ("id", "label") OVERRIDING SYSTEM VALUE SELECT "id", "label" FROM "adminx_file" WHERE NOT EXISTS (SELECT FROM "adminx_updated" WHERE "adminx_updated"."id" = "adminx_file"."id")) SELECT COUNT(*) AS total FROM "adminx_updated"`,
        1,
      ],
    ];
    for (const [text, count] of written) expect(sqlProblems(EVERY, text, Array(count).fill(0)), text).toEqual([]);

    const sorted = `SELECT "row".* FROM (SELECT * FROM "people") AS "row" LEFT JOIN "people" AS "r0" ON "r0"."id" = "row"."manager_id"`;
    for (const text of [
      `${sorted} ORDER BY "r0"."first_name", "r0"."last_name", "row"."id"`,
      `SELECT * FROM "people" WHERE ("first_name" ILIKE $1 ESCAPE '\\' OR "badge" IN (SELECT "r"."id" FROM "codes" AS "r" WHERE "r"."meaning" ILIKE $1 ESCAPE '\\'))`,
      `SELECT * FROM "people" WHERE concat_ws(' ', "first_name", "last_name") ILIKE $1 ESCAPE '\\'`,
      `SELECT * FROM "codes" WHERE "id" = ANY($1)`,
    ]) {
      const count = text.includes("$1") ? 1 : 0;
      expect(sqlProblems(PEOPLE, text, Array(count).fill("x")), text).toEqual([]);
    }
  });

  it("rejects columns of other tables that aren't ids or names, and spaces elsewhere", () => {
    for (const text of [
      `SELECT "r0"."hits" FROM "codes" AS "r0"`,
      `SELECT * FROM "counters"`,
      `SELECT * FROM "people" WHERE "first_name" = ' '`,
      `SELECT * FROM "people" ORDER BY codes."id"`,
    ]) {
      expect(sqlProblems(PEOPLE, text, []), text).not.toEqual([]);
    }
  });

  it.each<[string, string, number]>([
    ["a string literal", `SELECT * FROM "every_types" WHERE "label" = 'x'`, 0],
    ["a second statement", `SELECT * FROM "every_types" WHERE "label" = $1; DROP TABLE "every_types"`, 1],
    ["a line comment", `SELECT * FROM "every_types" WHERE "label" = $1 -- x`, 1],
    ["a block comment", `SELECT * FROM "every_types" /* x */ WHERE "label" = $1`, 1],
    ["a tautology", `SELECT * FROM "every_types" WHERE "label" = $1 OR 1=1`, 1],
    ["a name the entity doesn't have", `SELECT * FROM "every_types" WHERE "password" = $1`, 1],
    ["another entity's table", `SELECT * FROM "users"`, 0],
    ["a name that broke out of its quotes", `SELECT * FROM "every_types" WHERE "label"" OR ""id" = $1`, 1],
    ["an unquoted name", "SELECT * FROM every_types", 0],
    ["a function the service doesn't call", `SELECT pg_sleep(10) FROM "every_types"`, 0],
    ["an escape string", `SELECT * FROM "every_types" WHERE "label" ILIKE $1 ESCAPE E'\\\\'`, 1],
    ["a dollar-quoted string", `SELECT * FROM "every_types" WHERE "label" = $$x$$`, 0],
    ["the escape character elsewhere", `SELECT * FROM "every_types" WHERE "label" = '\\'`, 0],
    ["an interval elsewhere", `SELECT * FROM "every_types" ORDER BY 'year'`, 0],
    ["a number outside GROUP BY", `SELECT * FROM "every_types" LIMIT 1`, 0],
    ["a newline", `SELECT * FROM "every_types"\nWHERE "label" = $1`, 1],
    ["a NUL byte", `SELECT * FROM "every_types" WHERE "label" = $1\u0000`, 1],
    ["a value without a placeholder", `SELECT * FROM "every_types" WHERE "label" = $1`, 2],
    ["a placeholder without a value", `SELECT * FROM "every_types" WHERE "label" = $2`, 1],
  ])("rejects %s", (_, text, count) => {
    expect(sqlProblems(EVERY, text, Array(count).fill("x"))).not.toEqual([]);
  });
});

describe("the test entities", () => {
  it("have a column of every type, and every filter operator, function and date bucket on one table", () => {
    expect(new Set(EVERY.fields.map((field) => field.dbConfig.type))).toEqual(new Set(Object.keys(COLUMN_INPUT_TYPES)));
    expect(new Set(EVERY.fields.flatMap(filterOperators))).toEqual(new Set(FILTER_OPERATORS));
    for (const fn of AGGREGATE_FUNCTIONS) expect(aggregateColumns(EVERY, fn), fn).not.toEqual([]);
    expect(dateColumns(EVERY)).not.toEqual([]);
    expect(searchableColumns(EVERY)).not.toEqual([]);
    expect(EVERY.fields.some((field) => !isSortable(field))).toBe(true);
    // Primary keys that Postgres generates, uuid and integer, and a text one that clients choose, which holds any text.
    expect(new Set(ENTITIES.map((entity) => getPrimaryKeyField(entity).dbConfig.type))).toEqual(
      new Set(["uuid", "integer", "varchar"]),
    );
    expect(searchableColumns(COUNTERS)).toEqual([]);
    // References to another table and to its own, with ids that Postgres makes and that clients choose.
    const targets = REFERRING.flatMap((entity) => referencesOf(entity, ENTITIES).map(({ target }) => [entity, target]));
    expect(targets.some(([entity, target]) => entity === target)).toBe(true);
    expect(targets.some(([entity, target]) => entity !== target)).toBe(true);
    expect(targets.map(([, target]) => target)).toContain(CODES);
    expect(titleFieldsOf(PEOPLE).length).toBe(2);
  });

  it("are served by the REST operations the suite drives, and a health check", () => {
    const methods = new Set(["get", "put", "post", "patch", "delete"]);
    const documented = Object.entries(handler.openapi.paths ?? {}).flatMap(([path, item]) =>
      Object.keys(item ?? {})
        .filter((method) => methods.has(method))
        .map((method) => `${method.toUpperCase()} ${path}`),
    );
    const driven = ENTITIES.flatMap(({ dbConfig: { tableName } }) => [
      `GET /api/${tableName}`,
      `GET /api/${tableName}/aggregate`,
      `GET /api/${tableName}/export`,
      `POST /api/${tableName}/import`,
      `GET /api/${tableName}/{id}`,
      `POST /api/${tableName}`,
      `PATCH /api/${tableName}/{id}`,
      `DELETE /api/${tableName}/{id}`,
    ]);
    // The health check's query is a fixed SELECT 1, which no request data reaches.
    expect(documented.sort()).toEqual([...driven, `GET ${handler.paths.health}`].sort());
  });

  it("are served by MCP tools the suite drives, and describe_entities, which runs no query", async () => {
    const { tools } = await client.listTools();
    const driven = ENTITIES.flatMap(({ dbConfig: { tableName } }) =>
      OPERATIONS.map((operation) => `${tableName}_${operation}`),
    );
    expect(tools.map((tool) => tool.name).sort()).toEqual(["describe_entities", ...driven].sort());
    const described = await mcpCall("describe_entities", {});
    expect(described.result).toBe("ok");
    expect(described.queries).toEqual([]);
  });
});

describe.each([rest, mcp])("$name", (surface) => {
  describe("list and aggregate", () => {
    it(
      "bind the operand of every filter operator, on every column of every type",
      async () => {
        for (const entity of ENTITIES) {
          for (const field of entity.fields) {
            const column = field.dbConfig.columnName;
            const operators = filterOperators(field);
            for (const operator of operators) {
              const { operand, bound } = OPERANDS[operator](field);
              const filters = [{ column, operator, value: operand }];
              const outcomes = [await surface.list(entity, { filters })];
              // Aggregates take the same filters; one table has every operator.
              if (entity === EVERY) outcomes.push(await surface.aggregate(entity, { filters }));
              for (const outcome of outcomes) {
                expectOk(entity, outcome);
                if (bound !== undefined) expectBound(outcome, bound);
              }
            }
            // A bare value, for the column's default operator.
            const shorthand = defaultFilterOperator(operators);
            if (shorthand) {
              const { operand, bound } = OPERANDS[shorthand](field);
              const outcome = await surface.list(entity, { filters: [{ column, value: operand }] });
              expectOk(entity, outcome);
              expectBound(outcome, bound);
            }
          }
        }
      },
      SLOW,
    );

    it("bind hostile text in text filters and in search, and refuse NUL bytes", async () => {
      for (const text of HOSTILE) {
        const filters: Filter[] = [
          { column: "label", operator: "eq", value: text },
          { column: "label", operator: "ne", value: text },
          { column: "label", operator: "in", value: [text, TEXT] },
          { column: "label", operator: "contains", value: text },
          { column: "notes", value: text },
        ];
        for (const outcome of [
          await surface.list(EVERY, { filters, search: text }),
          await surface.aggregate(EVERY, { filters, search: text }),
        ]) {
          if (text.includes("\0")) {
            expectRefused(outcome);
          } else {
            expectOk(EVERY, outcome);
            expectBound(outcome, text, [text, TEXT], `%${escapeLike(text)}%`, `%${escapeLike(text.trim())}%`);
          }
        }
      }
    });

    it(
      "refuse hostile text as any other operand, or bind it",
      async () => {
        for (const field of EVERY.fields) {
          for (const operator of filterOperators(field)) {
            for (const text of probesFor(field)) {
              const value = hostileOperand(operator, text);
              const outcome = await surface.list(EVERY, {
                filters: [{ column: field.dbConfig.columnName, operator, value }],
              });
              expectSafe(EVERY, outcome);
              if (outcome.result === "ok" && text.includes(MARKER)) {
                expect(holdsText(outcome, text), outcome.detail).toBe(true);
              }
            }
          }
        }
      },
      SLOW,
    );

    it("bind very long text where a column takes it, and refuse it in search", async () => {
      for (const text of LONG) {
        const outcome = await surface.list(EVERY, { filters: [{ column: "notes", value: text }] });
        expectOk(EVERY, outcome);
        expectBound(outcome, text);
        expectRefused(await surface.list(EVERY, { search: text }));
        expectRefused(await surface.aggregate(EVERY, { search: text }));
        expectRefused(await surface.list(EVERY, { filters: [{ column: "notes", operator: "contains", value: text }] }));
      }
    });

    it("refuse filters on columns the entity doesn't have", async () => {
      for (const entity of [EVERY, COUNTERS]) {
        for (const name of [...HOSTILE, ...LONG, ...LOOKALIKE_NAMES]) {
          for (const filter of [
            { column: name, value: TEXT },
            { column: name, operator: "eq", value: TEXT },
          ]) {
            expectRefused(await surface.list(entity, { filters: [filter] }));
            expectRefused(await surface.aggregate(entity, { filters: [filter] }));
          }
        }
      }
    });

    it("refuse operators a column doesn't take", async () => {
      for (const field of EVERY.fields) {
        const operators = filterOperators(field);
        const others = FILTER_OPERATORS.filter((operator) => !operators.includes(operator));
        const column = field.dbConfig.columnName;
        for (const operator of [...others, "EQ", "eq ", "eq\u200B", "=", "'='", "eq; --"]) {
          const filters = [{ column, operator, value: hostileOperand(operator, TEXT) }];
          expectRefused(await surface.list(EVERY, { filters }));
          expectRefused(await surface.aggregate(EVERY, { filters }));
        }
        // Every hostile name on one column, and the core of them on each.
        for (const operator of column === "label" ? [...HOSTILE, ...LONG] : HOSTILE_CORE) {
          expectRefused(await surface.list(EVERY, { filters: [{ column, operator, value: TEXT }] }));
        }
      }
    });

    it("bind hostile text that's searched for in the names of other records", async () => {
      for (const entity of REFERRING) {
        expect(searchesOf(entity, ENTITIES).map(({ name }) => name)).toEqual(
          expect.arrayContaining(namedReferencesOf(entity, ENTITIES).map(({ name }) => name)),
        );
        for (const text of HOSTILE_CORE) {
          for (const outcome of [
            await surface.list(entity, { search: text }),
            await surface.aggregate(entity, { search: text }),
          ]) {
            if (text.includes("\0")) {
              expectRefused(outcome);
            } else {
              expectOk(entity, outcome);
              expectBound(outcome, `%${escapeLike(text.trim())}%`);
              expect(outcome.queries[0].text).toContain(' IN (SELECT "r"."id" FROM ');
            }
          }
        }
      }
    });

    it("bind the ids of the records they include, which are values from the database", async () => {
      for (const entity of REFERRING) {
        const include = recordsOf(entity);
        const groupBy = referencesOf(entity, ENTITIES)
          .slice(0, MAX_GROUP_KEYS)
          .map(({ field }) => ({ column: field.dbConfig.columnName }));
        for (const outcome of [
          await surface.list(entity, { include }),
          await surface.get(entity, sampleId(entity), include),
          await surface.aggregate(entity, { include: include.slice(0, MAX_GROUP_KEYS), groupBy }),
        ]) {
          expectOk(entity, outcome);
          const tables = new Set(referencesOf(entity, ENTITIES).map(({ target }) => target.dbConfig.tableName));
          const lookups = outcome.queries.filter(({ text }) => text.endsWith(' WHERE "id" = ANY($1)'));
          expect(lookups.map(({ values }) => values)).toEqual([...tables].map(() => [[STORED]]));
        }
      }
    });

    it("refuse to include anything but the records an entity refers to", async () => {
      for (const name of [...HOSTILE, ...LONG, ...LOOKALIKE_NAMES, "parent_id", "owner", "__proto__", "users"]) {
        for (const include of [[name], ["parent", name]]) {
          expectRefused(await surface.list(EVERY, { include }));
          expectRefused(await surface.get(EVERY, UUID, include));
          expectRefused(await surface.aggregate(EVERY, { include, groupBy: [{ column: "parent_id" }] }));
        }
      }
      // Without the column that refers to it, a group has no record.
      expectRefused(await surface.aggregate(EVERY, { include: ["parent"] }));
      expectRefused(await surface.aggregate(EVERY, { include: ["parent"], groupBy: [{ column: "label" }] }));
      // An entity that refers to none has no include. REST has always ignored what it doesn't know in a single read.
      expectRefused(await surface.list(COUNTERS, { include: ["parent"] }));
      if (surface === mcp) expectRefused(await surface.get(COUNTERS, 7, ["parent"]));
      else expectOk(COUNTERS, await surface.get(COUNTERS, 7, ["parent"]));
    });

    it("refuse arguments they don't take", async () => {
      for (const name of [...HOSTILE, ...LOOKALIKE_NAMES]) {
        expectRefused(await surface.list(EVERY, { extra: [[name, TEXT]] }));
        expectRefused(await surface.aggregate(EVERY, { extra: [[name, TEXT]] }));
      }
      // An entity without text columns has no search.
      expectRefused(await surface.list(COUNTERS, { search: TEXT }));
      expectRefused(await surface.aggregate(COUNTERS, { search: TEXT }));
    });

    it("keep prototype keys out of SQL", async () => {
      for (const name of ["__proto__", "constructor", "prototype", "toString", "hasOwnProperty"]) {
        for (const filter of [
          { column: name, value: TEXT },
          { column: name, operator: "eq", value: TEXT },
          { column: "label", operator: name, value: TEXT },
        ]) {
          expectSafe(EVERY, await surface.list(EVERY, { filters: [filter] }));
          expectSafe(EVERY, await surface.aggregate(EVERY, { filters: [filter] }));
        }
        expectSafe(EVERY, await surface.list(EVERY, { extra: [[name, TEXT]] }));
      }
    });
  });

  describe("list", () => {
    it("sorts by every sortable column, and refuses any other sort key", async () => {
      for (const entity of ENTITIES) {
        const sortable = sortableColumns(entity);
        for (const column of sortable) {
          for (const descending of [false, true]) {
            expectOk(entity, await surface.list(entity, { sort: [{ column, descending }] }));
          }
        }
        const sort = sortable.slice(0, 5).map((column, index) => ({ column, descending: index % 2 === 0 }));
        expectOk(entity, await surface.list(entity, { sort }));
      }
      const unsortable = EVERY.fields.filter((field) => !isSortable(field)).map((field) => field.dbConfig.columnName);
      for (const name of [...HOSTILE, ...LONG, ...LOOKALIKE_NAMES, ...unsortable]) {
        for (const sort of [
          [{ column: name }],
          [{ column: name, descending: true }],
          [{ column: "label" }, { column: name }],
        ]) {
          expectRefused(await surface.list(EVERY, { sort }));
        }
      }
    });

    it("sorts by the names of the records it refers to", async () => {
      for (const entity of REFERRING) {
        const names = namedReferencesOf(entity, ENTITIES).map(({ name }) => name);
        expect(names).not.toEqual([]);
        for (const descending of [false, true]) {
          const sort = [...names.map((column) => ({ column, descending })), { column: "id" }];
          for (const outcome of [
            await surface.list(entity, { sort }),
            await surface.list(entity, { sort, search: HOSTILE[1], include: names, paging: { size: 10, start: 3 } }),
          ]) {
            expectOk(entity, outcome);
            const joined = outcome.queries.find(({ text }) => text.includes(" LEFT JOIN "));
            expect(joined?.text.match(/ LEFT JOIN /g)).toHaveLength(names.length);
          }
        }
      }
    });

    it("binds page sizes and offsets as numbers, and refuses anything else", async () => {
      const paged = await surface.list(EVERY, { paging: { size: 10, start: 3 } });
      expectOk(EVERY, paged);
      for (const text of HOSTILE) {
        expectRefused(await surface.list(EVERY, { paging: { size: text, start: 1 } }));
        expectRefused(await surface.list(EVERY, { paging: { size: 10, start: text } }));
      }
      for (const value of [
        "1; DROP TABLE every_types",
        "1 OR 1=1",
        "-1",
        "1.5",
        "0x10",
        "1e400",
        "",
        " ",
        "1--",
        Number.POSITIVE_INFINITY,
      ]) {
        for (const paging of [
          { size: value, start: 1 },
          { size: 10, start: value },
        ]) {
          const outcome = await surface.list(EVERY, { paging });
          expectSafe(EVERY, outcome);
          const paged = outcome.queries.find(({ text }) => text.includes(" LIMIT "));
          if (outcome.result === "ok") expect(paged?.values.slice(-2).every(Number.isSafeInteger)).toBe(true);
        }
      }
    });
  });

  describe("aggregate", () => {
    it("computes every function of every column it takes", async () => {
      for (const entity of ENTITIES) {
        const functions = Object.fromEntries(
          AGGREGATE_FUNCTIONS.map((fn) => [fn, aggregateColumns(entity, fn)]).filter(([, columns]) => columns.length),
        );
        expectOk(entity, await surface.aggregate(entity, { functions }));
        const [column] = sortableColumns(entity).filter(
          (name) => name !== getPrimaryKeyField(entity).dbConfig.columnName,
        );
        expectOk(
          entity,
          await surface.aggregate(entity, { functions, groupBy: [{ column }], sort: [{ by: "count" }] }),
        );
        for (const fn of AGGREGATE_FUNCTIONS) {
          for (const name of aggregateColumns(entity, fn)) {
            // Sorting by a function computes it too.
            const sort = [{ by: `${fn}.${name}`, descending: true }];
            expectOk(entity, await surface.aggregate(entity, { groupBy: [{ column }], sort }));
            expectOk(
              entity,
              await surface.aggregate(entity, { functions: { [fn]: [name] }, groupBy: [{ column }], sort }),
            );
          }
        }
      }
    });

    it("groups by every column it can, and by every date bucket", async () => {
      for (const entity of ENTITIES) {
        const groupable = sortableColumns(entity);
        for (const column of groupable) {
          const sort = [{ by: column, descending: true }, { by: "count" }];
          expectOk(entity, await surface.aggregate(entity, { groupBy: [{ column }], sort, limit: 5 }));
        }
        for (const column of dateColumns(entity)) {
          for (const interval of DATE_INTERVALS) {
            expectOk(
              entity,
              await surface.aggregate(entity, { groupBy: [{ column, interval }], sort: [{ by: column }] }),
            );
          }
        }
        const groupBy = groupable.slice(0, MAX_GROUP_KEYS).map((column) => ({ column }));
        expectOk(entity, await surface.aggregate(entity, { groupBy, sort: [{ by: "count", descending: true }] }));
      }
    });

    it("binds the time zone, and refuses anything that isn't the name of one", async () => {
      const groupBy = [{ column: "happened_at", interval: "day" }];
      const outcome = await surface.aggregate(EVERY, { groupBy, timeZone: "Asia/Kathmandu" });
      expectOk(EVERY, outcome);
      expectBound(outcome, "Asia/Kathmandu");
      for (const timeZone of [...HOSTILE, ...LONG, `Asia/${MARKER}'`, "+05:45", "CET"]) {
        expectRefused(await surface.aggregate(EVERY, { groupBy, timeZone }));
      }
    });

    it("refuses group-by columns, intervals, function columns and sort keys it doesn't have", async () => {
      for (const name of [...HOSTILE, ...LONG, ...LOOKALIKE_NAMES]) {
        expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: name }] }));
        expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: "label" }, { column: name }] }));
        expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: "due_on", interval: name }] }));
        for (const fn of AGGREGATE_FUNCTIONS) {
          expectRefused(await surface.aggregate(EVERY, { functions: { [fn]: [name] } }));
        }
        expectRefused(await surface.aggregate(EVERY, { functions: { sum: ["price", name] } }));
        const groupBy = [{ column: "label" }];
        for (const by of [name, `sum.${name}`, `${name}.price`, `${name}.${name}`]) {
          expectRefused(await surface.aggregate(EVERY, { groupBy, sort: [{ by }] }));
        }
      }
      // Names the entity has, where they don't belong.
      for (const field of EVERY.fields.filter((candidate) => !isSortable(candidate))) {
        expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: field.dbConfig.columnName }] }));
      }
      expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: "label", interval: "month" }] }));
      expectRefused(await surface.aggregate(EVERY, { functions: { sum: ["label"] } }));
      expectRefused(await surface.aggregate(EVERY, { functions: { avg: ["due_on"] } }));
      expectRefused(await surface.aggregate(EVERY, { sort: [{ by: "label" }] }));
      expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: "label" }, { column: "label" }] }));
      for (const limit of [...HOSTILE, 0, 1.5, "1; DROP TABLE every_types"]) {
        expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: "label" }], limit }));
      }
    });
  });

  describe("get, update and delete", () => {
    it("bind every entity's id", async () => {
      for (const entity of ENTITIES) {
        const id = sampleId(entity);
        for (const outcome of [
          await surface.get(entity, id),
          await surface.update(entity, id, sampleChanges(entity)),
          await surface.delete(entity, id),
        ]) {
          expectOk(entity, outcome);
          expectBound(outcome, id);
        }
      }
    });

    it("bind any text as a text id, and refuse it as a uuid or an integer", async () => {
      for (const text of [...HOSTILE, ...LONG, ...NUMBER_LIKE]) {
        for (const entity of [EVERY, COUNTERS]) {
          expectRefused(await surface.get(entity, text));
          expectRefused(await surface.update(entity, text, sampleChanges(entity)));
          expectRefused(await surface.delete(entity, text));
        }
        for (const outcome of [
          await surface.get(CODES, text),
          await surface.update(CODES, text, { meaning: text }),
          await surface.delete(CODES, text),
        ]) {
          expectSafe(CODES, outcome);
          if (text.includes("\0")) {
            expectRefused(outcome);
          } else {
            // MCP takes ids of a varchar's length only; REST reads them from the path.
            if (text.length <= 255 || surface === rest) expectOk(CODES, outcome);
            if (outcome.result === "ok") expectBound(outcome, text);
          }
        }
      }
    });
  });

  describe("create and update", () => {
    it("bind every column's value, on every entity", async () => {
      for (const entity of ENTITIES) {
        const outcome = await surface.create(entity, sampleBody(entity));
        expectOk(entity, outcome);
        expectBound(outcome, ...writableFields(entity).map((field) => storedAs(field, sample(field))));
      }
    });

    it("bind hostile text in text and JSON columns, and refuse NUL bytes", async () => {
      for (const text of HOSTILE) {
        const details = { [text]: [text], nested: { [text]: text } };
        const body = { ...sampleBody(EVERY), label: text, notes: text, details };
        const created = await surface.create(EVERY, body);
        const updated = await surface.update(EVERY, UUID, { label: text, notes: text, details });
        if (text.includes("\0")) {
          expectRefused(created);
          expectRefused(updated);
        } else {
          expectOk(EVERY, created);
          expectBound(created, text.trim(), text, JSON.stringify(details));
          expectOk(EVERY, updated);
          expectBound(updated, text.trim(), text, JSON.stringify(details), UUID);
        }
      }
      for (const character of HOSTILE_CHARACTERS) {
        const outcome = await surface.create(EVERY, { ...sampleBody(EVERY), initial: character });
        if (character === "\0") {
          expectRefused(outcome);
        } else {
          expectOk(EVERY, outcome);
          expectBound(outcome, character);
        }
      }
    });

    it("bind text too long for a URL, and refuse it in a varchar", async () => {
      const created = await surface.create(EVERY, { ...sampleBody(EVERY), notes: HUGE });
      expectOk(EVERY, created);
      expectBound(created, HUGE);
      expectRefused(await surface.create(EVERY, { ...sampleBody(EVERY), label: HUGE }));
      expectRefused(await surface.update(EVERY, UUID, { label: HUGE }));
    });

    it(
      "refuse hostile text in typed columns, or bind it",
      async () => {
        for (const field of writableFields(EVERY)) {
          const column = field.dbConfig.columnName;
          for (const text of probesFor(field)) {
            for (const outcome of [
              await surface.create(EVERY, { ...sampleBody(EVERY), [column]: text }),
              await surface.update(EVERY, UUID, { [column]: text }),
            ]) {
              expectSafe(EVERY, outcome);
              if (outcome.result === "ok" && text.includes(MARKER)) {
                expect(holdsText(outcome, text), outcome.detail).toBe(true);
              }
            }
          }
        }
      },
      SLOW,
    );

    it(`${surface.unknownBodyKeys === "stripped" ? "strip" : "refuse"} keys that aren't columns clients may set`, async () => {
      for (const name of [...HOSTILE, ...LONG, ...LOOKALIKE_NAMES, "created_at", "updated_at"]) {
        const created = await surface.create(EVERY, { ...sampleBody(EVERY), [name]: TEXT });
        const updated = await surface.update(EVERY, UUID, { label: TEXT, [name]: TEXT });
        for (const outcome of [created, updated]) {
          if (surface.unknownBodyKeys === "stripped") expectOk(EVERY, outcome);
          else expectRefused(outcome);
        }
        // With nothing left to change, an update is refused either way.
        expectRefused(await surface.update(EVERY, UUID, { [name]: TEXT }));
      }
      // The primary key can't be changed.
      expectRefused(await surface.update(EVERY, UUID, { id: UUID }));
      for (const name of ["__proto__", "constructor", "prototype"]) {
        expectSafe(EVERY, await surface.create(EVERY, { ...sampleBody(EVERY), [name]: { label: TEXT } }));
        expectSafe(EVERY, await surface.update(EVERY, UUID, { label: TEXT, [name]: { label: TEXT } }));
      }
    });
  });

  describe("generated input", () => {
    it(
      "binds any text as a filter operand or search, and never writes it into SQL",
      async () => {
        await fc.assert(
          fc.asyncProperty(hostileText, async (text) => {
            const filters = [
              { column: "label", operator: "ne", value: text },
              { column: "label", operator: "in", value: [text, TEXT] },
              { column: "notes", operator: "contains", value: text },
            ];
            for (const outcome of [
              await surface.list(EVERY, { filters, search: text }),
              await surface.aggregate(EVERY, { filters, search: text }),
            ]) {
              if (text.includes("\0")) {
                expectRefused(outcome);
              } else {
                expectOk(EVERY, outcome);
                expectBound(outcome, text, [text, TEXT], `%${escapeLike(text)}%`, `%${escapeLike(text.trim())}%`);
              }
            }
          }),
          RUNS,
        );
      },
      SLOW,
    );

    it(
      "refuses any other name as a filter column, operator, sort key, group or function column",
      async () => {
        await fc.assert(
          fc.asyncProperty(hostileText, async (name) => {
            expectRefused(await surface.list(EVERY, { filters: [{ column: name, value: TEXT }] }));
            expectRefused(await surface.list(EVERY, { filters: [{ column: "label", operator: name, value: TEXT }] }));
            expectRefused(await surface.list(EVERY, { sort: [{ column: name }] }));
            expectRefused(await surface.list(EVERY, { include: [name] }));
            expectRefused(await surface.get(EVERY, UUID, [name]));
            expectRefused(await surface.list(EVERY, { extra: [[name, TEXT]] }));
            expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: name }] }));
            expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: "due_on", interval: name }] }));
            expectRefused(await surface.aggregate(EVERY, { functions: { max: [name] } }));
            expectRefused(await surface.aggregate(EVERY, { groupBy: [{ column: "label" }], sort: [{ by: name }] }));
          }),
          RUNS,
        );
      },
      SLOW,
    );

    it(
      "binds any text in a body or as a text id",
      async () => {
        await fc.assert(
          fc.asyncProperty(hostileText, async (text) => {
            const details = { [text]: text };
            const created = await surface.create(EVERY, { ...sampleBody(EVERY), label: text, notes: text, details });
            const updated = await surface.update(CODES, text, { meaning: text });
            if (text.includes("\0")) {
              expectRefused(created);
              expectRefused(updated);
            } else {
              expectOk(EVERY, created);
              expectBound(created, text.trim(), text, JSON.stringify(details));
              expectOk(CODES, updated);
              expectBound(updated, text);
            }
            expectRefused(await surface.get(EVERY, text));
          }),
          RUNS,
        );
      },
      SLOW,
    );
  });
});

describe("a default in CREATE TABLE, which takes no parameters", () => {
  it("is one literal, whatever text it is", () => {
    const tableWith = (value: string) =>
      generateTable(
        defineEntity({ key: "notes", fields: [{ key: "text", dbConfig: { type: "text", default: value } }] }),
      );
    const [before, after] = tableWith("safe").split("'safe'");
    for (const text of HOSTILE.filter((text) => !text.includes("\0"))) {
      const sql = tableWith(text);
      expect(sql.startsWith(before) && sql.endsWith(after), sql).toBe(true);
      const literal = sql.slice(before.length, sql.length - after.length);
      // Every quote inside it is doubled. So is every backslash, which only an E'' string can have.
      expect(literal).toMatch(/^(?:'(?:[^'\\]|'')*'|E'(?:[^'\\]|''|\\\\)*')$/);
      const inner = literal.replace(/^E?'/, "").slice(0, -1).replaceAll("''", "'");
      expect(literal.startsWith("E") ? inner.replaceAll("\\\\", "\\") : inner).toBe(text);
    }
  });
});

// Only REST has these. They take the list's filters and the values of a create, so this covers what's their own.
describe("REST export", () => {
  const exportOf = (entity: IEntity, params: Array<[string, unknown]>) =>
    restCall("GET", `${entity.dbConfig.tableName}/export?${new URLSearchParams(restParams(params))}`);

  it("sorts by every sortable column, and binds the values that a batch starts after", async () => {
    for (const entity of ENTITIES) {
      for (const column of sortableColumns(entity)) {
        for (const sort of [column, `-${column}`]) {
          const outcome = await exportOf(entity, [["sort", sort]]);
          expectOk(entity, outcome);
          expect(outcome.queries).toHaveLength(2);
          expect(outcome.queries[1].values).toContain(STORED);
        }
      }
    }
  });

  it("binds hostile text in filters and search, and refuses NUL bytes and hostile names", async () => {
    for (const text of HOSTILE) {
      const outcome = await exportOf(EVERY, [
        ["label", text],
        ["notes[contains]", text],
        ["search", text],
      ]);
      if (text.includes("\0")) {
        expectRefused(outcome);
      } else {
        expectOk(EVERY, outcome);
        expectBound(outcome, text, `%${escapeLike(text)}%`, `%${escapeLike(text.trim())}%`);
      }
      for (const params of [[["sort", text]], [[text, TEXT]], [[`label[${text}]`, TEXT]]] as Array<
        [string, string][]
      >) {
        expectRefused(await exportOf(EVERY, params));
      }
    }
  });
});

describe("REST import", () => {
  const importInto = async (entity: IEntity, rows: string[][], query = ""): Promise<Outcome> => {
    queries.length = 0;
    const response = await fetch(`${baseUrl}/api/${entity.dbConfig.tableName}/import${query}`, {
      method: "POST",
      headers: { "content-type": "text/csv" },
      body: rows.map(csvLine).join(""),
    });
    const detail = `${response.status} ${(await response.text()).slice(0, 300)}`;
    const result = response.ok ? "ok" : response.status === 400 ? "refused" : "other";
    return { result, detail, queries: [...queries] };
  };
  const cell = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));
  /** A file of one record, with its id unless Postgres is to generate it. */
  const fileOf = (entity: IEntity, body: Body, id?: unknown) => {
    const entries = Object.entries(id === undefined ? body : { id, ...body });
    return [entries.map(([name]) => name), entries.map(([, value]) => cell(value))];
  };

  it("binds every column's value, on every entity, whether it creates or updates", async () => {
    for (const entity of ENTITIES) {
      const file = fileOf(entity, sampleBody(entity), sampleId(entity));
      for (const query of ["", "?existing=update"]) expectOk(entity, await importInto(entity, file, query));
      if (!hasGeneratedPrimaryKey(getPrimaryKeyField(entity))) continue;
      expectOk(entity, await importInto(entity, fileOf(entity, sampleBody(entity))));
      // Some rows with an id, and some without.
      expectOk(entity, await importInto(entity, [...file, ["", ...file[1].slice(1)]]));
    }
  });

  it("binds hostile text in text and JSON columns", async () => {
    for (const text of HOSTILE.filter((text) => !text.includes("\0"))) {
      const details = { [text]: [text] };
      const outcome = await importInto(
        EVERY,
        fileOf(EVERY, { ...sampleBody(EVERY), label: text, notes: text, details }),
      );
      expectOk(EVERY, outcome);
      const [record] = JSON.parse(String(outcome.queries[0].values[0]));
      expect(record).toMatchObject({ label: text.trim(), notes: text, details });
      expect((await importInto(CODES, fileOf(CODES, { meaning: text }, text), "?existing=update")).result).toBe("ok");
    }
  });

  it("refuses hostile names of columns, and hostile text in typed ones", async () => {
    for (const text of HOSTILE) {
      expectRefused(await importInto(EVERY, fileOf(EVERY, { ...sampleBody(EVERY), [text]: TEXT })));
      expectRefused(await importInto(COUNTERS, fileOf(COUNTERS, { hits: 1 }, text)));
      expectRefused(await importInto(EVERY, fileOf(EVERY, sampleBody(EVERY)), `?existing=${encodeURIComponent(text)}`));
    }
  });
});
