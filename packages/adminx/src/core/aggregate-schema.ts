import { type IEntity, referencesOf } from "@/entities";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

import {
  AGGREGATE_FUNCTIONS,
  type AggregateFunction,
  DATE_INTERVALS,
  aggregateColumns,
  dateColumns,
  sortableColumns,
} from "@/entities/utils";
import {
  MAX_SORT_KEYS,
  commaList,
  generateFilterDocsShape,
  generateFilterSchema,
  generateIncludeSchema,
  generateWhereSchema,
  includeShape,
  searchShape,
} from "./crud-schema";

extendZodWithOpenApi(z);

type Shape = Record<string, z.ZodType>;

/** How many columns an aggregate can group by. */
export const MAX_GROUP_KEYS = 3;

/** How many groups an aggregate returns. */
export const AGGREGATE_LIMIT = { default: 100, max: 1000 } as const;

/** How many columns one function can take. */
const MAX_FUNCTION_COLUMNS = 10;

/** Query parameters of the aggregate endpoint that aren't column filters. A column named like one can't be filtered. */
export const AGGREGATE_PARAMS = new Set<string>([
  "groupBy",
  ...AGGREGATE_FUNCTIONS,
  "sort",
  "limit",
  "search",
  "include",
]);

const FUNCTION_HINTS: Record<AggregateFunction, string> = {
  sum: "Columns to add up in each group.",
  avg: "Columns to average in each group.",
  min: "Columns whose lowest or earliest value each group reports.",
  max: "Columns whose highest or latest value each group reports.",
};

const GROUP_BY_HINT = `Columns to group rows by, at most ${MAX_GROUP_KEYS}, each once. A date column can be grouped by ${DATE_INTERVALS.join(", ")}: each group is then the first day of its period, such as 2026-12-01. Without groupBy, one group covers every matching row.`;

const SORT_HINT =
  "Sort groups by count, a grouped column, or a function of a column such as sum.price, which is then computed too. Groups are then ordered by the grouped columns.";

const INCLUDE_HINT = "Records to put into each group, next to the grouped column that refers to them.";

/** What can be sorted by: the row count, a column that can be grouped, and every function of a column it takes. */
const sortKeys = (entity: IEntity): [string, ...string[]] => [
  "count",
  ...sortableColumns(entity),
  ...AGGREGATE_FUNCTIONS.flatMap((fn) => aggregateColumns(entity, fn).map((column) => `${fn}.${column}`)),
];

type Parsed = { groupBy?: unknown; sort?: unknown; include?: unknown };

type ParsedItem<K extends string> = Record<K, string> & { index: number; [name: string]: unknown };

/** The items of a list argument that parsed into objects with a string `key`, with their indexes. */
const parsedItems = <K extends string>(list: unknown, key: K): ParsedItem<K>[] =>
  (Array.isArray(list) ? list : []).flatMap((item, index) =>
    typeof item?.[key] === "string" ? [{ ...item, index }] : [],
  );

/**
 * Rules that span arguments: a date interval only on a date column, each column grouped once, sort by what's grouped,
 * include records that a grouped column refers to. Zod runs this even when an argument failed its own check, so it
 * skips values that didn't parse.
 */
const checkAggregate =
  (entity: IEntity, entities: readonly IEntity[]) =>
  ({ groupBy, sort, include }: Parsed, ctx: z.RefinementCtx) => {
    const dates = dateColumns(entity);
    const groups = parsedItems(groupBy, "column");
    for (const { column, interval, index } of groups) {
      if (interval && !dates.includes(column)) {
        ctx.addIssue({
          code: "custom",
          path: ["groupBy", index],
          message: `Only date columns can be grouped by ${interval}. Date columns: ${dates.join(", ") || "none"}`,
        });
      }
      if (groups.find((key) => key.column === column)?.index !== index) {
        ctx.addIssue({ code: "custom", path: ["groupBy", index], message: `Group by ${column} once` });
      }
    }
    for (const { by, index } of parsedItems(sort, "by")) {
      if (by !== "count" && !by.includes(".") && !groups.some((key) => key.column === by)) {
        ctx.addIssue({
          code: "custom",
          path: ["sort", index],
          message: `Can't sort by ${by}, which isn't grouped. Sort by count, a column in groupBy, or a function of a column such as sum.price`,
        });
      }
    }
    const references = referencesOf(entity, entities);
    for (const [index, name] of (Array.isArray(include) ? include : []).entries()) {
      const column = references.find((reference) => reference.name === name)?.field.dbConfig.columnName;
      if (column && !groups.some((key) => key.column === column)) {
        ctx.addIssue({
          code: "custom",
          path: ["include", index],
          message: `Can't include ${name} without its column. Add ${column} to groupBy`,
        });
      }
    }
  };

/** The functions the entity has columns for, as `make` builds them, such as `sum: z.array(z.enum(["price"]))`. */
const functionShape = (entity: IEntity, make: (columns: [string, ...string[]]) => z.ZodType): Shape => {
  const shape: Shape = {};
  for (const fn of AGGREGATE_FUNCTIONS) {
    const columns = aggregateColumns(entity, fn);
    if (columns.length) shape[fn] = make(columns as [string, ...string[]]).describe(FUNCTION_HINTS[fn]);
  }
  return shape;
};

