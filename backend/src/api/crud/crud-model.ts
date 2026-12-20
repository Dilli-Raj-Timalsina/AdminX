import type { IEntity } from "@adminx/entities";
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

import { getPrimaryKeyField } from "./helpers/entity-utils";
import {
  generateCreateSchema,
  generateEntitySchema,
  generateFilterSchema,
  generateUpdateSchema,
} from "./helpers/generate-crud-schema";

extendZodWithOpenApi(z);

/** The `:id` route param, validated against the primary key's column type. */
const idParamSchema = (entity: IEntity): z.ZodTypeAny => {
  switch (getPrimaryKeyField(entity).dbConfig.type) {
    case "uuid":
      return z.string().uuid();
    case "integer":
    case "smallint":
      return z.string().regex(/^\d+$/, "Expected an integer id").transform(Number);
    default:
      return z.string().min(1);
  }
};

export const generateCrudModels = (entity: IEntity) => ({
  // GET responses
  EntitySchema: generateEntitySchema(entity),
  // POST /{entity}
  CreateEntitySchema: generateCreateSchema(entity),
  // PATCH /{entity}/{id}
  UpdateEntitySchema: generateUpdateSchema(entity),
  // GET /{entity}?column=value
  FilterEntitySchema: generateFilterSchema(entity),
  // GET, PATCH, DELETE /{entity}/{id}
  IdParamsSchema: z.object({ id: idParamSchema(entity) }),
});

export type EntitySchemaType<T extends z.ZodType> = z.infer<T>;
