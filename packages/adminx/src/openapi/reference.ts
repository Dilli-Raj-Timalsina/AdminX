import { AGGREGATE_LIMIT, MAX_GROUP_KEYS } from "@/core/aggregate-schema";
import { LIST_PAGE_SIZE, LIST_PARAMS, describeField, includeNames } from "@/core/crud-schema";
import {
  type IEntity,
  type OnDelete,
  describeDeletion,
  describeRules,
  fieldRules,
  filterOperators,
  referencesOf,
  searchesOf,
} from "@/entities";
import { FORMATS } from "@/entities/rules";
import {
  type EntityField,
  aggregateColumns,
  dateColumns,
  getPrimaryKeyField,
  hasGeneratedPrimaryKey,
  instantColumns,
  isAutoTimestamp,
  isMultiSelect,
  isRequiredOnCreate,
  sortNames,
  sortableColumns,
  withArticle,
} from "@/entities/utils";
import { type EntitySource, loadEntities } from "@/load-entities";
import { tableCell } from "./markdown";

export type ReferenceOptions = {
  /** Default: "AdminX API". */
  title?: string;
  description?: string;
  /** Where the CRUD endpoints are served. Default: "/api". */
  apiPath?: string;
  /** Where the MCP endpoint is served, or null when it's off. Default: "/mcp". */
  mcpPath?: string | null;
};

const code = (text: string) => `\`${text}\``;
const anchor = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, "")
    .replace(/ /g, "-");

/** A plausible value for a field, for request examples. It follows the field's rules, except for a pattern. */
const exampleValue = (field: EntityField): unknown => {
  const options = field.inputOptions.selectOptions;
  const { min, max, minLength = 0, maxLength, format } = fieldRules(field) ?? {};
  const inRange = (value: number) => Math.min(Math.max(value, min ?? value), max ?? Number.POSITIVE_INFINITY);
  const text = `${field.inputOptions.label} example`;
  if (isMultiSelect(field) && options?.length) return [options[0].value];
  if (field.inputOptions.type === "select" && options?.length) return options[0].value;
  switch (field.dbConfig.type) {
    case "boolean":
      return true;
    case "smallint":
    case "integer":
      return inRange(1);
    case "float":
      return inRange(9.99);
    case "date":
      return "2025-01-31";
    case "timestamp":
      return "2025-01-31T09:30:00";
    case "timestamptz":
      return "2025-01-31T09:30:00Z";
    case "uuid":
      return "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b";
    case "jsonb":
      return { key: "value" };
    case "char":
      return "A";
    default:
      return format ? FORMATS[format].example : text.padEnd(minLength, ` ${text}`).slice(0, maxLength);
  }
};

const ON_DELETE: Record<OnDelete, string> = {
  restrict: "Keeps that record from being deleted",
  cascade: "Deleted together with that record",
  "set-null": "Emptied when that record is deleted",
};

const fieldNotes = (entity: IEntity, entities: readonly IEntity[], field: EntityField): string => {
  const primaryKey = getPrimaryKeyField(entity);
  const notes: string[] = [];
  if (field === primaryKey) notes.push(hasGeneratedPrimaryKey(field) ? "Primary key, generated" : "Primary key");
  if (field.dbConfig.unique && field !== primaryKey) notes.push("Unique");
  if (field.dbConfig.default !== undefined) notes.push(`${code(JSON.stringify(field.dbConfig.default))} by default`);
  const reference = referencesOf(entity, entities).find((candidate) => candidate.field === field);
  if (reference) {
    const { singularName, pluralName } = reference.target.display;
    notes.push(
      `The id of ${withArticle(singularName.toLowerCase())}, from [${pluralName}](#${anchor(pluralName)})`,
      `${code(`include=${reference.name}`)} reads the record`,
      ON_DELETE[field.dbConfig.onDelete ?? "restrict"],
    );
  }
  const options = field.inputOptions.selectOptions;
  if (options?.length) {
    const values = options.map((option) => code(option.value)).join(", ");
    notes.push(isMultiSelect(field) ? `A list of: ${values}` : `One of: ${values}`);
  }
  const rules = describeRules(fieldRules(field), code).join(", ");
  if (rules) notes.push(rules.charAt(0).toUpperCase() + rules.slice(1));
  const description = describeField(field);
  const label = field.inputOptions.label;
  if (description !== label) notes.push(description.slice(label.length + 2));
  return notes.join(". ");
};

