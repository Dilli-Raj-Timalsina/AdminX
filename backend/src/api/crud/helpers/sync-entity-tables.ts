import type { IEntity } from "@adminx/entities";

import { pool } from "@/common/utils/db";
import { logger } from "@/common/utils/logger";
import { generateTableDefinition } from "./generate-table-defination";

/**
 * Create any missing tables and indexes at startup. Existing tables are never altered: when a
 * definition has gained columns since its table was created, log which ones are missing so the
 * mismatch shows up at boot instead of as failed requests.
 */
export const syncEntityTables = async (entities: IEntity[]): Promise<void> => {
  for (const entity of entities) {
    const { tableName } = entity.dbConfig;
    await pool.query(generateTableDefinition(entity));

    const { rows } = await pool.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1",
      [tableName],
    );
    const existing = new Set(rows.map((row) => row.column_name));
    const missing = entity.fields.map((field) => field.dbConfig.columnName).filter((column) => !existing.has(column));
    if (missing.length > 0) {
      logger.warn(
        `Table "${tableName}" already exists without column(s): ${missing.join(", ")}. Existing tables are not migrated yet: add the columns by hand or drop the table so it is recreated.`,
      );
    }
  }
  logger.info(`Database tables ready: ${entities.map((entity) => entity.dbConfig.tableName).join(", ")}`);
};
