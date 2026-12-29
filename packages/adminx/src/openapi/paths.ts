import type { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { StatusCodes, getReasonPhrase } from "http-status-codes";
import { z } from "zod";

import { MAX_GROUP_KEYS, aggregateResultSchema } from "@/core/aggregate-schema";
import { generateCrudModels } from "@/core/crud-model";
import { FieldErrorsSchema } from "@/core/service-response";
import { type IEntity, describeDeletion } from "@/entities";
import { canRefuseDeletion } from "@/entities/references";
import { withArticle } from "@/entities/utils";
import { createApiResponse } from "@/openapi/responses";

// 400 and 409 responses can name the inputs at fault in responseObject.errors.
const ERRORS_BY_FIELD = new Set<StatusCodes>([StatusCodes.BAD_REQUEST, StatusCodes.CONFLICT]);

const errorResponses = (...statusCodes: StatusCodes[]) =>
  Object.assign(
    {},
    ...statusCodes.map((code) =>
      createApiResponse(
        ERRORS_BY_FIELD.has(code) ? FieldErrorsSchema.nullable() : z.null(),
        getReasonPhrase(code),
        code,
      ),
    ),
  );

const jsonBody = (schema: z.ZodType) => ({
  content: { "application/json": { schema } },
  required: true,
});

/**
 * Document the endpoints of one of these entities (list, aggregate, export, get, create, import, update and delete),
 * served under `apiPath`, in the registry.
 */
export const registerCrudPaths = (
  registry: OpenAPIRegistry,
  entity: IEntity,
  entities: readonly IEntity[],
  apiPath: string,
) => {
  const { dbConfig, display } = entity;
  const path = `${apiPath}/${dbConfig.tableName}`;
  const tags = [display.pluralName];
  // The same names as the MCP tools, such as users_list, so a client generated from this document and an agent's
  // tool calls name each operation alike. Export and import have no tool.
  const operationId = (action: string) => `${dbConfig.tableName}_${action}`;
  const {
    EntitySchema,
    ReadEntitySchema,
    EntityPageSchema,
    CreateEntitySchema,
    UpdateEntitySchema,
    ListQueryDocsSchema,
    AggregateQueryDocsSchema,
    ExportQueryDocsSchema,
    ImportQuerySchema,
    GetQuerySchema,
    IdParamsSchema,
  } = generateCrudModels(entity, entities);
  const onDelete = describeDeletion(entity, entities);

  registry.registerPath({
    method: "get",
    path,
    tags,
    operationId: operationId("list"),
    summary: `List ${display.pluralName}`,
    description:
      "One page of the rows that match every column filter and the search, in sort order and then by primary key. `total` counts the matching rows on all pages. A column's parameter matches its value exactly, and `column[operator]` parameters compare in other ways, such as `price[gte]=10` or `role[in]=admin,user`.",
    request: { query: ListQueryDocsSchema },
    responses: {
      ...createApiResponse(EntityPageSchema, `A page of ${display.pluralName}`),
      ...errorResponses(StatusCodes.BAD_REQUEST),
    },
  });

  registry.registerPath({
    method: "get",
    path: `${path}/aggregate`,
    tags,
    operationId: operationId("aggregate"),
    summary: `Aggregate ${display.pluralName}`,
    description: `Counts the ${display.pluralName.toLowerCase()} that match the filters and search, as the list does, and sums, averages or finds the lowest and highest values of their columns, grouped by up to ${MAX_GROUP_KEYS} columns. A date column can be grouped by year, quarter, month, week or day, as in \`groupBy=created_at:month\`. Without \`groupBy\`, one group covers every matching row.`,
    request: { query: AggregateQueryDocsSchema },
    responses: {
      ...createApiResponse(aggregateResultSchema, `Groups of ${display.pluralName}`),
      ...errorResponses(StatusCodes.BAD_REQUEST),
    },
  });

  registry.registerPath({
    method: "get",
    path: `${path}/export`,
    tags,
    operationId: operationId("export"),
    summary: `Export ${display.pluralName} as CSV`,
    description:
      'Every row that matches the filters and search, on all pages of the list, as a CSV file to download. The first line names the columns. Empty (NULL) values are empty cells, empty text is `""`, and JSON columns hold JSON. Text that a spreadsheet would run as a formula starts with an apostrophe, which the import takes away again.',
    request: { query: ExportQueryDocsSchema },
    responses: {
      [StatusCodes.OK]: {
        description: `${display.pluralName} as CSV`,
        content: { "text/csv": { schema: z.string() } },
      },
      ...errorResponses(StatusCodes.BAD_REQUEST),
    },
  });

  registry.registerPath({
    method: "get",
    path: `${path}/{id}`,
    tags,
    operationId: operationId("get"),
    summary: `Get ${withArticle(display.singularName)}`,
    request: { params: IdParamsSchema, query: GetQuerySchema },
    responses: {
      ...createApiResponse(ReadEntitySchema, display.singularName),
      ...errorResponses(StatusCodes.BAD_REQUEST, StatusCodes.NOT_FOUND),
    },
  });

  registry.registerPath({
    method: "post",
    path,
    tags,
    operationId: operationId("create"),
    summary: `Create ${withArticle(display.singularName)}`,
    request: { body: jsonBody(CreateEntitySchema) },
    responses: {
      ...createApiResponse(EntitySchema, `Created ${display.singularName}`, StatusCodes.CREATED),
      ...errorResponses(StatusCodes.BAD_REQUEST, StatusCodes.CONFLICT),
    },
  });

  registry.registerPath({
    method: "post",
    path: `${path}/import`,
    tags,
    operationId: operationId("import"),
    summary: `Import ${display.pluralName} from CSV`,
    description:
      "Creates a record for each row of a CSV file, with the same rules as a single create: all of them, or none when anything in the file is wrong. The first row names the columns. Each error's `path` is the row's number, counting that first row as 1, and the column. Cells may be separated by commas, semicolons or tabs. Columns that the database sets, such as created_at, are skipped, so an exported file can be imported again.",
    request: {
      query: ImportQuerySchema,
      body: {
        content: { "text/csv": { schema: z.string().describe("The CSV file, in UTF-8.") } },
        required: true,
      },
    },
    responses: {
      ...createApiResponse(
        z.object({
          created: z.number().int().describe("How many records are new."),
          updated: z.number().int().describe("How many were there already, and are changed."),
        }),
        `Imported ${display.pluralName}`,
      ),
      ...errorResponses(
        StatusCodes.BAD_REQUEST,
        StatusCodes.CONFLICT,
        StatusCodes.REQUEST_TOO_LONG,
        StatusCodes.UNSUPPORTED_MEDIA_TYPE,
      ),
    },
  });

  registry.registerPath({
    method: "patch",
    path: `${path}/{id}`,
    tags,
    operationId: operationId("update"),
    summary: `Update ${withArticle(display.singularName)}`,
    request: { params: IdParamsSchema, body: jsonBody(UpdateEntitySchema) },
    responses: {
      ...createApiResponse(EntitySchema, `Updated ${display.singularName}`),
      ...errorResponses(StatusCodes.BAD_REQUEST, StatusCodes.NOT_FOUND, StatusCodes.CONFLICT),
    },
  });

  registry.registerPath({
    method: "delete",
    path: `${path}/{id}`,
    tags,
    operationId: operationId("delete"),
    summary: `Delete ${withArticle(display.singularName)}`,
    ...(onDelete.length > 0 && { description: onDelete.join(" ") }),
    request: { params: IdParamsSchema },
    responses: {
      ...createApiResponse(z.null(), `Deleted ${display.singularName}`),
      ...errorResponses(
        StatusCodes.BAD_REQUEST,
        StatusCodes.NOT_FOUND,
        ...(canRefuseDeletion(entity, entities) ? [StatusCodes.CONFLICT] : []),
      ),
    },
  });
};
