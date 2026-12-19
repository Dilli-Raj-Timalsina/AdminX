import { OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { StatusCodes, getReasonPhrase } from "http-status-codes";
import { z } from "zod";

import { createApiResponse } from "@/api-docs/open-api-response-builders";
import type { IEntity } from "@/types/entity";
import { generateCrudModels } from "../crud-model";

const CrudRegistry = new OpenAPIRegistry();

const errorResponses = (...statusCodes: StatusCodes[]) =>
  Object.assign({}, ...statusCodes.map((code) => createApiResponse(z.null(), getReasonPhrase(code), code)));

const jsonBody = (schema: z.ZodTypeAny) => ({
  content: { "application/json": { schema } },
  required: true,
});

const generateCrudPaths = (entity: IEntity) => {
  const { dbConfig, display } = entity;
  const path = `/api/${dbConfig.tableName}`;
  const tags = [display.pluralName];
  const { EntitySchema, CreateEntitySchema, UpdateEntitySchema, FilterEntitySchema, IdParamsSchema } =
    generateCrudModels(entity);

  CrudRegistry.registerPath({
    method: "get",
    path,
    tags,
    summary: `List ${display.pluralName}`,
    request: { query: FilterEntitySchema },
    responses: {
      ...createApiResponse(z.array(EntitySchema), `List of ${display.pluralName}`),
      ...errorResponses(StatusCodes.BAD_REQUEST),
    },
  });

  CrudRegistry.registerPath({
    method: "get",
    path: `${path}/{id}`,
    tags,
    summary: `Get a ${display.singularName}`,
    request: { params: IdParamsSchema },
    responses: {
      ...createApiResponse(EntitySchema, display.singularName),
      ...errorResponses(StatusCodes.BAD_REQUEST, StatusCodes.NOT_FOUND),
    },
  });

  CrudRegistry.registerPath({
    method: "post",
    path,
    tags,
    summary: `Create a ${display.singularName}`,
    request: { body: jsonBody(CreateEntitySchema) },
    responses: {
      ...createApiResponse(EntitySchema, `Created ${display.singularName}`, StatusCodes.CREATED),
      ...errorResponses(StatusCodes.BAD_REQUEST, StatusCodes.CONFLICT),
    },
  });

  CrudRegistry.registerPath({
    method: "patch",
    path: `${path}/{id}`,
    tags,
    summary: `Update a ${display.singularName}`,
    request: { params: IdParamsSchema, body: jsonBody(UpdateEntitySchema) },
    responses: {
      ...createApiResponse(EntitySchema, `Updated ${display.singularName}`),
      ...errorResponses(StatusCodes.BAD_REQUEST, StatusCodes.NOT_FOUND, StatusCodes.CONFLICT),
    },
  });

  CrudRegistry.registerPath({
    method: "delete",
    path: `${path}/{id}`,
    tags,
    summary: `Delete a ${display.singularName}`,
    request: { params: IdParamsSchema },
    responses: {
      ...createApiResponse(z.null(), `Deleted ${display.singularName}`),
      ...errorResponses(StatusCodes.BAD_REQUEST, StatusCodes.NOT_FOUND),
    },
  });
};

export { CrudRegistry, generateCrudPaths };
