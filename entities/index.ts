import { InsightEntity } from "./insight-entity";
import { PostEntity } from "./post-entity";
import type { IEntity } from "./types";
import { UserEntity } from "./user-entity";

export type { IDbColumnType, IEntity, IEntityField, IEntityRelation, IEntityRelationType } from "./types";

/**
 * The entities AdminX serves. For each one, the API creates a table and serves REST routes, API docs
 * and MCP tools, and the admin panel adds pages to its sidebar. Register new entities here.
 */
export const entityList: IEntity[] = [UserEntity, PostEntity, InsightEntity];
