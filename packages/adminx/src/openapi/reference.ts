import { describeField } from "@/core/crud-schema";
import { type EntityDefinition, type IEntity, resolveEntity } from "@/entities";
import {
  type EntityField,
  assertValidEntities,
  getPrimaryKeyField,
  hasGeneratedPrimaryKey,
  isAutoTimestamp,
  isMultiSelect,
  searchableColumns,
  sortableColumns,
  withArticle,
} from "@/entities/utils";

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
const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\n/g, " ");
const anchor = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, "")
    .replace(/ /g, "-");

/** A plausible value for a field, for request examples. */
const exampleValue = (field: EntityField): unknown => {
  const options = field.inputOptions.selectOptions;
  if (isMultiSelect(field) && options?.length) return [options[0].value];
  if (field.inputOptions.type === "select" && options?.length) return options[0].value;
  switch (field.dbConfig.type) {
    case "boolean":
      return true;
    case "smallint":
    case "integer":
      return 1;
    case "float":
      return 9.99;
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
      return `${field.inputOptions.label} example`;
  }
};

const fieldNotes = (entity: IEntity, field: EntityField): string => {
  const primaryKey = getPrimaryKeyField(entity);
  const notes: string[] = [];
  if (field === primaryKey) notes.push(hasGeneratedPrimaryKey(field) ? "Primary key, generated" : "Primary key");
  if (field.dbConfig.unique && field !== primaryKey) notes.push("Unique");
  const options = field.inputOptions.selectOptions;
  if (options?.length) {
    const values = options.map((option) => code(option.value)).join(", ");
    notes.push(isMultiSelect(field) ? `A list of: ${values}` : `One of: ${values}`);
  }
  const description = describeField(field);
  const label = field.inputOptions.label;
  if (description !== label) notes.push(description.slice(label.length + 2));
  return notes.join(". ");
};

const requiredOnCreate = (entity: IEntity, field: EntityField): string => {
  if (isAutoTimestamp(field)) return "Set by the server";
  if (field === getPrimaryKeyField(entity) && hasGeneratedPrimaryKey(field)) return "No";
  return field.dbConfig.nullable ? "No" : "Yes";
};

const entitySection = (entity: IEntity, apiPath: string, mcpPath: string | null): string => {
  const { tableName } = entity.dbConfig;
  const { singularName, pluralName, description } = entity.display;
  const path = `${apiPath}/${tableName}`;
  const primaryKey = getPrimaryKeyField(entity);
  const writable = entity.fields.filter(
    (field) => !isAutoTimestamp(field) && !(field === primaryKey && hasGeneratedPrimaryKey(field)),
  );
  const example = Object.fromEntries(writable.map((field) => [field.dbConfig.columnName, exampleValue(field)]));
  const searchable = searchableColumns(entity);
  const filterable = entity.fields
    .filter(
      (field) =>
        field.dbConfig.type !== "jsonb" && !["page", "pageSize", "sort", "search"].includes(field.dbConfig.columnName),
    )
    .map((field) => code(field.dbConfig.columnName));

  const lines = [
    `## ${pluralName}`,
    "",
    ...(description ? [description, ""] : []),
    `Table ${code(tableName)}.`,
    "",
    "| Method | Path | Does |",
    "| --- | --- | --- |",
    `| GET | ${code(path)} | List ${pluralName.toLowerCase()}, a page at a time |`,
    `| GET | ${code(`${path}/:id`)} | Get ${withArticle(singularName.toLowerCase())} |`,
    `| POST | ${code(path)} | Create ${withArticle(singularName.toLowerCase())} (201) |`,
    `| PATCH | ${code(`${path}/:id`)} | Change some fields of ${withArticle(singularName.toLowerCase())} |`,
    `| DELETE | ${code(`${path}/:id`)} | Delete ${withArticle(singularName.toLowerCase())} |`,
    "",
    "### Fields",
    "",
    "| Column | Type | Required on create | Notes |",
    "| --- | --- | --- | --- |",
    ...entity.fields.map(
      (field) =>
        `| ${code(field.dbConfig.columnName)} | ${field.dbConfig.type}${field.dbConfig.nullable ? ", nullable" : ""} | ${requiredOnCreate(entity, field)} | ${cell(fieldNotes(entity, field))} |`,
    ),
    "",
    "### Listing",
    "",
    `- ${code("page")} (from 1) and ${code("pageSize")} (1 to 100, 25 by default) pick the page.`,
    `- ${code("sort")} takes columns separated by commas, each with a leading ${code("-")} to sort it in descending order. Sortable: ${sortableColumns(entity).map(code).join(", ")}.`,
    ...(searchable.length
      ? [`- ${code("search")} finds text, ignoring case, in ${searchable.map(code).join(", ")}.`]
      : []),
    `- Any other parameter filters a column by its exact value: ${filterable.join(", ")}.`,
    "",
    `The response's ${code("responseObject")} is ${code("{ rows, total, page, pageSize }")}.`,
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
      `AI agents connected to ${code(mcpPath)} manage ${pluralName.toLowerCase()} with the tools ${["list", "get", "create", "update", "delete"].map((action) => code(`${tableName}_${action}`)).join(", ")}.`,
      "",
    );
  }
  return lines.join("\n");
};

/**
 * A Markdown reference of the REST API AdminX serves for these entities: endpoints, fields, list parameters and
 * examples, for people and for AI agents.
 */
export function generateReference(entities: Array<EntityDefinition | IEntity>, options: ReferenceOptions = {}): string {
  const resolved = entities.map(resolveEntity);
  assertValidEntities(resolved);
  const { title = "AdminX API", apiPath = "/api", mcpPath = "/mcp" } = options;

  return [
    `# ${title}`,
    "",
    ...(options.description ? [options.description, ""] : []),
    "Generated by AdminX from the entity definitions.",
    "",
    "## Conventions",
    "",
    `- Every response is JSON in the same envelope: ${code("{ success, message, responseObject, statusCode }")}.`,
    `- Field names are column names. Send numbers and booleans as JSON values, dates as ${code("YYYY-MM-DD")} and date-times as ISO 8601 text.`,
    `- An invalid request gets a 400 whose ${code("responseObject.errors")} lists each problem as ${code("{ in, path, message }")}. A duplicate of a unique value gets a 409, and an unknown id a 404.`,
    "",
    "## Entities",
    "",
    ...resolved.map(
      (entity) =>
        `- [${entity.display.pluralName}](#${anchor(entity.display.pluralName)}): ${code(`${apiPath}/${entity.dbConfig.tableName}`)}`,
    ),
    "",
    ...resolved.map((entity) => entitySection(entity, apiPath, mcpPath)),
  ].join("\n");
}
