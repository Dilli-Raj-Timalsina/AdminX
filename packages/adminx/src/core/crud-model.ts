import type { IEntity } from "@/entities";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

import { getPrimaryKeyField } from "@/entities/utils";
import { generateAggregateQueryDocsSchema, generateAggregateQuerySchema } from "./aggregate-schema";
import {
  generateCreateSchema,
  generateEntitySchema,
  generateListQueryDocsSchema,
  generateListQuerySchema,
  generateUpdateSchema,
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
      return z.string().min(1);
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

export const generateCrudModels = (entity: IEntity) => {
  const EntitySchema = generateEntitySchema(entity);
  return {
    // GET /{entity}/{id} and write responses
    EntitySchema,
    // GET /{entity} response
    EntityPageSchema: pageSchema(EntitySchema),
    // POST /{entity}
    CreateEntitySchema: generateCreateSchema(entity),
    // PATCH /{entity}/{id}
    UpdateEntitySchema: generateUpdateSchema(entity),
    // GET /{entity}?column=value&column[gte]=value&page=1&pageSize=25&sort=-column&search=text
    ListQuerySchema: generateListQuerySchema(entity),
    // The same query string in the API docs, with a parameter for each column and operator, such as column[gte]
    ListQueryDocsSchema: generateListQueryDocsSchema(entity),
    // GET /{entity}/aggregate?groupBy=column&sum=column&column[gte]=value
    AggregateQuerySchema: generateAggregateQuerySchema(entity),
    // The same query string in the API docs
    AggregateQueryDocsSchema: generateAggregateQueryDocsSchema(entity),
    // GET, PATCH, DELETE /{entity}/{id}
    IdParamsSchema: z.object({ id: idParamSchema(entity) }),
  };
};

export type EntitySchemaType<T extends z.ZodType> = z.infer<T>;
