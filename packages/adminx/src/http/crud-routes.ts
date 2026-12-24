import type { IEntity } from "@/entities";
import { Router } from "express";

import { generateCrudModels } from "@/core/crud-model";
import type { CrudService } from "@/core/crud-service";
import { asyncHandler, handleServiceResponse, validateRequest } from "@/http/http-handler";

/** Build the CRUD router for one of these entities; it is mounted at <api path>/<tableName>. */
export const createCrudRouter = (entity: IEntity, entities: readonly IEntity[], crudService: CrudService): Router => {
  const router = Router();
  const {
    CreateEntitySchema,
    UpdateEntitySchema,
    ListQuerySchema,
    AggregateQuerySchema,
    GetQuerySchema,
    IdParamsSchema,
  } = generateCrudModels(entity, entities);

  router.get(
    "/",
    validateRequest({ query: ListQuerySchema }),
    asyncHandler(async (_req, res) => {
      const { page, pageSize, sort, search, include, ...filters } = res.locals.validated.query;
      const query = { filters, search, sort, include, page, pageSize };
      handleServiceResponse(await crudService.findPage(entity, query), res);
    }),
  );

  // Before /:id, which would otherwise take "aggregate" for an id.
  router.get(
    "/aggregate",
    validateRequest({ query: AggregateQuerySchema }),
    asyncHandler(async (_req, res) => {
      const { groupBy, sum, avg, min, max, sort, limit, search, include, ...filters } = res.locals.validated.query;
      const query = { filters, search, include, groupBy, sum, avg, min, max, sort, limit };
      handleServiceResponse(await crudService.aggregate(entity, query), res);
    }),
  );

  router.get(
    "/:id",
    validateRequest({ params: IdParamsSchema, query: GetQuerySchema }),
    asyncHandler(async (_req, res) => {
      const { params, query } = res.locals.validated;
      handleServiceResponse(await crudService.findById(entity, params.id, query), res);
    }),
  );

  router.post(
    "/",
    validateRequest({ body: CreateEntitySchema }),
    asyncHandler(async (_req, res) => {
      const { body } = res.locals.validated;
      handleServiceResponse(await crudService.create(entity, body), res);
    }),
  );

  router.patch(
    "/:id",
    validateRequest({ params: IdParamsSchema, body: UpdateEntitySchema }),
    asyncHandler(async (_req, res) => {
      const { params, body } = res.locals.validated;
      handleServiceResponse(await crudService.update(entity, params.id, body), res);
    }),
  );

  router.delete(
    "/:id",
    validateRequest({ params: IdParamsSchema }),
    asyncHandler(async (_req, res) => {
      const { params } = res.locals.validated;
      handleServiceResponse(await crudService.delete(entity, params.id), res);
    }),
  );

  return router;
};
