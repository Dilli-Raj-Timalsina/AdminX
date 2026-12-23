import { type IEntity, fieldRules, filterOperators } from "@/entities";
import {
  type CallToolResult,
  McpServer,
  ResourceNotFoundError,
  ResourceTemplate,
  type ToolAnnotations,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import { MAX_GROUP_KEYS, generateAggregateInputSchema } from "@/core/aggregate-schema";
import {
  MAX_SORT_KEYS,
  generateCreateSchema,
  generateIdSchema,
  generateUpdateSchema,
  generateWhereSchema,
  searchSchema,
} from "@/core/crud-schema";
import type { AggregateQuery, CrudService, GroupKey } from "@/core/crud-service";
import type { ServiceResponse } from "@/core/service-response";
import {
  getPrimaryKeyField,
  hasGeneratedPrimaryKey,
  isAutoTimestamp,
  isMultiSelect,
  searchableColumns,
  sortableColumns,
  withArticle,
} from "@/entities/utils";
import { type OpenApiDocument, documentAt } from "@/openapi/document";
import { VERSION } from "@/version";
import { toolSchema } from "./tool-schema";

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

const ACTIONS = ["list", "aggregate", "get", "create", "update", "delete"] as const;

/** The OpenAPI document's resource. */
export const OPENAPI_URI = "adminx://openapi.json";
/** One resource per entity, by table name, such as adminx://entities/users. */
export const ENTITY_URI_TEMPLATE = "adminx://entities/{table}";
const entityUri = (tableName: string) => `adminx://entities/${tableName}`;

const instructions = ({ openapi }: { openapi: boolean }) =>
  `AdminX generates a Postgres table, a REST API and an admin panel from each entity definition. These tools read and change the same data, with the same validation as the REST API.

- Call describe_entities first to see every entity, its fields and their rules.
- Each entity has <table>_list, <table>_aggregate, <table>_get, <table>_create, <table>_update and <table>_delete tools.
- Field names are column names. Send numbers and booleans as JSON values, and dates as strings.
- To find rows, pass <table>_list a where object. A column's value matches exactly; operators such as {"gte": 10}, {"in": ["a", "b"]}, {"contains": "text"} and {"null": true} narrow further. describe_entities lists each field's operators.
- To count, total, average or find trends, call <table>_aggregate rather than listing every row: it groups rows by columns or by date (year, quarter, month, week or day) and returns each group's count and the sum, avg, min and max you ask for.
- A failed call says which field is wrong and why. Correct the input and call the tool again.
- Resources: ${ENTITY_URI_TEMPLATE} is an entity's whole definition, with the defaults filled in${openapi ? `, and ${OPENAPI_URI} is the REST API's OpenAPI document, for writing code that calls the API` : ""}.`;

const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

/** What differs between requests: where AdminX is mounted, such as "" or "/backoffice". */
export type McpRequest = { mountPath: string };
type Registration = (server: McpServer, request: McpRequest) => void;
type Row = Record<string, unknown>;

const success = (data: Row): CallToolResult => {
  // A JSON round trip sends dates and other driver values the way the REST API does.
  const structuredContent: Row = JSON.parse(JSON.stringify(data));
  return { content: [{ type: "text", text: JSON.stringify(structuredContent) }], structuredContent };
};

// A tool error, not a protocol error, so the model reads the message and can correct its input.
const failure = (message: string): CallToolResult => ({ content: [{ type: "text", text: message }], isError: true });

const respond = (response: ServiceResponse<any>, toResult: (data: any) => Row): CallToolResult =>
  response.success ? success(toResult(response.responseObject)) : failure(response.message);

/** What describe_entities reports about an entity: enough to plan calls without reading the source. */
export const describeEntity = (entity: IEntity, { apiPath = "/api" }: { apiPath?: string } = {}) => {
  const primaryKey = getPrimaryKeyField(entity);
  const { tableName } = entity.dbConfig;
  const { singularName, pluralName, description } = entity.display;
  return {
    name: singularName,
    pluralName,
    ...(description && { description }),
    table: tableName,
    restPath: `${apiPath}/${tableName}`,
    tools: ACTIONS.map((action) => `${tableName}_${action}`),
    fields: entity.fields.map((field) => {
      const { columnName, type, nullable = false, unique = false } = field.dbConfig;
      const { label, helpText, selectOptions } = field.inputOptions;
      const isPrimaryKey = field === primaryKey;
      const operators = filterOperators(field);
      const rules = fieldRules(field);
      // Postgres fills in generated primary keys and auto timestamps; clients can't set the timestamps at all.
      const generated = isPrimaryKey ? hasGeneratedPrimaryKey(field) : isAutoTimestamp(field);
      return {
        column: columnName,
        label,
        type,
        requiredOnCreate: !nullable && !generated,
        nullable,
        unique: unique || isPrimaryKey,
        ...(isPrimaryKey && { primaryKey: true }),
        ...((isPrimaryKey || generated) && { generated }),
        ...((field.inputOptions.type === "select" || isMultiSelect(field)) &&
          selectOptions?.length && { options: selectOptions.map((option) => option.value) }),
        // The value is a JSON array of options rather than one of them.
        ...(isMultiSelect(field) && { multiple: true }),
        // What a value must be to be saved, such as { min: 0 } or { format: "email" }.
        ...(rules && { rules }),
        // What <table>_list's where takes for this field, such as ["eq", "ne", "gt", ...].
        ...(operators.length > 0 && { operators }),
        ...(helpText && { helpText }),
      };
    }),
  };
};

const describeEntitiesTool = (entities: IEntity[], apiPath: string): Registration => {
  const result = { entities: entities.map((entity) => describeEntity(entity, { apiPath })) };
  return (server) =>
    server.registerTool(
      "describe_entities",
      {
        title: "Describe entities",
        description:
          "List every entity (table) AdminX serves: its fields, their types and rules, and the tools that manage it. Call this before the other tools.",
        annotations: READ_ONLY,
      },
      async () => success(result),
    );
};

const json = (uri: URL, text: string) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text }] });

