import type { IEntity } from "@/entities";
import { Router } from "express";

import { generateCrudModels } from "@/core/crud-model";
import type { CrudService } from "@/core/crud-service";
import { importFailure, readRecords } from "@/core/import-csv";
import { readCsvBody, sendCsv } from "@/http/csv";
import { asyncHandler, handleServiceResponse, validateRequest } from "@/http/http-handler";

export type CrudRouterOptions = {
  /** The largest file that can be imported, in bytes. */
  importLimit: number;
};

/** Build the CRUD router for one of these entities; it is mounted at <api path>/<tableName>. */
export const createCrudRouter = (
  entity: IEntity,
  entities: readonly IEntity[],
  crudService: CrudService,
  { importLimit }: CrudRouterOptions,
): Router => {
  const router = Router();
  const {
    CreateEntitySchema,
    UpdateEntitySchema,
    ListQuerySchema,
    AggregateQuerySchema,
    ExportQuerySchema,
    ImportQuerySchema,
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

  // This and the export come before /:id, which would otherwise take "aggregate" and "export" for ids.
  router.get(
    "/aggregate",
    validateRequest({ query: AggregateQuerySchema }),
    asyncHandler(async (_req, res) => {
      const { groupBy, sum, avg, min, max, sort, limit, timeZone, search, include, ...filters } =
        res.locals.validated.query;
      const query = { filters, search, include, groupBy, sum, avg, min, max, sort, limit, timeZone };
      handleServiceResponse(await crudService.aggregate(entity, query), res);
    }),
  );

  router.get(
    "/export",
    validateRequest({ query: ExportQuerySchema }),
    asyncHandler(async (_req, res) => {
      const { sort, search, ...filters } = res.locals.validated.query;
      const response = await crudService.exportRows(entity, { filters, search, sort });
      const rows = response.responseObject;
      if (!rows || "errors" in rows) return handleServiceResponse(response, res);
      await sendCsv(entity, rows, res);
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

  router.post(
    "/import",
    validateRequest({ query: ImportQuerySchema }),
    readCsvBody(importLimit),
    asyncHandler(async (_req, res) => {
      const { query, body } = res.locals.validated;
      const update = query.existing === "update";
      const file = await readRecords(entity, CreateEntitySchema, body, { update });
      const response =
        "problems" in file
          ? importFailure(file.problems)
          : await crudService.importRows(entity, file.records, { update });
      handleServiceResponse(response, res);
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
