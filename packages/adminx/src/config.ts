import type { DatabaseOption } from "@/core/database";
import { type ContentSecurityPolicySources, adminSecurityHeaders, docsSecurityHeaders } from "@/http/security-headers";
import { type EntitySource, loadEntities } from "@/load-entities";
import { type Logger, toLogger } from "@/logger";

/** Options for the standalone server that `adminx dev`, `adminx start` and `startServer()` run. */
export interface ServerOptions {
  /** Default: the PORT environment variable, or 8080. */
  port?: number;
  /** The interface to listen on. Default: the HOST environment variable, or "localhost". */
  host?: string;
  /**
   * Origins that browsers may call the API from, such as ["https://app.example.com"], or "*" for any. The admin
   * panel and API docs are on the same origin and don't need it. Default: the CORS_ORIGIN environment variable (a
   * comma-separated list), or none.
   */
  cors?: string | string[];
  /** At most `limit` requests per `windowMs` from one IP address. Default: 1000 a minute. false turns it off. */
  rateLimit?: false | { windowMs?: number; limit?: number };
  /**
   * Which proxies to trust for the client's IP address, as Express's "trust proxy" setting. Default: "loopback",
   * a proxy on the same machine. Behind a load balancer, set its hop count, such as 1.
   */
  trustProxy?: boolean | number | string;
  /**
   * Log one line per request through `logger`: method, URL, status, response time and request id. Each response
   * carries the id in an X-Request-Id header, reusing the client's when it sends one. Default: true.
   */
  requestLog?: boolean;
}

export interface AdminxConfig {
  /**
   * The entities to serve: definitions from `defineEntity`, plain objects in the same format, or paths of JSON files
   * and of folders of them, such as "./entities". The CLI reads paths relative to the config file. An app that calls
   * `adminx()` itself reads them relative to its working directory.
   */
  entities: EntitySource[];
  /**
   * The Postgres database: a connection string, node-postgres pool options, or a pool your app already has.
   * Default: the DATABASE_URL environment variable.
   */
  database?: DatabaseOption;
  /** Create missing tables and indexes before the first request is served. Default: true. */
  syncTables?: boolean;
  /** The REST API: `<path>/<table>` for each entity. */
  api?: {
    /** Default: "/api". */
    path?: string;
    /** The largest request body the API and the MCP endpoint accept: bytes, or a size such as "1mb". Default: "100kb". */
    bodyLimit?: string | number;
    /** The largest CSV file that can be imported: bytes, or a size such as "50mb". Default: "10mb". */
    importLimit?: string | number;
  };
  /** OpenAPI document and Swagger UI. false turns them off. */
  docs?:
    | false
    | {
        /** Default: "/api-docs". The document is at <path>/openapi.json. */
        path?: string;
        /** Default: "AdminX API". */
        title?: string;
        /** Your API's version, shown in the docs. Default: "1.0.0". */
        version?: string;
        description?: string;
        /**
         * More sources for the docs' Content Security Policy, by directive, such as
         * { "connect-src": ["https://api.example.com"] }, or false to send none, when your app sends its own. The
         * docs' responses always carry X-Content-Type-Options, Referrer-Policy and the other security headers.
         */
        contentSecurityPolicy?: ContentSecurityPolicySources | false;
      };
  /** The admin panel. false turns it off. */
  admin?:
    | false
    | {
        /** Default: "/admin". */
        path?: string;
        /** Shown in the sidebar and the browser tab. Default: "AdminX". */
        title?: string;
        /**
         * More sources for the panel's Content Security Policy, by directive, such as
         * { "img-src": ["https://cdn.example.com"] }, or false to send none, when your app sends its own. The panel's
         * responses always carry X-Content-Type-Options, Referrer-Policy and the other security headers.
         */
        contentSecurityPolicy?: ContentSecurityPolicySources | false;
      };
  /** The MCP endpoint for AI agents. false turns it off. */
  mcp?:
    | false
    | {
        /** Default: "/mcp". */
        path?: string;
        /**
         * Hostnames the endpoint answers to, which protects it from DNS rebinding. Add the name your server is
         * reached under, such as "admin.example.com". Default: the MCP_ALLOWED_HOSTS environment variable (a
         * comma-separated list), or localhost, 127.0.0.1 and [::1].
         */
        allowedHosts?: string[];
      };
  /**
   * A Markdown summary of the API for language models (https://llmstxt.org), with each entity's endpoints, fields
   * and filters. false turns it off.
   */
  llmsTxt?: false | { /** Default: "/llms.txt". */ path?: string };
  /** A health check that reports whether the database answers. false turns it off. */
  health?: false | { /** Default: "/health-check". */ path?: string };
  /** Where AdminX logs. Default: the console. false turns logging off. */
  logger?: Logger | false;
  /** Put the database's error message in 500 responses. Default: true, unless NODE_ENV is "production". */
  exposeErrors?: boolean;
  /** Only for the standalone server: `adminx dev`, `adminx start` and `startServer()`. */
  server?: ServerOptions;
}

