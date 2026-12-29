import {
  type FilterOperator,
  type IDbColumnType,
  type IEntity,
  INTEGER_RANGES,
  MAX_LENGTHS,
  bareFilter,
  brokenRules,
  defaultFilterOperator,
  fieldRules,
  filterOperators,
  namedReferencesOf,
  referencesOf,
  searchesOf,
} from "@/entities";
import { TEXT_TYPES } from "@/entities/columns";
import { isIsoDateTime } from "@/entities/defaults";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

import {
  type EntityField,
  getPrimaryKeyField,
  hasGeneratedPrimaryKey,
  hasNul,
  isAutoTimestamp,
  isMultiSelect,
  isOperatorObject,
  sortNames,
  sortableColumns,
} from "@/entities/utils";

// For .openapi({ readOnly }) below. Extending twice is a no-op.
extendZodWithOpenApi(z);

type Shape = Record<string, z.ZodType>;

const FORMAT_HINTS: Partial<Record<IDbColumnType, string>> = {
  date: "A date, such as 2025-01-31.",
  timestamp: "A date-time, such as 2025-01-31T09:30:00.",
  timestamptz: "A date-time, such as 2025-01-31T09:30:00Z.",
  jsonb: "Any JSON value.",
};

const AUTO_TIMESTAMP_HINTS = {
  create: "Set by the server when the row is created.",
  update: "Set by the server when the row is created or updated.",
} as const;

/**
 * How a field is described in the API docs and MCP tool schemas: its label, then its help text, which table's ids it
 * takes, whether the server sets it, and its value format.
 */
export const describeField = (field: EntityField, entities: readonly IEntity[] = []): string => {
  const { autoTimestamp, type, references } = field.dbConfig;
  const target = references === undefined ? undefined : entities.find(({ key }) => key === references);
  const details = [
    field.inputOptions.helpText && sentence(field.inputOptions.helpText),
    target && `The id of a record in ${target.dbConfig.tableName}.`,
    autoTimestamp && AUTO_TIMESTAMP_HINTS[autoTimestamp],
    isMultiSelect(field) ? "A list of the options, each at most once." : FORMAT_HINTS[type],
  ].filter(Boolean);
  return details.length ? `${field.inputOptions.label}: ${details.join(" ")}` : field.inputOptions.label;
};

/** The text, ending with a full stop. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

// Postgres can't store U+0000 in text or jsonb, so refuse it here rather than letting the database fail with a 500.
const NO_NUL_ERROR = "Can't contain a NUL character (U+0000)";

export const noNulString = () => z.string().refine((value) => !value.includes("\0"), { error: NO_NUL_ERROR });

// ISO 8601 only, checked here rather than left to Postgres: it reads other formats, such as 01/02/2024, by its
// DateStyle setting, and refuses some only after a query has run.
const isoDate = () => z.iso.date({ error: "Invalid date. Use YYYY-MM-DD, such as 2025-01-31" });

const isoDateTime = () =>
  z.string().refine((value) => isIsoDateTime(value), {
    error: "Invalid date-time. Use ISO 8601, such as 2025-01-31T09:30:00Z, 2025-01-31T09:30:00+05:45 or 2025-01-31",
  });

/** The values a select or multi-select field offers. */
const optionValues = (field: EntityField): [string, ...string[]] | undefined => {
  const options = field.inputOptions.selectOptions;
  return options?.length ? (options.map((option) => option.value) as [string, ...string[]]) : undefined;
};

/**
 * The Zod type of a column value as it appears in a JSON request body. jsonb values come out as parsed JSON;
 * inputSchema turns them into JSON text for the database.
 */