/** The document served at <docs>/openapi.json, with the same server URL. */
const openApiResource =
  (document: OpenApiDocument): Registration =>
  (server, { mountPath }) =>
    server.registerResource(
      "openapi",
      OPENAPI_URI,
      {
        title: "OpenAPI document",
        description:
          "The REST API's OpenAPI 3.0 document: every endpoint, parameter and schema. Each operationId is the name of the matching tool, such as users_list. Paths are relative to the server URL, where AdminX is mounted.",
        mimeType: "application/json",
      },
      async (uri) => json(uri, JSON.stringify(documentAt(document, mountPath))),
    );

/** Each entity's definition, as the admin panel gets it: JSON, so functions such as saveOptions.validate are left out. */
const entityResources = (entities: IEntity[]): Registration => {
  const definitions = new Map(entities.map((entity) => [entity.dbConfig.tableName, JSON.stringify(entity)]));
  const resources = entities.map((entity) => {
    const { tableName } = entity.dbConfig;
    const { singularName, pluralName, description } = entity.display;
    return {
      uri: entityUri(tableName),
      name: tableName,
      title: `${singularName} definition`,
      description: `The definition of ${pluralName}${description ? ` (${description})` : ""}: its table, fields, column types, inputs and rules.`,
      mimeType: "application/json",
    };
  });
  const tables = [...definitions.keys()];
  return (server) =>
    server.registerResource(
      "entity",
      new ResourceTemplate(ENTITY_URI_TEMPLATE, {
        list: () => ({ resources }),
        complete: { table: (value) => tables.filter((table) => table.startsWith(value)) },
      }),
      {
        title: "Entity definition",
        description:
          "An entity's whole definition, by table name, with the defaults defineEntity fills in. describe_entities summarizes every entity; this has the rest, such as indexes and input options.",
        mimeType: "application/json",
      },
      async (uri, { table }) => {
        const definition = typeof table === "string" ? definitions.get(table) : undefined;
        if (definition === undefined) {
          throw new ResourceNotFoundError(
            uri.href,
            `No entity has the table ${JSON.stringify(table)}. The tables are ${tables.join(", ")}.`,
          );
        }
        return json(uri, definition);
      },
    );
};

