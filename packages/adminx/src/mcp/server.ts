import {
  type IEntity,
  describeDeletion,
  fieldRules,
  filterOperators,
  referencesOf,
  referrersOf,
  searchesOf,
} from "@/entities";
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
  generateIncludeSchema,
  generateUpdateSchema,
  generateWhereSchema,
  includeNames,
  searchShape,
} from "@/core/crud-schema";
import type { AggregateQuery, CrudService, GroupKey } from "@/core/crud-service";
import type { ServiceResponse } from "@/core/service-response";
import {
  getPrimaryKeyField,
  hasGeneratedPrimaryKey,
  isAutoTimestamp,
  isMultiSelect,
  isRequiredOnCreate,
  sortNames,
  withArticle,
} from "@/entities/utils";
import { perMountPath } from "@/http/per-mount";
import { type OpenApiDocument, documentAt } from "@/openapi/document";
import { VERSION } from "@/version";
import { failure, success } from "./tool-result";
import { toolSchema } from "./tool-schema";

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

/** What each entity's tools do: they're named <table>_<action>. */
export const ENTITY_ACTIONS = ["list", "aggregate", "get", "create", "update", "delete"] as const;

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
- A column that refers to another entity's record holds its id: describe_entities says whose. Look the id up with that entity's list tool and its search. To read the records themselves, pass their names in include, such as {"include": ["author"]}, rather than getting them one by one.
- A failed call says which field is wrong and why. Correct the input and call the tool again.
- Resources: ${ENTITY_URI_TEMPLATE} is an entity's whole definition, with the defaults filled in${openapi ? `, and ${OPENAPI_URI} is the REST API's OpenAPI document, for writing code that calls the API` : ""}.`;

const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

/** What differs between requests: where AdminX is mounted, such as "" or "/backoffice". */
export type McpRequest = { mountPath: string };
type Registration = (server: McpServer, request: McpRequest) => void;
type Row = Record<string, unknown>;

const respond = (response: ServiceResponse<any>, toResult: (data: any) => Row): CallToolResult =>
  response.success ? success(toResult(response.responseObject)) : failure(response.message);

/** What describe_entities reports about one of these entities: enough to plan calls without reading the source. */
export const describeEntity = (
  entity: IEntity,
  { apiPath = "/api", entities = [entity] }: { apiPath?: string; entities?: readonly IEntity[] } = {},
) => {
  const primaryKey = getPrimaryKeyField(entity);
  const { tableName } = entity.dbConfig;
  const { singularName, pluralName, description } = entity.display;
  const references = referencesOf(entity, entities);
  const referrers = referrersOf(entity, entities).map(({ entity: other, field: { dbConfig } }) => ({
    table: other.dbConfig.tableName,
    column: dbConfig.columnName,
    onDelete: dbConfig.onDelete ?? "restrict",
  }));
  return {
    name: singularName,
    pluralName,
    ...(description && { description }),
    table: tableName,
    restPath: `${apiPath}/${tableName}`,
    tools: ENTITY_ACTIONS.map((action) => `${tableName}_${action}`),
    fields: entity.fields.map((field) => {
      const { columnName, type, nullable = false, unique = false, default: value } = field.dbConfig;
      const { label, helpText, selectOptions } = field.inputOptions;
      const isPrimaryKey = field === primaryKey;
      const operators = filterOperators(field);
      const rules = fieldRules(field);
      const reference = references.find((candidate) => candidate.field === field);
      // Postgres fills in generated primary keys and auto timestamps; clients can't set the timestamps at all.
      const generated = isPrimaryKey ? hasGeneratedPrimaryKey(field) : isAutoTimestamp(field);
      return {
        column: columnName,
        label,
        type,
        requiredOnCreate: isRequiredOnCreate(entity, field),
        // What a new record has when a create leaves the field out.
        ...(value !== undefined && { default: value }),
        nullable,
        unique: unique || isPrimaryKey,
        ...(isPrimaryKey && { primaryKey: true }),
        ...((isPrimaryKey || generated) && { generated }),
        ...((field.inputOptions.type === "select" || isMultiSelect(field)) &&
          selectOptions?.length && { options: selectOptions.map((option) => option.value) }),
        // The value is a JSON array of options rather than one of them.
        ...(isMultiSelect(field) && { multiple: true }),
        // Whose id it holds, what happens to this record when that one is deleted, and the name that include takes.
        ...(reference && {
          references: {
            table: reference.target.dbConfig.tableName,
            onDelete: field.dbConfig.onDelete ?? "restrict",
            include: reference.name,
          },
        }),
        // What a value must be to be saved, such as { min: 0 } or { format: "email" }.
        ...(rules && { rules }),
        // What <table>_list's where takes for this field, such as ["eq", "ne", "gt", ...].
        ...(operators.length > 0 && { operators }),
        ...(helpText && { helpText }),
      };
    }),
    // The columns of other tables that hold this one's ids, such as a user's posts.
    ...(referrers.length > 0 && { referencedBy: referrers }),
  };
};

