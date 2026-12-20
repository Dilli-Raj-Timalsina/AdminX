import { BookEntity } from "./book-entity";
import { InsightEntity } from "./insight-entity";
import { PostEntity } from "./post-entity";
import { resolveEntity } from "./resolve";
import type { IEntity } from "./types";
import { UserEntity } from "./user-entity";

export {
  FILTER_OPERATORS,
  type FilterOperator,
  bareFilter,
  defaultFilterOperator,
  filterOperators,
  isSearchable,
  isSortable,
} from "./columns";
export { resolveEntity } from "./resolve";
export type { IDbColumnType, IEntity, IEntityField, IEntityRelation, IEntityRelationType } from "./types";

/**
 * The entities AdminX serves. For each one, the API creates a table and serves REST routes, API docs
 * and MCP tools, and the admin panel adds pages to its sidebar. Register new entities here.
 */
export const entityList: IEntity[] = [UserEntity, PostEntity, InsightEntity, BookEntity].map(resolveEntity);
