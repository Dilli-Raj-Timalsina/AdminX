import { CrudRegistry, generateCrudPaths } from "@/api/crud/helpers/generate-crud-paths";
import { healthCheckRegistry } from "@/api/health-check/health-check-router";
import { entityList } from "@/common/constants/entity-list";
import { OpenAPIRegistry, OpenApiGeneratorV3 } from "@asteasolutions/zod-to-openapi";

export function generateOpenAPIDocument() {
  entityList.forEach((entity) => {
    generateCrudPaths(entity);
  });

  const registry = new OpenAPIRegistry([healthCheckRegistry, CrudRegistry]);
  const generator = new OpenApiGeneratorV3(registry.definitions);

  return generator.generateDocument({
    openapi: "3.0.0",
    info: {
      version: "1.0.0",
      title: "AdminX API",
      description: "CRUD endpoints generated from entity definitions.",
    },
    externalDocs: {
      description: "View the raw OpenAPI Specification in JSON format",
      url: "/api-docs/swagger.json",
    },
  });
}