const valueSchema = (field: EntityField): z.ZodType => {
  const { type } = field.dbConfig;
  const values = optionValues(field);
  if (field.inputOptions.type === "select" && values && TEXT_TYPES.has(type)) {
    return z.enum(values);
  }
  if (isMultiSelect(field) && values) {
    // A JSON array of the chosen values, each once. findEntityProblems makes sure the column is jsonb.
    const chosen = z.array(z.enum(values));
    const required = field.inputOptions.required;
    return (required ? chosen.min(1, { message: "Choose at least one option" }) : chosen).transform((list) => [
      ...new Set(list),
    ]);
  }

  const maxLength = MAX_LENGTHS[type];
  const range = INTEGER_RANGES[type];
  switch (type) {
    case "char":
    case "varchar":
    case "text":
      return (maxLength === undefined ? z.string() : z.string().max(maxLength)).refine(
        (value) => !value.includes("\0"),
        { error: NO_NUL_ERROR },
      );
    case "smallint":
    case "integer":
      return range ? z.number().int().min(range[0]).max(range[1]) : z.number().int();
    case "float":
      return z.number();
    case "boolean":
      return z.boolean();
    case "date":
      return isoDate();
    case "timestamp":
    case "timestamptz":
      return isoDateTime();
    case "uuid":
      return z.guid().openapi({ format: "uuid" });
    case "jsonb":
      return z
        .unknown()
        .refine((value) => value !== undefined, { message: "Required" })
        .refine((value) => !hasNul(value), { error: NO_NUL_ERROR });
    default:
      throw new Error(`unsupported type: ${type}`);
  }
};

/** The field's rules as JSON Schema keywords, so the API docs and the MCP tool schemas state them. */
const ruleKeywords = (field: EntityField) => {
  const { min, max, minLength, maxLength, pattern, format } = fieldRules(field) ?? {};
  return {
    ...(min !== undefined && { minimum: min }),
    ...(max !== undefined && { maximum: max }),
    ...(minLength !== undefined && { minLength }),
    ...(maxLength !== undefined && { maxLength }),
    ...(pattern !== undefined && { pattern }),
    ...(format && { format: format === "url" ? "uri" : format }),
  };
};

/** A column value in a create/update body, with the field's required/saveOptions rules applied. */
const inputSchema = (field: EntityField, entities: readonly IEntity[]): z.ZodType => {
  let schema = valueSchema(field);

  const { label, required } = field.inputOptions;
  if (required && schema instanceof z.ZodString) {
    schema = schema.min(1, { message: `${label} is required` });
  }

  const { trim, validate, transform } = field.saveOptions ?? {};
  if (trim) {
    schema = z.preprocess((value) => (typeof value === "string" ? value.trim() : value), schema);
  }
  if (validate || fieldRules(field)) {
    schema = schema.superRefine((value, ctx) => {
      const broken = brokenRules(field, value);
      for (const message of broken) ctx.addIssue({ code: "custom", message });
      // validate can rely on the rules, as it relies on the type.
      if (broken.length || !validate) return;
      let error: string | undefined;
      try {
        error = validate(value)?.error;
      } catch {
        error = "Invalid value";
      }
      if (error) ctx.addIssue({ code: "custom", message: error });
    });
  }
  if (transform) {
    schema = schema.transform((value) => transform(value));
  }
  if (field.dbConfig.type === "jsonb") {
    // Last, so validate and transform see the parsed value. node-postgres would turn a JS array into a Postgres
    // array literal, so the database gets JSON text.
    schema = schema.transform((value) => JSON.stringify(value));
  }
  if (field.dbConfig.nullable) {
    schema = schema.nullable().optional();
  }
  return schema.describe(describeField(field, entities)).openapi(ruleKeywords(field));
};

const queryBooleanSchema = () => z.enum(["true", "false"]).transform((value) => value === "true");

/** A filter value from the query string, where everything arrives as text. */
const queryValueSchema = (field: EntityField): z.ZodType => {
  switch (field.dbConfig.type) {
    case "boolean":
      return queryBooleanSchema();
    case "smallint":
    case "integer":
      return z
        .string()
        .regex(/^-?\d+$/, "Expected an integer")
        .transform(Number)
        .openapi({ type: "integer" }); // as the docs show it: the text of an integer
    case "float":
      return z
        .string()
        .refine((value) => value.trim() !== "" && Number.isFinite(Number(value)), "Expected a number")
        .transform(Number)
        .openapi({ type: "number" });
    case "uuid":
      return z.guid().openapi({ format: "uuid" });
    case "date":
      return isoDate();
    case "timestamp":
    case "timestamptz":
      return isoDateTime();
    case "jsonb":
      return z.never(); // compared with `has` and `null` only, which take their own values
    default:
      return noNulString();
  }
};

/** A column value as the API returns it. */
const responseValueSchema = (field: EntityField): z.ZodType => {
  const values = optionValues(field);
  if (isMultiSelect(field) && values) return z.array(z.enum(values));
  return field.dbConfig.type === "jsonb" ? z.unknown() : valueSchema(field);
};

