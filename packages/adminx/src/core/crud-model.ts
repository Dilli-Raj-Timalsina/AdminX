import type { IEntity } from "@/entities";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

import { getPrimaryKeyField } from "@/entities/utils";
import { generateAggregateQueryDocsSchema, generateAggregateQuerySchema } from "./aggregate-schema";
import {
  generateCreateSchema,
  generateEntitySchema,
  generateExportQueryDocsSchema,
  generateExportQuerySchema,
  generateGetQuerySchema,
  generateListQueryDocsSchema,
  generateListQuerySchema,
  generateReadSchema,
  generateUpdateSchema,
  importQuerySchema,
  noNulString,
} from "./crud-schema";

extendZodWithOpenApi(z);

/** The `:id` route param, validated against the primary key's column type. */
const idParamSchema = (entity: IEntity): z.ZodType => {
  switch (getPrimaryKeyField(entity).dbConfig.type) {
    case "uuid":
      return z.guid().openapi({ format: "uuid" });
    case "integer":
    case "smallint":
      return z.string().regex(/^\d+$/, "Expected an integer id").transform(Number);
    default:
      return noNulString().min(1);
  }
};

/** The GET list response: one page of rows and the number of rows on all pages. */
const pageSchema = (rowSchema: z.ZodType) =>
  z.object({
    rows: z.array(rowSchema),
    total: z.number().int().describe("How many rows match the filters and search, on all pages."),
    page: z.number().int().describe("The page returned, counting from 1."),
    pageSize: z.number().int().describe("How many rows a page holds."),
  });

/** The schemas of an entity's requests and responses. `entities` are all of them, for those that refer to each other. */
export const generateCrudModels = (entity: IEntity, entities: readonly IEntity[] = [entity]) => {
  const ReadEntitySchema = generateReadSchema(entity, entities);
  return {
    // POST /{entity} and PATCH /{entity}/{id} responses
    EntitySchema: generateEntitySchema(entity, entities),
    // GET /{entity}/{id} response: with the records that ?include= names
    ReadEntitySchema,
    // GET /{entity} response
    EntityPageSchema: pageSchema(ReadEntitySchema),
    // POST /{entity}
    CreateEntitySchema: generateCreateSchema(entity, entities),
    // PATCH /{entity}/{id}
    UpdateEntitySchema: generateUpdateSchema(entity, { entities }),
    // GET /{entity}?column=value&column[gte]=value&page=1&pageSize=25&sort=-column&search=text&include=record
    ListQuerySchema: generateListQuerySchema(entity, entities),
    // The same query string in the API docs, with a parameter for each column and operator, such as column[gte]
    ListQueryDocsSchema: generateListQueryDocsSchema(entity, entities),
    // GET /{entity}/aggregate?groupBy=column&sum=column&column[gte]=value&include=record
    AggregateQuerySchema: generateAggregateQuerySchema(entity, entities),
    // The same query string in the API docs
    AggregateQueryDocsSchema: generateAggregateQueryDocsSchema(entity, entities),
    // GET /{entity}/export?column[gte]=value&sort=-column&search=text
    ExportQuerySchema: generateExportQuerySchema(entity, entities),
    // The same query string in the API docs
    ExportQueryDocsSchema: generateExportQueryDocsSchema(entity, entities),
    // POST /{entity}/import?existing=update
    ImportQuerySchema: importQuerySchema(),
    // GET /{entity}/{id}?include=record
    GetQuerySchema: generateGetQuerySchema(entity, entities),
    // GET, PATCH, DELETE /{entity}/{id}
    IdParamsSchema: z.object({ id: idParamSchema(entity) }),
  };
};

export type EntitySchemaType<T extends z.ZodType> = z.infer<T>;
