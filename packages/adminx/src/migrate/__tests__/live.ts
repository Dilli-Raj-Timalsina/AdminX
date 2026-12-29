import { columnSpecs, constraintName, indexSpecs } from "@/core/table-definition";
import type { IDbColumnType, IEntity } from "@/entities";
import type { LiveIndex, LiveTable } from "../live-tables";

/** What Postgres calls each column type. */
export const REPORTED: Record<IDbColumnType, string> = {
  boolean: "boolean",
  char: "character(1)",
  varchar: "character varying(255)",
  text: "text",
  smallint: "smallint",
  integer: "integer",
  float: "double precision",
  date: "date",
  timestamp: "timestamp without time zone",
  timestamptz: "timestamp with time zone",
  jsonb: "jsonb",
  uuid: "uuid",
};

/**
 * An entity's table as Postgres reports it when AdminX has just created it. The integration tests check that it does.
 * `entities` are the ones it can refer to.
 */
export const liveTable = (entity: IEntity, entities: readonly IEntity[] = [entity]): LiveTable => {
  const { tableName } = entity.dbConfig;
  const specs = columnSpecs(entity, entities);
  const index = (name: string, columns: string[], unique: boolean): LiveIndex => ({
    name,
    columns,
    unique,
    primary: false,
    constraint: false,
    plain: true,
  });
  const names = new Set<string>();
  return {
    name: tableName,
    kind: "r",
    columns: specs.map(({ name, field, required, filledBy, default: value }) => ({
      name,
      type: REPORTED[field.dbConfig.type],
      required,
      filled: filledBy !== undefined || value !== undefined,
      stamped: filledBy === "DEFAULT now()",
      default: filledBy?.startsWith("DEFAULT ") ? filledBy.slice("DEFAULT ".length) : (value ?? null),
    })),
    indexes: [
      ...indexSpecs(entity)
        .filter(({ name }) => !names.has(name) && names.add(name))
        .map(({ name, columns, unique }) => index(name, columns, unique)),
      ...specs
        .filter(({ unique }) => unique)
        .map(({ name }) => ({ ...index(constraintName(tableName, name, "key"), [name], true), constraint: true })),
      ...specs
        .filter(({ primaryKey }) => primaryKey)
        .map(({ name }) => ({
          ...index(`${tableName.slice(0, 58)}_pkey`, [name], true),
          constraint: true,
          primary: true,
        })),
    ].sort((a, b) => (a.name < b.name ? -1 : 1)),
    foreignKeys: specs
      .flatMap(({ name, target }) => {
        if (!target) return [];
        const { table, column, onDelete } = target;
        return {
          name: constraintName(tableName, name, "fkey"),
          columns: [name],
          table,
          targets: [column],
          onDelete: { restrict: "a", cascade: "c", "set-null": "n" }[onDelete],
        };
      })
      .sort((a, b) => (a.name < b.name ? -1 : 1)),
  };
};
