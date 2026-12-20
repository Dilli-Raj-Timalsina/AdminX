import type { IEntity } from "@adminx/entities";
import { Router } from "express";

import { asyncHandler, handleServiceResponse, validateRequest } from "@/common/utils/http-handler";
import { generateCrudModels } from "../crud-model";
import { crudService } from "../crud-service";

/** Build the CRUD router for one entity; it is mounted at /api/<tableName>. */
const generateCrudRoutes = (entity: IEntity): Router => {
  const router = Router();
  const { CreateEntitySchema, UpdateEntitySchema, ListQuerySchema, IdParamsSchema } = generateCrudModels(entity);

  router.get(
    "/",
    validateRequest({ query: ListQuerySchema }),
    asyncHandler(async (_req, res) => {
      const { page, pageSize, sort, search, ...filters } = res.locals.validated.query;
      handleServiceResponse(await crudService.findPage(entity, { filters, search, sort, page, pageSize }), res);
    }),
  );

  router.get(
    "/:id",
    validateRequest({ params: IdParamsSchema }),
    asyncHandler(async (_req, res) => {
      const { params } = res.locals.validated;
      handleServiceResponse(await crudService.findById(entity, params.id), res);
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

export default generateCrudRoutes;