/** Shape of a stored row, used for response documentation. */
export const generateEntitySchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) => {
  const shape: Shape = {};
  for (const field of entity.fields) {
    const schema = responseValueSchema(field);
    const described = (field.dbConfig.nullable ? schema.nullable() : schema).describe(describeField(field, entities));
    shape[field.dbConfig.columnName] = isAutoTimestamp(field) ? described.openapi({ readOnly: true }) : described;
  }
  return z.object(shape);
};

/** Shape of a stored row where it's read: with the records it refers to that `include` names. For the docs too. */
export const generateReadSchema = (entity: IEntity, entities: readonly IEntity[]) => {
  const records = referencesOf(entity, entities).map(({ field, target, name }) => {
    const what = `The ${target.display.singularName.toLowerCase()} that ${field.dbConfig.columnName} refers to`;
    return [
      name,
      generateEntitySchema(target, entities)
        .nullable()
        .optional()
        .describe(`${what}, when include names it. Null when it refers to none.`),
    ];
  });
  return generateEntitySchema(entity, entities).extend(Object.fromEntries(records));
};

/**
 * POST body. Keys that aren't entity columns are stripped when parsing, and so are columns the database sets
 * (`autoTimestamp`). A uuid or integer primary key is optional because Postgres generates it, and so is a field with a
 * default. The schema only says what that is: `CrudService` fills it in, and only for records that are new.
 */
export const generateCreateSchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) => {
  const primaryKey = getPrimaryKeyField(entity);
  const shape: Shape = {};
  for (const field of entity.fields) {
    if (isAutoTimestamp(field)) continue;
    const { columnName, default: value } = field.dbConfig;
    const schema = inputSchema(field, entities);
    if (value !== undefined) shape[columnName] = schema.optional().openapi({ default: value });
    else shape[columnName] = field === primaryKey && hasGeneratedPrimaryKey(field) ? schema.optional() : schema;
  }
  return z.object(shape);
};

/**
 * PATCH body: any subset of the create fields. The primary key can't be changed. With `strict`, keys
 * that aren't columns are rejected instead of stripped.
 */
export const generateUpdateSchema = (
  entity: IEntity,
  { strict = false, entities = [entity] }: { strict?: boolean; entities?: readonly IEntity[] } = {},
) => {
  const primaryKey = getPrimaryKeyField(entity).dbConfig.columnName;
  const shape: Shape = Object.fromEntries(
    entity.fields
      .filter((field) => !isAutoTimestamp(field) && field.dbConfig.columnName !== primaryKey)
      .map((field) => [field.dbConfig.columnName, inputSchema(field, entities)]),
  );
  const schema = z.object(shape).partial();
  return (strict ? schema.strict() : schema).refine(
    (data) => Object.values(data).some((value) => value !== undefined),
    { message: "Provide at least one field to update" },
  );
};

/** Page sizes of the REST list endpoint. */
export const LIST_PAGE_SIZE = { default: 25, max: 100 } as const;

/** Query parameters of the REST list endpoint that aren't column filters. */
export const LIST_PARAMS = ["page", "pageSize", "sort", "search", "include"] as const;
const RESERVED_LIST_PARAMS = new Set<string>(LIST_PARAMS);

export const MAX_SORT_KEYS = 5;
const MAX_SEARCH_LENGTH = 200;

/** The most values an `in` or `has` filter takes. */
export const MAX_FILTER_VALUES = 100;

const OPERATOR_HINTS: Record<FilterOperator, string> = {
  eq: "Equal to this value.",
  ne: "Not equal to this value. Empty (NULL) values match too.",
  gt: "Greater than this value.",
  gte: "Greater than or equal to this value.",
  lt: "Less than this value.",
  lte: "Less than or equal to this value.",
  in: "Equal to one of these values.",
  contains: "Contains this text, ignoring case. Empty text matches every row.",
  has: "The list includes every one of these options.",
  null: "true matches empty (NULL) values, false the others.",
};

/** An option of a select or multi-select field. */
const optionSchema = (field: EntityField) => {
  const values = optionValues(field);
  return values ? z.enum(values) : noNulString();
};

const containsSchema = () =>
  z
    .string()
    .max(MAX_SEARCH_LENGTH)
    .refine((value) => !value.includes("\0"), { error: NO_NUL_ERROR })
    .transform((text) => text || undefined);