/** A group in the query string: a column, or a date column and an interval, as in `created_at:month`. */
const groupKeyText = (entity: IEntity) => {
  const groupable = sortableColumns(entity);
  return z.string().transform((text, ctx) => {
    const [column, interval, ...rest] = text.split(":");
    if (!groupable.includes(column)) {
      ctx.addIssue({
        code: "custom",
        message: `Can't group by "${column}". Columns: ${groupable.join(", ")}`,
      });
      return z.NEVER;
    }
    if (interval === undefined) return { column };
    if (rest.length || !(DATE_INTERVALS as readonly string[]).includes(interval)) {
      ctx.addIssue({
        code: "custom",
        message: `Unknown interval "${[interval, ...rest].join(":")}". Intervals: ${DATE_INTERVALS.join(", ")}`,
      });
      return z.NEVER;
    }
    return { column, interval };
  });
};

/** `sort` in the query string: keys separated by commas, each prefixed with `-` to sort descending. */
const sortText = (entity: IEntity) => {
  const keys = sortKeys(entity);
  return z.string().transform((value, ctx) => {
    const parsed = value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((key) => (key.startsWith("-") ? { by: key.slice(1), descending: true } : { by: key }));
    const unknown = parsed.find(({ by }) => !keys.includes(by));
    if (unknown) {
      ctx.addIssue({
        code: "custom",
        message: `Can't sort by "${unknown.by}". Sort by count, a grouped column, or a function of a column such as sum.price`,
      });
      return z.NEVER;
    }
    if (parsed.length > MAX_SORT_KEYS) {
      ctx.addIssue({ code: "custom", message: `Sort by at most ${MAX_SORT_KEYS} keys` });
      return z.NEVER;
    }
    return parsed;
  });
};

/** The aggregate endpoint's own query parameters, for both parsing and the API docs. */
const aggregateParamsShape = (entity: IEntity, entities: readonly IEntity[]): Shape => ({
  groupBy: commaList(groupKeyText(entity), MAX_GROUP_KEYS)
    .optional()
    .describe(`${GROUP_BY_HINT} Separate them with commas, as in groupBy=genre,created_at:month.`),
  ...functionShape(entity, (columns) =>
    commaList(z.enum(columns), MAX_FUNCTION_COLUMNS)
      .optional()
      .openapi({ param: { style: "form", explode: false } }),
  ),
  sort: sortText(entity)
    .optional()
    .describe(`${SORT_HINT} Separate keys with commas, and start one with - to sort descending, as in sort=-count.`),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(AGGREGATE_LIMIT.max)
    .default(AGGREGATE_LIMIT.default)
    .describe("The most groups to return."),
  ...searchShape(entity, entities),
  ...includeShape(entity, entities, INCLUDE_HINT),
});

/**
 * GET /api/<table>/aggregate query: the column filters (a column named like an aggregate parameter is left out), plus
 * groupBy, the functions the entity has columns for, sort, limit and, where the entity has what they're about, search
 * and include.
 */
export const generateAggregateQuerySchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) =>
  z
    .object({
      ...generateFilterSchema(entity, entities, AGGREGATE_PARAMS).shape,
      ...aggregateParamsShape(entity, entities),
    })
    .strict()
    .superRefine(checkAggregate(entity, entities));

/** The same query string for the API docs, with a parameter for each filter operator. It never parses requests. */
export const generateAggregateQueryDocsSchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) =>
  z.object({
    ...generateFilterDocsShape(entity, entities, AGGREGATE_PARAMS),
    ...aggregateParamsShape(entity, entities),
  });

/** The MCP aggregate tool's input: the list tool's where and search, and the aggregate's arguments as JSON. */
export const generateAggregateInputSchema = (entity: IEntity, entities: readonly IEntity[] = [entity]) => {
  const shape: Shape = {
    where: generateWhereSchema(entity, entities)
      .optional()
      .describe("Aggregate only rows that match every condition, as the list tool's where."),
    groupBy: z
      .array(
        z
          .object({
            column: z.enum(sortableColumns(entity) as [string, ...string[]]).describe("A column to group by."),
            interval: z
              .enum(DATE_INTERVALS)
              .optional()
              .describe("For a date column: group by the period each value falls in."),
          })
          .strict(),
      )
      .max(MAX_GROUP_KEYS)
      .optional()
      .describe(GROUP_BY_HINT),
    ...functionShape(entity, (columns) => z.array(z.enum(columns)).max(MAX_FUNCTION_COLUMNS).optional()),
    sort: z
      .array(
        z
          .object({
            by: z.enum(sortKeys(entity)).describe("count, a grouped column, or a function of a column."),
            descending: z.boolean().default(false).describe("Sort from the highest or latest value down."),
          })
          .strict(),
      )
      .max(MAX_SORT_KEYS)
      .optional()
      .describe(SORT_HINT),
    limit: z
      .number()
      .int()
      .min(1)
      .max(AGGREGATE_LIMIT.max)
      .default(AGGREGATE_LIMIT.default)
      .describe("The most groups to return."),
    ...searchShape(entity, entities),
    ...generateIncludeSchema(entity, entities, INCLUDE_HINT),
  };
  return z.object(shape).strict().superRefine(checkAggregate(entity, entities));
};

/** The aggregate response, for the API docs. */
export const aggregateResultSchema = z.object({
  groups: z.array(
    z.object({
      group: z
        .record(z.string(), z.unknown())
        .describe(
          "The grouped columns and their values, with the records that include names. A date period is its first day, such as 2026-12-01.",
        ),
      count: z.number().int().describe("How many rows the group has."),
      ...Object.fromEntries(
        AGGREGATE_FUNCTIONS.map((fn) => [
          fn,
          z
            .record(z.string(), z.unknown())
            .optional()
            .describe(`Each requested column's ${fn}, or null when it has no values.`),
        ]),
      ),
    }),
  ),
  hasMore: z.boolean().describe("Whether more groups exist than the limit let through."),
});
