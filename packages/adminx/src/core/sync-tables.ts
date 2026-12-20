import type { IEntity } from "@/entities";

import type { Logger } from "@/logger";
import type { Database } from "./database";
import { generateTableDefinition } from "./table-definition";

/**
 * Create any missing tables and indexes at startup. Existing tables are never altered: when a
 * definition has gained columns since its table was created, log which ones are missing so the
 * mismatch shows up at boot instead of as failed requests.
 */
export const syncEntityTables = async (
  db: Pick<Database, "query">,
  entities: IEntity[],
  logger: Logger,
): Promise<void> => {
  for (const entity of entities) {
    const { tableName } = entity.dbConfig;
    await db.query(generateTableDefinition(entity));

    const { rows } = await db.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1",
      [tableName],
    );
    const existing = new Set(rows.map((row) => row.column_name));
    const missing = entity.fields.map((field) => field.dbConfig.columnName).filter((column) => !existing.has(column));
    if (missing.length > 0) {
      logger.warn(
        `Table "${tableName}" already exists without column(s): ${missing.join(", ")}. AdminX doesn't migrate existing tables yet: add the columns by hand, or drop the table so it's created again.`,
      );
    }
  }
  logger.info(`Database tables ready: ${entities.map((entity) => entity.dbConfig.tableName).join(", ")}`);
};