/** A list in the query string: `role[in]=admin,user`, or `role[in]=admin&role[in]=user` for values with commas. */
const queryListSchema = (item: z.ZodType) =>
  z.preprocess(
    (value) => (typeof value === "string" ? value.split(",").map((part) => part.trim()) : value),
    z.array(item).min(1).max(MAX_FILTER_VALUES),
  );

/** An operator's value in the query string, where everything arrives as text. */
const queryOperatorSchema = (field: EntityField, operator: FilterOperator): z.ZodType => {
  switch (operator) {
    case "in":
      return queryListSchema(queryValueSchema(field));
    case "has":
      return queryListSchema(optionSchema(field));
    case "contains":
      return containsSchema();
    case "null":
      return queryBooleanSchema();
    default:
      return queryValueSchema(field);
  }
};

/** An operator's value in an MCP `where`, as a JSON value. */
const whereOperatorSchema = (field: EntityField, operator: FilterOperator): z.ZodType => {
  switch (operator) {
    case "eq":
    case "ne":
      return field.dbConfig.nullable ? valueSchema(field).nullable() : valueSchema(field);
    case "in":
      return z.array(valueSchema(field)).min(1).max(MAX_FILTER_VALUES);
    case "has":
      return z.array(optionSchema(field)).min(1).max(MAX_FILTER_VALUES);
    case "contains":
      return containsSchema();
    case "null":
      return z.boolean();
    default:
      return valueSchema(field);
  }
};

/**
 * A column's filter: an object of operators and their values, such as `{ gte: 10, lt: 20 }`, which a row must all
 * match. A bare value stands for the column's default operator (see bareFilter), so `stock=3` means `stock[eq]=3`,
 * and a bare `null` matches NULL. An operator the column doesn't support is refused with a list of the ones it does.
 */
const filterSchema = (
  field: EntityField,
  operators: FilterOperator[],
  operatorSchema: (field: EntityField, operator: FilterOperator) => z.ZodType,
) => {
  const shape: Shape = {};
  for (const operator of operators) {
    shape[operator] = operatorSchema(field, operator).optional().describe(OPERATOR_HINTS[operator]);
  }
  const conditions = z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys"
        ? `Can't filter with ${issue.keys.map((key) => `"${key}"`).join(", ")} here. This column's operators: ${operators.join(", ")}`
        : undefined,
  });
  return z.preprocess((value) => {
    if (isOperatorObject(value)) return value;
    const bare = bareFilter(operators, value);
    return bare ? { [bare[0]]: bare[1] } : value;
  }, conditions);
};

/**
 * Column filters, as query-string parameters: `price=10`, or operators in brackets such as `price[gte]=10`, which
 * Express parses into objects. Unknown keys are rejected so typos don't silently match everything. A column named like
 * one of the endpoint's other parameters (`reserved`, the list's by default) can't be filtered in the query string.
 */
export const generateFilterSchema = (
  entity: IEntity,
  entities: readonly IEntity[] = [entity],
  reserved: ReadonlySet<string> = RESERVED_LIST_PARAMS,
) => {
  const shape: Shape = {};
  for (const field of entity.fields) {
    const { columnName } = field.dbConfig;
    const operators = filterOperators(field);
    if (operators.length && !reserved.has(columnName)) {
      shape[columnName] = filterSchema(field, operators, queryOperatorSchema)
        .optional()
        .describe(describeField(field, entities));
    }
  }
  return z.object(shape).strict();
};

/**
 * The column filters as the API docs show them: a parameter named after the column for its default operator (`price`),
 * and one for each other operator, named as clients send it (`price[gte]`). OpenAPI can't describe operators that take
 * lists within one object parameter, so the docs list them one by one, and any client can send them. Requests are
 * still validated by generateFilterSchema, which reads the same names once Express has parsed the brackets.
 */
