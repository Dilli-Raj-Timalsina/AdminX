import { syncEntityTables } from "@/api/crud/helpers/sync-entity-tables";
import { entityList } from "@/common/constants/entity-list";
import { pool } from "@/common/utils/db";
import { env } from "@/common/utils/envConfig";
import { logger } from "@/common/utils/logger";
import { app } from "@/server";

const start = async () => {
  try {
    await syncEntityTables(entityList);
  } catch (error) {
    logger.fatal(
      { err: error },
      `Could not prepare database tables on ${env.DB_HOST}:${env.DB_PORT}/${env.DB_NAME}. Is Postgres running? (pnpm db:up)`,
    );
    process.exit(1);
  }

  const server = app.listen(env.PORT, () => {
    const { NODE_ENV, HOST, PORT } = env;
    logger.info(`Server (${NODE_ENV}) running on port http://${HOST}:${PORT}`);
    logger.info(`API docs at http://${HOST}:${PORT}/api-docs`);
  });

  const onCloseSignal = () => {
    logger.info("sigint received, shutting down");
    server.close(() => {
      pool.end().finally(() => {
        logger.info("server closed");
        process.exit();
      });
    });
    setTimeout(() => process.exit(1), 10000).unref(); // Force shutdown after 10s
  };

  process.on("SIGINT", onCloseSignal);
  process.on("SIGTERM", onCloseSignal);
};

start();