/** The tools for one entity, named <table>_<action>. Input goes through the REST API's Zod schemas. */
const entityTools = (entity: IEntity, crudService: CrudService): Registration[] => {
  const { tableName } = entity.dbConfig;
  const { singularName, pluralName, description } = entity.display;
  const about = description ? ` (${description})` : "";
  const id = generateIdSchema(entity);
  const sortable = sortableColumns(entity) as [string, ...string[]];
  const searchable = searchableColumns(entity).length > 0;

  const listInput = toolSchema(
    z
      .object({
        where: generateWhereSchema(entity)
          .optional()
          .describe(
            'Keep only rows that match every condition. Give a column a value to match it exactly (null matches empty values), or an object of operators such as {"gte": 10, "lt": 20}.',
          ),
        ...(searchable && { search: searchSchema(entity) }),
        sort: z
          .array(
            z
              .object({
                column: z.enum(sortable).describe("A column to sort by."),
                descending: z.boolean().default(false).describe("Sort from the highest or latest value down."),
              })
              .strict(),
          )
          .max(MAX_SORT_KEYS)
          .optional()
          .describe("Columns to sort by, most important first. Rows are then ordered by primary key."),
        limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT).describe("The most rows to return."),
        offset: z
          .number()
          .int()
          .min(0)
          .default(0)
          .describe("How many rows to skip. To get the next page, pass the nextOffset of the previous result."),
      })
      .strict(),
  );
  const aggregateInput = toolSchema(generateAggregateInputSchema(entity));
  const idInput = toolSchema(z.object({ id }).strict());
  const createInput = toolSchema(generateCreateSchema(entity).strict());
  const updateInput = toolSchema(
    z
      .object({ id, changes: generateUpdateSchema(entity, { strict: true }).describe("Only the fields to change.") })
      .strict(),
  );

  return [
    (server) =>
      server.registerTool(
        `${tableName}_list`,
        {
          title: `List ${pluralName}`,
          description: `List ${pluralName}${about}. Narrow the rows with where, by exact values or operators such as gte, in and contains${searchable ? ", and with search" : ""}. Order them with sort; without it they're ordered by primary key. Returns { rows, hasMore }, plus nextOffset when more rows match.`,
          inputSchema: listInput,
          annotations: READ_ONLY,
        },
        async ({ where, search, sort, limit, offset }) =>
          // Ask for one extra row to learn whether another page exists. The schema has `search` only for entities
          // with text columns, which is why its type is unknown here; it's a string when present.
          respond(
            await crudService.findAll(entity, {
              filters: where,
              search: search as string | undefined,
              sort,
              limit: limit + 1,
              offset,
            }),
            (rows: Row[]) => {
              const hasMore = rows.length > limit;
              return { rows: rows.slice(0, limit), hasMore, ...(hasMore && { nextOffset: offset + limit }) };
            },
          ),
      ),

    (server) =>
      server.registerTool(
        `${tableName}_aggregate`,
        {
          title: `Aggregate ${pluralName}`,
          description: `Count ${pluralName}${about}, and sum, average or find the lowest and highest values of their columns, grouped by up to ${MAX_GROUP_KEYS} columns or by date period. Takes the same where${searchable ? " and search" : ""} as ${tableName}_list. Returns { groups: [{ group, count, sum, avg, min, max }], hasMore }. Use it to answer how many, how much, or how something changed over time, instead of listing rows.`,
          inputSchema: aggregateInput,
          annotations: READ_ONLY,
        },
        // The schema has search and the functions only when the entity has columns they take, which is why their
        // types are unknown here.
        async ({ where, search, groupBy, sum, avg, min, max, sort, limit }) =>
          respond(
            await crudService.aggregate(entity, {
              filters: where as Row | undefined,
              search: search as string | undefined,
              groupBy: groupBy as GroupKey[] | undefined,
              sum: sum as string[] | undefined,
              avg: avg as string[] | undefined,
              min: min as string[] | undefined,
              max: max as string[] | undefined,
              sort: sort as AggregateQuery["sort"],
              limit: limit as number,
            }),
            (result: Row) => result,
          ),
      ),

    (server) =>
      server.registerTool(
        `${tableName}_get`,
        {
          title: `Get ${singularName}`,
          description: `Get ${withArticle(singularName)} by id.`,
          inputSchema: idInput,
          annotations: READ_ONLY,
        },
        async ({ id }) => respond(await crudService.findById(entity, id), (row: Row) => row),
      ),

    (server) =>
      server.registerTool(
        `${tableName}_create`,
        {
          title: `Create ${singularName}`,
          description: `Create ${withArticle(singularName)}${about}. Returns the stored record, including values Postgres generates such as the id.`,
          inputSchema: createInput,
          annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        },
        async (data) => respond(await crudService.create(entity, data), (row: Row) => row),
      ),

    (server) =>
      server.registerTool(
        `${tableName}_update`,
        {
          title: `Update ${singularName}`,
          description: `Change ${withArticle(singularName)}: give its id, and only the fields to change in "changes". Returns the updated record.`,
          inputSchema: updateInput,
          annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
        },
        async ({ id, changes }) => respond(await crudService.update(entity, id, changes), (row: Row) => row),
      ),

    (server) =>
      server.registerTool(
        `${tableName}_delete`,
        {
          title: `Delete ${singularName}`,
          description: `Delete ${withArticle(singularName)} by id. This can't be undone.`,
          inputSchema: idInput,
          annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
        },
        async ({ id }) => respond(await crudService.delete(entity, id), () => ({ id, deleted: true })),
      ),
  ];
};

/**
 * Returns a factory for the MCP server that exposes these entities. Tool schemas are built once, here;
 * the factory makes a fresh McpServer for each request, as the stateless HTTP handler expects.
 *
 * Pass `openapi` to serve the REST API's OpenAPI document as a resource.
 */
export const createMcpServerFactory = (
  entities: IEntity[],
  crudService: CrudService,
  { apiPath = "/api", openapi }: { apiPath?: string; openapi?: OpenApiDocument } = {},
) => {
  const registrations = [
    describeEntitiesTool(entities, apiPath),
    ...entities.flatMap((entity) => entityTools(entity, crudService)),
    entityResources(entities),
    ...(openapi ? [openApiResource(openapi)] : []),
  ];
  const text = instructions({ openapi: openapi !== undefined });
  return (request: McpRequest = { mountPath: "" }) => {
    const server = new McpServer(
      {
        name: "adminx",
        title: "AdminX",
        version: VERSION,
        websiteUrl: "https://github.com/Dilli-Raj-Timalsina/AdminX",
      },
      { instructions: text },
    );
    for (const register of registrations) register(server, request);
    return server;
  };
};