/** Type-checks an AdminX config. Export it as the default from adminx.config.ts for the CLI. */
export const defineConfig = (config: AdminxConfig): AdminxConfig => config;

/** A config with every default filled in. */
export type ResolvedConfig = ReturnType<typeof resolveConfig>;

const DEFAULT_ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

const list = (value: string | undefined): string[] | undefined => {
  const items = value
    ?.split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items?.length ? items : undefined;
};

/** "/admin/" → "/admin". Paths must start with a slash and can't be the root, which would hide the app's routes. */
const BYTE_UNITS: Record<string, number> = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 };

/** A body size in bytes: a number, or text such as "100kb" or "1.5mb", as body-parser reads it. */
export const parseByteSize = (size: string | number, option = "api.bodyLimit"): number => {
  const match = typeof size === "number" ? null : /^\s*(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?\s*$/i.exec(size);
  const bytes =
    typeof size === "number" ? size : match && Number(match[1]) * BYTE_UNITS[(match[2] ?? "b").toLowerCase()];
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) {
    throw new Error(`AdminX: ${option} ${JSON.stringify(size)} isn't a size such as 102400, "100kb" or "1mb"`);
  }
  return Math.floor(bytes);
};

const normalizePath = (name: string, path: string): string => {
  const trimmed = path.replace(/\/+$/, "");
  if (!trimmed.startsWith("/") || /[?#*:]/.test(trimmed)) {
    throw new Error(`AdminX: ${name} path ${JSON.stringify(path)} must start with "/", such as "/admin"`);
  }
  return trimmed;
};

const optionalPath = <T extends { path?: string }>(name: string, option: false | T | undefined, fallback: string) =>
  option === false ? null : normalizePath(name, option?.path ?? fallback);

export const resolveConfig = (config: AdminxConfig) => {
  if (!config || !Array.isArray(config.entities)) {
    throw new Error("AdminX: the config needs an `entities` array, such as { entities: [products] }");
  }
  const entities = loadEntities(config.entities);

  const paths = {
    api: normalizePath("api", config.api?.path ?? "/api"),
    docs: optionalPath("docs", config.docs, "/api-docs"),
    admin: optionalPath("admin", config.admin, "/admin"),
    mcp: optionalPath("mcp", config.mcp, "/mcp"),
    health: optionalPath("health", config.health, "/health-check"),
    llmsTxt: optionalPath("llmsTxt", config.llmsTxt, "/llms.txt"),
  };
  const used = Object.entries(paths).filter(([, path]) => path !== null);
  for (const [name, path] of used) {
    const clash = used.find(([other, otherPath]) => other !== name && otherPath === path);
    if (clash) throw new Error(`AdminX: the ${name} and ${clash[0]} paths are both "${path}"`);
  }

  const docs = config.docs || {};
  const admin = config.admin || {};
  const mcp = config.mcp || {};
  return {
    entities,
    database: config.database,
    syncTables: config.syncTables ?? true,
    paths,
    bodyLimit: parseByteSize(config.api?.bodyLimit ?? "100kb"),
    importLimit: parseByteSize(config.api?.importLimit ?? "10mb", "api.importLimit"),
    docs: {
      title: docs.title ?? "AdminX API",
      version: docs.version,
      description: docs.description,
      headers: docsSecurityHeaders(docs.contentSecurityPolicy),
    },
    admin: { title: admin.title ?? "AdminX", headers: adminSecurityHeaders(admin.contentSecurityPolicy) },
    mcp: { allowedHosts: mcp.allowedHosts ?? list(process.env.MCP_ALLOWED_HOSTS) ?? DEFAULT_ALLOWED_HOSTS },
    logger: toLogger(config.logger),
    exposeErrors: config.exposeErrors ?? process.env.NODE_ENV !== "production",
    server: config.server ?? {},
  };
};
