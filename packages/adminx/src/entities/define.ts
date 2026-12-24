import { type CheckOptions, EntityDefinitionError, findEntityProblems } from "./check";
import { resolveEntity } from "./resolve";
import type { EntityDefinition, IEntity } from "./types";

/**
 * Check definitions, and fill in their defaults. Throws an `EntityDefinitionError` that lists every problem in them.
 * `names` says what to call them there (see `findEntityProblems`).
 */
export const resolveEntities = (
  definitions: readonly unknown[],
  names?: ReadonlyArray<string | undefined>,
  options?: CheckOptions,
): IEntity[] => {
  const problems = findEntityProblems(definitions, names, options);
  if (problems.length) throw new EntityDefinitionError(problems);
  return (definitions as EntityDefinition[]).map(resolveEntity);
};

/**
 * Define an entity: a Postgres table, with REST endpoints, API docs, MCP tools and admin pages for it. Returns the
 * complete entity, with the defaults filled in, and throws an `EntityDefinitionError` if the definition has mistakes.
 * Whether the entities it `references` exist is checked once AdminX has all of them.
 *
 * @example
 * export const products = defineEntity({
 *   key: "products",
 *   dbConfig: { timestamps: true },
 *   fields: [
 *     { key: "name", dbConfig: { type: "varchar", unique: true }, inputOptions: { required: true } },
 *     { key: "price", dbConfig: { type: "float" }, saveOptions: { min: 0 } },
 *     { key: "supplierId", dbConfig: { type: "uuid", references: "suppliers" } },
 *   ],
 * });
 */
export const defineEntity = (definition: EntityDefinition): IEntity =>
  resolveEntities([definition], undefined, { partial: true })[0];