export const generateFilterDocsShape = (
  entity: IEntity,
  entities: readonly IEntity[],
  reserved: ReadonlySet<string> = RESERVED_LIST_PARAMS,
): Shape => {
  const shape: Shape = {};
  for (const field of entity.fields) {
    const column = field.dbConfig.columnName;
    if (reserved.has(column)) continue;
    const operators = filterOperators(field);
    const shorthand = defaultFilterOperator(operators);
    for (const operator of operators) {
      const list = operator === "in" || operator === "has";
      const hint = `${OPERATOR_HINTS[operator]}${list ? " Separate them with commas." : ""}`;
      const name = operator === shorthand ? column : `${column}[${operator}]`;
      const described = queryOperatorSchema(field, operator)
        .optional()
        .describe(
          operator === shorthand
            ? `${sentence(describeField(field, entities))} ${hint}`
            : `${field.inputOptions.label}: ${hint}`,
        );
      // A list goes in one parameter, as values separated by commas: price[in]=10,20.
      shape[name] = list ? described.openapi({ param: { style: "form", explode: false } }) : described;
    }
  }
  return shape;
};

/** A list in the query string, as values separated by commas: `sum=price,pages`. */
export const commaList = <Item extends z.ZodType>(item: Item, max: number) =>
  z.preprocess(
    (value) =>
      typeof value === "string"
        ? value
            .split(",")
            .map((part) => part.trim())
            .filter(Boolean)
        : value,
    z.array(item).max(max),
  );

/** The records that a row can be read with, by name: `include=author` for a posts table with an author_id. */
export const includeNames = (entity: IEntity, entities: readonly IEntity[]): string[] =>
  referencesOf(entity, entities).map(({ name }) => name);

/** `include` in the query string, for entities that refer to others. */
export const includeShape = (entity: IEntity, entities: readonly IEntity[], hint: string): { include?: z.ZodType } => {
  const names = includeNames(entity, entities);
  if (!names.length) return {};
  const include = commaList(z.enum(names as [string, ...string[]]), names.length)
    .optional()
    .describe(`${hint} Separate them with commas: ${names.join(", ")}.`)
    .openapi({ param: { style: "form", explode: false } });
  return { include };
};

/** What can be sorted by, in words. */
export const describeSortNames = (entity: IEntity, entities: readonly IEntity[]): string => {
  const records = namedReferencesOf(entity, entities).map(({ name }) => name);
  const byName = records.length ? `. Records it refers to, which sort by their names: ${records.join(", ")}` : "";
  return `Sortable columns: ${sortableColumns(entity).join(", ")}${byName}.`;
};

/** `sort` in the query string: column names separated by commas, each prefixed with `-` to sort descending. */
const sortSchema = (entity: IEntity, entities: readonly IEntity[]) => {
  const names = sortNames(entity, entities);
  const allowed = new Set(names);
  const primaryKey = getPrimaryKeyField(entity).dbConfig.columnName;
  const [first = primaryKey, second] = names.filter((column) => column !== primaryKey);
  const example = second ? `-${first},${second}` : `-${first}`;
  return z
    .string()
    .transform((value, ctx) => {
      const keys = value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((name) => (name.startsWith("-") ? { column: name.slice(1), descending: true } : { column: name }));
      const unknown = keys.find((key) => !allowed.has(key.column));
      if (unknown) {
        ctx.addIssue({
          code: "custom",
          message: `Can't sort by "${unknown.column}". Sortable columns: ${names.join(", ")}`,
        });
        return z.NEVER;
      }
      if (keys.length > MAX_SORT_KEYS) {
        ctx.addIssue({ code: "custom", message: `Sort by at most ${MAX_SORT_KEYS} columns` });
        return z.NEVER;
      }
      return keys;
    })
    .optional()
    .describe(
      `Columns to sort by, separated by commas, such as ${example}. A leading - sorts that column in descending order. Rows are then ordered by primary key. ${describeSortNames(entity, entities)}`,
    );
};

/**
 * `search`, for entities with something to search in: text that a column, or the name of a record it refers to, must
 * contain. Empty text, as an HTML form sends for an empty box, searches for nothing, like an empty `sort`.
 */
export const searchShape = (entity: IEntity, entities: readonly IEntity[]): { search?: z.ZodType } => {
  const names = searchesOf(entity, entities).map(({ name }) => name);
  if (!names.length) return {};
  const records = new Set(includeNames(entity, entities));
  const [columns, others] = [names.filter((name) => !records.has(name)), names.filter((name) => records.has(name))];
  const places = [
    ...(columns.length ? [`one of these columns must contain: ${columns.join(", ")}`] : []),
    ...(others.length
      ? [`${columns.length ? "or " : ""}the name of one of these records must contain: ${others.join(", ")}`]
      : []),
  ];
  const search = z
    .string()
    .trim()
    .max(MAX_SEARCH_LENGTH)
    .refine((value) => !value.includes("\0"), { error: NO_NUL_ERROR })
    .transform((text) => text || undefined)
    .optional()
    .describe(`Case-insensitive text that ${places.join("; ")}. Empty text matches every row.`);
  return { search };
};