const requiredOnCreate = (entity: IEntity, field: EntityField): string => {
  if (isAutoTimestamp(field)) return "Set by the server";
  return isRequiredOnCreate(entity, field) ? "Yes" : "No";
};

const entitySection = (
  entity: IEntity,
  entities: readonly IEntity[],
  apiPath: string,
  mcpPath: string | null,
): string => {
  const { tableName } = entity.dbConfig;
  const { singularName, pluralName, description } = entity.display;
  const path = `${apiPath}/${tableName}`;
  const primaryKey = getPrimaryKeyField(entity);
  const writable = entity.fields.filter(
    (field) => !isAutoTimestamp(field) && !(field === primaryKey && hasGeneratedPrimaryKey(field)),
  );
  const example = Object.fromEntries(writable.map((field) => [field.dbConfig.columnName, exampleValue(field)]));
  const searchable = searchesOf(entity, entities).map(({ name }) => name);
  const records = includeNames(entity, entities);
  const names = records.map(code).join(", ");
  const onDelete = describeDeletion(entity, entities);
  const reserved = new Set<string>(LIST_PARAMS);
  const filterable = entity.fields.filter(
    (field) => filterOperators(field).length > 0 && !reserved.has(field.dbConfig.columnName),
  );
  const numbers = aggregateColumns(entity, "sum");
  const ranged = aggregateColumns(entity, "min");
  const dates = dateColumns(entity);
  const instants = instantColumns(entity);

  const lines = [
    `## ${pluralName}`,
    "",
    ...(description ? [description, ""] : []),
    `Table ${code(tableName)}.`,
    "",
    "| Method | Path | Does |",
    "| --- | --- | --- |",
    `| GET | ${code(path)} | List ${pluralName.toLowerCase()}, a page at a time |`,
    `| GET | ${code(`${path}/aggregate`)} | Count ${pluralName.toLowerCase()} and total their columns, by group |`,
    `| GET | ${code(`${path}/export`)} | Export ${pluralName.toLowerCase()} as CSV, with the list's filters, ${code("search")} and ${code("sort")} |`,
    `| GET | ${code(`${path}/:id`)} | Get ${withArticle(singularName.toLowerCase())} |`,
    `| POST | ${code(path)} | Create ${withArticle(singularName.toLowerCase())} (201) |`,
    `| POST | ${code(`${path}/import`)} | Import ${pluralName.toLowerCase()} from a CSV file, all of them or none |`,
    `| PATCH | ${code(`${path}/:id`)} | Change some fields of ${withArticle(singularName.toLowerCase())} |`,
    `| DELETE | ${code(`${path}/:id`)} | Delete ${withArticle(singularName.toLowerCase())} |`,
    "",
    ...(onDelete.length
      ? [`About deleting ${withArticle(singularName.toLowerCase())}: ${onDelete.join(" ")}`, ""]
      : []),
    "### Fields",
    "",
    "| Column | Type | Required on create | Filters | Notes |",
    "| --- | --- | --- | --- | --- |",
    ...entity.fields.map(
      (field) =>
        `| ${code(field.dbConfig.columnName)} | ${field.dbConfig.type}${field.dbConfig.nullable ? ", nullable" : ""} | ${requiredOnCreate(entity, field)} | ${filterOperators(field).join(", ")} | ${tableCell(fieldNotes(entity, entities, field))} |`,
    ),
    "",
    "### Listing",
    "",
    `- ${code("page")} (from 1) and ${code("pageSize")} (1 to ${LIST_PAGE_SIZE.max}, ${LIST_PAGE_SIZE.default} by default) pick the page.`,
    `- ${code("sort")} takes columns separated by commas, each with a leading ${code("-")} to sort it in descending order. Sortable: ${sortNames(entity, entities).map(code).join(", ")}.${records.length ? " Records sort by their names." : ""}`,
    ...(searchable.length
      ? [
          `- ${code("search")} finds text, ignoring case, in ${searchable.map(code).join(", ")}.${records.length ? " Records are searched by their names." : ""}`,
        ]
      : []),
    ...(records.length
      ? [
          `- ${code("include")} takes names of records, separated by commas, and puts each into the rows that refer to it: ${names}. It does the same in a single read.`,
        ]
      : []),
    ...(filterable.length
      ? [
          `- ${code("column=value")} keeps the rows whose column has that value, and ${code("column[operator]=value")} compares with one of the operators in the Filters column: ${code("ne")}, ${code("gt")}, ${code("gte")}, ${code("lt")}, ${code("lte")}, ${code("in")} (values separated by commas), ${code("contains")} (text, ignoring case), ${code("has")} (an option of a list) or ${code("null")} (${code("true")} or ${code("false")}). Filterable: ${filterable.map((field) => code(field.dbConfig.columnName)).join(", ")}.`,
        ]
      : []),
    "",
    `The response's ${code("responseObject")} is ${code("{ rows, total, page, pageSize }")}.`,
    "",
    "### Aggregating",
    "",
    `- ${code("groupBy")} takes up to ${MAX_GROUP_KEYS} columns separated by commas, from ${sortableColumns(entity).map(code).join(", ")}${dates.length ? `. A date column can be grouped by period, such as ${code(`${dates[0]}:month`)}, with ${code("year")}, ${code("quarter")}, ${code("month")}, ${code("week")} or ${code("day")}` : ""}. Without it, the whole table is one group.`,
    ...(instants.length
      ? [
          `- ${code("timeZone")}, an IANA name such as ${code("Asia/Kathmandu")}, sets the time zone of the periods of ${instants.map(code).join(", ")}. Without it, they follow the database's.`,
        ]
      : []),
    ...(numbers.length
      ? [
          `- ${code("sum")} and ${code("avg")} take number columns separated by commas: ${numbers.map(code).join(", ")}.`,
        ]
      : []),
    ...(ranged.length
      ? [`- ${code("min")} and ${code("max")} take number and date columns: ${ranged.map(code).join(", ")}.`]
      : []),
    `- The list's filters and ${code("search")} narrow the rows first. ${code("sort")} orders the groups by ${code("count")}, a grouped column or a function of a column, such as ${code("-count")}, and ${code("limit")} (1 to ${AGGREGATE_LIMIT.max}, ${AGGREGATE_LIMIT.default} by default) caps how many come back.`,
    ...(records.length ? [`- ${code("include")} puts records into the groups of the columns that refer to them.`] : []),
    "",
    `The response's ${code("responseObject")} is ${code("{ groups: [{ group, count, sum, avg, min, max }], hasMore }")}.`,
    "",
    "### Example",
    "",
    "```sh",
    `curl -X POST http://localhost:8080${path} \\`,
    "  -H 'Content-Type: application/json' \\",
    `  -d '${JSON.stringify(example)}'`,
    "```",
    "",
  ];
  if (mcpPath) {
    lines.push(
      `AI agents connected to ${code(mcpPath)} manage ${pluralName.toLowerCase()} with the tools ${["list", "aggregate", "get", "create", "update", "delete"].map((action) => code(`${tableName}_${action}`)).join(", ")}.`,
      "",
    );
  }
  return lines.join("\n");
};