/** Its REST paths include the path AdminX is mounted at, as those in llms.txt do. */
const describeEntitiesTool = (entities: IEntity[], apiPath: string): Registration => {
  const forMount = perMountPath((mountPath) => ({
    entities: entities.map((entity) => describeEntity(entity, { apiPath: `${mountPath}${apiPath}`, entities })),
  }));
  return (server, { mountPath }) =>
    server.registerTool(
      "describe_entities",
      {
        title: "Describe entities",
        description:
          "List every entity (table) AdminX serves: its fields, their types and rules, the entities it refers to, and the tools that manage it. Call this before the other tools.",
        annotations: READ_ONLY,
      },
      async () => success(forMount(mountPath)),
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

/** The tools for one of these entities, named <table>_<action>. Input goes through the REST API's Zod schemas. */
const entityTools = (entity: IEntity, entities: readonly IEntity[], crudService: CrudService): Registration[] => {
  const { tableName } = entity.dbConfig;
  const { singularName, pluralName, description } = entity.display;
  const about = description ? ` (${description})` : "";
  const id = generateIdSchema(entity);
  const sortable = sortNames(entity, entities) as [string, ...string[]];
  const searchable = searchesOf(entity, entities).length > 0;
  const records = includeNames(entity, entities).join(", ");

  const listInput = toolSchema(
    z
      .object({
        where: generateWhereSchema(entity, entities)
          .optional()
          .describe(
            'Keep only rows that match every condition. Give a column a value to match it exactly (null matches empty values), or an object of operators such as {"gte": 10, "lt": 20}.',
          ),
        ...searchShape(entity, entities),
        sort: z
          .array(
            z
              .object({
                column: z
                  .enum(sortable)
                  .describe(`A column to sort by${records && ", or a record, which sorts by its name"}.`),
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
        ...generateIncludeSchema(
          entity,
          entities,
          "Records to put into each row, next to the column that refers to them.",
        ),
      })
      .strict(),
  );
  const aggregateInput = toolSchema(generateAggregateInputSchema(entity, entities));
  const idInput = toolSchema(z.object({ id }).strict());
  const getInput = toolSchema(
    z
      .object({
        id,
        ...generateIncludeSchema(entity, entities, "Records to put into it, next to the column that refers to them."),
      })
      .strict(),
  );
  const createInput = toolSchema(generateCreateSchema(entity, entities).strict());
  const changes = generateUpdateSchema(entity, { strict: true, entities }).describe("Only the fields to change.");
  const updateInput = toolSchema(z.object({ id, changes }).strict());

  return [
    (server) =>
      server.registerTool(
        `${tableName}_list`,
        {
          title: `List ${pluralName}`,
          description: `List ${pluralName}${about}. Narrow the rows with where, by exact values or operators such as gte, in and contains${searchable ? ", and with search" : ""}. Order them with sort; without it they're ordered by primary key.${records && ` Read the records they refer to with include: ${records}.`} Returns { rows, hasMore }, plus nextOffset when more rows match.`,
          inputSchema: listInput,
          annotations: READ_ONLY,
        },
        async ({ where, search, sort, limit, offset, include }) =>
          // Ask for one extra row to learn whether another page exists. The schema has `search` and `include` only for
          // entities with something to search in or to include, which is why their types are unknown here.
          respond(
            await crudService.findAll(entity, {
              filters: where,
              search: search as string | undefined,
              sort,
              limit: limit + 1,
              offset,
              include: include as string[] | undefined,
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
        // The schema has search, include and the functions only when the entity has columns they take, which is why
        // their types are unknown here.
        async ({ where, search, include, groupBy, sum, avg, min, max, sort, limit, timeZone }) =>
          respond(
            await crudService.aggregate(entity, {
              filters: where as Row | undefined,
              search: search as string | undefined,
              include: include as string[] | undefined,
              groupBy: groupBy as GroupKey[] | undefined,
              sum: sum as string[] | undefined,
              avg: avg as string[] | undefined,
              min: min as string[] | undefined,
              max: max as string[] | undefined,
              sort: sort as AggregateQuery["sort"],
              limit: limit as number,
              timeZone: timeZone as string | undefined,
            }),
            (result: Row) => result,
          ),
      ),

    (server) =>
      server.registerTool(
        `${tableName}_get`,
        {
          title: `Get ${singularName}`,
          description: `Get ${withArticle(singularName)} by id.${records && ` Read the records it refers to with include: ${records}.`}`,
          inputSchema: getInput,
          annotations: READ_ONLY,
        },
        async ({ id, include }) =>
          respond(
            await crudService.findById(entity, id, { include: include as string[] | undefined }),
            (row: Row) => row,
          ),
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
          description: [
            `Delete ${withArticle(singularName)} by id. This can't be undone.`,
            ...describeDeletion(entity, entities),
          ].join(" "),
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
    ...entities.flatMap((entity) => entityTools(entity, entities, crudService)),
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