/**
 * GET list query: the column filters, plus `page`, `pageSize`, `sort`, `search` when the entity has text to search in,
 * and `include` when it refers to others. Unknown keys are rejected.
 */
export const generateListQuerySchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) => {
  const shape: Shape = {
    ...generateFilterSchema(entity, entities).shape,
    page: z.coerce.number().int().min(1).default(1).describe("The page to return, counting from 1."),
    pageSize: z.coerce
      .number()
      .int()
      .min(1)
      .max(LIST_PAGE_SIZE.max)
      .default(LIST_PAGE_SIZE.default)
      .describe("How many rows a page holds."),
    sort: sortSchema(entity, entities),
    ...searchShape(entity, entities),
    ...includeShape(entity, entities, "Records to put into each row, next to the column that refers to them."),
  };
  return z.object(shape).strict();
};

/** GET /:id query. It has always ignored unknown keys, so it takes them. */
export const generateGetQuerySchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) =>
  z.object(includeShape(entity, entities, "Records to put into it, next to the column that refers to them."));

/**
 * The list query string for the API docs: generateListQuerySchema's parameters, with each column filter's operators
 * listed one by one (see generateFilterDocsShape). It documents requests and never parses them.
 */
export const generateListQueryDocsSchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) => {
  const { shape } = generateListQuerySchema(entity, entities);
  const listParams = Object.fromEntries(LIST_PARAMS.filter((name) => name in shape).map((name) => [name, shape[name]]));
  return z.object({ ...generateFilterDocsShape(entity, entities), ...listParams });
};

/** `include` as a JSON list, for the MCP tools of entities that refer to others. */
export const generateIncludeSchema = (
  entity: IEntity,
  entities: readonly IEntity[],
  hint: string,
): { include?: z.ZodType } => {
  const names = includeNames(entity, entities);
  if (!names.length) return {};
  const include = z.array(z.enum(names as [string, ...string[]]));
  return { include: include.optional().describe(hint) };
};

/** What a list takes and an export doesn't: it has no pages, and a CSV file has no records inside records. */
const NOT_FOR_EXPORT = new Set(["page", "pageSize", "include"]);
const exportShape = (shape: Shape): Shape =>
  Object.fromEntries(Object.entries(shape).filter(([name]) => !NOT_FOR_EXPORT.has(name)));

/** GET export query: the list's filters, `sort` and `search`. */
export const generateExportQuerySchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) =>
  z.object(exportShape(generateListQuerySchema(entity, entities).shape)).strict();

/** The export query string for the API docs. */
export const generateExportQueryDocsSchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) =>
  z.object(exportShape(generateListQueryDocsSchema(entity, entities).shape));

/** POST import query. */
export const importQuerySchema = () =>
  z
    .object({
      existing: z
        .enum(["refuse", "update"])
        .default("refuse")
        .describe(
          "What to do about a record whose id is in the table already: `refuse` imports nothing, and `update` changes that record in the columns that the file has.",
        ),
    })
    .strict();

/** The primary key as a JSON value, for MCP tools. REST reads it from the URL instead (see crud-model). */
export const generateIdSchema = (entity: IEntity) => {
  const field = getPrimaryKeyField(entity);
  return valueSchema(field).describe(describeField(field));
};

/**
 * Column filters as JSON values, for MCP list tools: `{ price: 10 }`, or operators such as `{ price: { gte: 10 } }`.
 * Numbers and booleans arrive typed, and `null` matches NULL. Unknown keys are rejected.
 */
export const generateWhereSchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) => {
  const shape: Shape = {};
  for (const field of entity.fields) {
    const operators = filterOperators(field);
    if (operators.length) {
      shape[field.dbConfig.columnName] = filterSchema(field, operators, whereOperatorSchema)
        .optional()
        .describe(`${sentence(describeField(field, entities))} Operators: ${operators.join(", ")}.`);
    }
  }
  return z.object(shape).strict();
};