/**
 * A Markdown reference of the REST API AdminX serves for these entities: endpoints, fields, list parameters and
 * examples, for people and for AI agents.
 */
export function generateReference(entities: EntitySource[], options: ReferenceOptions = {}): string {
  const resolved = loadEntities(entities);
  const { title = "AdminX API", apiPath = "/api", mcpPath = "/mcp" } = options;

  return [
    `# ${title}`,
    "",
    ...(options.description ? [options.description, ""] : []),
    "Generated by AdminX from the entity definitions.",
    "",
    "## Conventions",
    "",
    `- Every response but an export is JSON in the same envelope: ${code("{ success, message, responseObject, statusCode }")}.`,
    `- Field names are column names. Send numbers and booleans as JSON values, dates as ${code("YYYY-MM-DD")} and date-times as ISO 8601 text.`,
    `- An invalid request gets a 400 whose ${code("responseObject.errors")} lists each problem as ${code("{ in, path, message }")}. A duplicate of a unique value gets a 409, and an unknown id a 404.`,
    ...(resolved.some((entity) => includeNames(entity, resolved).length)
      ? [
          "- A column that refers to another record holds its id. An id that no record has gets a 409, and so does deleting a record that others still need.",
        ]
      : []),
    `- An import takes a CSV file as its body, with ${code("Content-Type: text/csv")} and the columns' names in the first row. ${code("?existing=update")} changes the records whose id is in the table already.`,
    "",
    "## Entities",
    "",
    ...resolved.map(
      (entity) =>
        `- [${entity.display.pluralName}](#${anchor(entity.display.pluralName)}): ${code(`${apiPath}/${entity.dbConfig.tableName}`)}`,
    ),
    "",
    ...resolved.map((entity) => entitySection(entity, resolved, apiPath, mcpPath)),
  ].join("\n");
}
