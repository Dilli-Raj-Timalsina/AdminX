import dotenv from "dotenv";
import { bool, cleanEnv, host, num, port, str } from "envalid";

dotenv.config();

export const env = cleanEnv(process.env, {
  NODE_ENV: str({
    testDefault: "test",
    choices: ["development", "production", "test"],
  }),
  HOST: host({ testDefault: "localhost" }),
  PORT: port({ testDefault: 3000 }),
  CORS_ORIGIN: str({ testDefault: "*" }), // Allow CORS for all origins
  COMMON_RATE_LIMIT_MAX_REQUESTS: num({ testDefault: 1000 }),
  COMMON_RATE_LIMIT_WINDOW_MS: num({ testDefault: 1000 }),

  DB_TYPE: str({ testDefault: "postgres" }),
  DB_HOST: str({ testDefault: "localhost" }),
  DB_PORT: num({ testDefault: 5432 }),
  DB_USERNAME: str({ testDefault: "postgres" }),
  DB_PASSWORD: str({ testDefault: "randompassword" }),
  DB_NAME: str({ testDefault: "crud-test-db" }),

  // MCP endpoint at /mcp, for AI agents
  MCP_ENABLED: bool({ default: true }),
  MCP_ALLOWED_HOSTS: str({ default: "localhost,127.0.0.1,[::1]" }), // Hostnames /mcp answers to
});
