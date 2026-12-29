# Configuration

AdminX takes one configuration object. The CLI loads it from `adminx.config.ts` (or `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`) in the current folder; in your own Express app you pass it to `adminx()`.

```ts
import { defineConfig } from "adminxjs";
import { orders } from "./entities/orders.js";
import { products } from "./entities/products.js";

export default defineConfig({
  entities: [products, orders],
  database: process.env.DATABASE_URL,
  admin: { title: "Shop admin" },
  docs: { title: "Shop API", version: "2.1.0" },
  mcp: { allowedHosts: ["localhost", "admin.example.com"] },
});
```

`defineConfig` only adds types. The config file may also export a function that returns the config, or a promise of one, for settings that are worked out at startup.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `entities` | required | The entities to serve: from [`defineEntity`](entities.md), plain objects in the same format, or paths of [JSON files](entities.md#in-a-json-file) and of folders of them, such as `"./entities"`. |
| `database` | `DATABASE_URL` | The Postgres database. See [Database](#database). |
| `syncTables` | `true` | Create missing tables and indexes before the first request is served, and log which tables [`adminx migrate`](migrations.md) would change. Turn it off when [another migration tool](migrations.md#with-another-migration-tool) manages the schema. |
| `api.path` | `"/api"` | Where the REST API is served: `<path>/<table>` for each entity. |
| `api.bodyLimit` | `"100kb"` | The largest request body the API and the MCP endpoint accept: a number of bytes, or a size such as `"1mb"`. |
| `api.importLimit` | `"10mb"` | The largest CSV file that can be [imported](api.md#importing-csv), in the same units. AdminX holds the whole file in memory while it checks it. |
| `docs` | on | The OpenAPI document and Swagger UI. `false` turns them off. |
| `docs.path` | `"/api-docs"` | Swagger UI is at `<path>/`, and the document at `<path>/openapi.json`. |
| `docs.title` | `"AdminX API"` | The API's title in the docs and in llms.txt. |
| `docs.version` | `"1.0.0"` | Your API's version, shown in the docs. |
| `docs.description` | a sentence about AdminX | Shown at the top of the docs. |
| `docs.contentSecurityPolicy` | the docs' own policy | More sources for the docs' [Content Security Policy](#the-api-docs-security-headers), as `admin.contentSecurityPolicy` for the panel. `false` sends no policy, for an app that sends its own. |
| `admin` | on | The admin panel. `false` turns it off. |
| `admin.path` | `"/admin"` | Where the admin panel is served. |
| `admin.title` | `"AdminX"` | Shown in the sidebar and the browser tab. |
| `admin.contentSecurityPolicy` | the panel's own policy | More sources for the panel's [Content Security Policy](#the-admin-panels-security-headers), by directive, such as `{ "img-src": ["https://cdn.example.com"] }`. `false` sends no policy, for an app that sends its own. |
| `mcp` | on | The [MCP endpoint](mcp.md) for AI agents. `false` turns it off. |
| `mcp.path` | `"/mcp"` | Where the MCP endpoint is served. |
| `mcp.allowedHosts` | `MCP_ALLOWED_HOSTS`, or `localhost`, `127.0.0.1` and `[::1]` | Hostnames the endpoint answers to. Add the name your server is reached under. See [MCP security](mcp.md#security). |
| `llmsTxt` | on | A Markdown summary of the API for language models. `false` turns it off. |
| `llmsTxt.path` | `"/llms.txt"` | Where it's served. |
| `health` | on | A health check that reports whether the database answers. `false` turns it off. |
| `health.path` | `"/health-check"` | Where it's served. |
| `logger` | the console | An object with `info`, `warn` and `error` methods, such as a pino or winston logger, or `false` for no logging. |
| `exposeErrors` | `true`, unless `NODE_ENV` is `production` | Put the database's error message in 500 responses. Leave it off in production, where it could reveal internals. |
| `server` | | Options for the standalone server only. See [The standalone server](#the-standalone-server). |

Paths start with `/` and can't repeat each other. They are relative to where AdminX is mounted.

## Database

AdminX needs Postgres 13 or later: uuid primary keys use `gen_random_uuid()`, which is built in from 13. `database` can be:

| Value | Example | Notes |
| --- | --- | --- |
| A connection string | `"postgres://user:password@localhost:5432/shop"` | AdminX opens a connection pool, and `close()` ends it. |
| node-postgres pool options | `{ host: "db", database: "shop", max: 20, ssl: true }` | The same as `new pg.Pool(options)`. |
| A pool your app already has | `pool` | AdminX runs its queries on it and never ends it. Anything with a node-postgres `query()` works, except for `adminx migrate`, which needs a node-postgres `Pool` for its transaction. |
| Nothing | | The `DATABASE_URL` environment variable, or else the `PGHOST` and `PGDATABASE` family that node-postgres reads. |

AdminX reads `DATE` and `TIMESTAMP` columns as text, such as `2026-05-01` and `2026-05-01T09:30:00`, and `BIGINT` and `NUMERIC` ones as numbers, up to 15 digits. Your own queries on a shared pool read them as before.

AdminX creates missing tables and indexes when it starts. It changes the columns of a table that exists only when you run [`adminx migrate`](migrations.md), which shows you the SQL first.

If the database has tables already, [`adminx pull`](existing-database.md) writes their definitions.

## Environment variables

The CLI loads `.env` from the current folder, if there is one (or the file `--env-file` names), before it loads the config. Variables that are already set win over the file.

| Variable | Used for |
| --- | --- |
| `DATABASE_URL` | The database, when the config doesn't set `database` |
| `PORT` | The standalone server's port, when neither `--port` nor `server.port` is set. Default: 8080. |
| `HOST` | The interface the standalone server listens on, when neither `--host` nor `server.host` is set. Default: `localhost`. Set `0.0.0.0` in a container. |
| `CORS_ORIGIN` | Origins that browsers may call the API from, comma-separated or `*`, when `server.cors` isn't set |
| `MCP_ALLOWED_HOSTS` | Hostnames the MCP endpoint answers to, comma-separated, when `mcp.allowedHosts` isn't set |
| `NODE_ENV` | `production` turns off `exposeErrors`. `adminx dev` sets `development` unless it's set. |

## Mounting in an Express app

`adminx(config)` returns an Express router. It works in Express 4 and 5, from ESM and CommonJS.

```ts
import express from "express";
import { adminx } from "adminxjs";
import config from "./adminx.config.js";

const app = express();
const admin = adminx(config);

app.use("/internal", requireStaff, admin); // your authentication first
await admin.ready(); // optional: create the tables now, and fail fast if the database is unreachable
app.listen(3000);
```

- **Mount path.** Every part is served under the path you mount it at: `/internal/api/products`, `/internal/admin`, and so on. The admin panel, the docs and llms.txt link to the right places.
- **Startup.** Tables are created before the first request is served. Until the database answers, AdminX's routes return 503, and each new request tries again. Call `await admin.ready()` to do it up front instead.
- **Body parsing.** AdminX parses its own JSON bodies and query strings, so it works whatever parsers your app uses, before or after it.
- **Errors.** Errors inside AdminX's routes get AdminX's JSON error responses. Requests that match none of its routes go on to your app's next handler.
- **Shutdown.** `await admin.close()` ends the connection pool AdminX opened, if it opened one.
- **Other properties.** `admin.entities` has the resolved entity definitions, and `admin.openapi` the OpenAPI document.

### The admin panel's security headers

Wherever it's mounted, the admin panel sends its own security headers with every response, replacing any your app set before it:

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'; base-uri 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'` |
| `X-Frame-Options` | `DENY`, unless `frame-ancestors` lets other sites frame the panel |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |
| `Permissions-Policy` | `camera=(), geolocation=(), microphone=(), payment=(), usb=()` |
| `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` | `same-origin` |

The panel loads only its own files and calls only its own server, so scripts run only from its files, and no other site can frame it and trick someone into clicking its Delete buttons. Styles allow `'unsafe-inline'` because the panel's dialogs and menus add `<style>` elements while they're open.

To load something from another host, add it to the directive with `admin.contentSecurityPolicy`. Sources are added to the panel's own, and a directive the panel doesn't set starts from `'self'`:

```ts
export default defineConfig({
  entities: [products],
  admin: {
    contentSecurityPolicy: {
      "img-src": ["https://cdn.example.com"],
      "frame-ancestors": ["https://intranet.example.com"], // let your own site frame the panel
    },
  },
});
```

If your app sets a Content Security Policy of its own for the panel, set `contentSecurityPolicy: false`. The other headers are still sent. Directive names and sources are checked when AdminX starts. The API and the MCP endpoint don't get these headers; the [standalone server](#the-standalone-server) sends Helmet's to everything else.

### The API docs' security headers

The docs page, its files and `openapi.json` carry the same headers as the admin panel, wherever AdminX is mounted. Their Content Security Policy is stricter: `style-src` is `'self'` alone, since Swagger UI needs no inline styles. So Swagger UI runs only its own scripts, **Try it out** calls only the server the docs come from, and no other site can frame the page.

`docs.contentSecurityPolicy` adds sources to it, or turns it off, just as `admin.contentSecurityPolicy` does for the panel:

```ts
export default defineConfig({
  entities: [products],
  docs: {
    contentSecurityPolicy: {
      "frame-ancestors": ["https://portal.example.com"], // let your developer portal frame the docs
    },
  },
});
```

AdminX has no authentication of its own yet ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)). Anyone who can reach it can read and change every record, so put your own authentication middleware in front of it before you expose it.

## The standalone server

`adminx dev`, `adminx start` and `startServer(config)` run AdminX in an Express app of its own, which adds:

- [Helmet](https://helmetjs.github.io/) security headers on every response
- a rate limit per client IP address, counting IPv6 clients per /56 network
- CORS, only if you configure it
- a redirect from `/` to the admin panel, or to the docs if the panel is off

Its options go in `server`:

| Option | Default | Description |
| --- | --- | --- |
| `server.port` | `PORT`, or 8080 | The port. `--port` overrides it. |
| `server.host` | `HOST`, or `localhost` | The interface to listen on. `--host` overrides it. |
| `server.cors` | `CORS_ORIGIN`, or none | Origins that browsers may call the API from, such as `["https://app.example.com"]`, or `"*"`. The admin panel and the docs are on the same origin and don't need it. |
| `server.rateLimit` | 1000 requests a minute | `{ windowMs, limit }`, or `false` to turn it off. IPv6 addresses in the same /56 network share a limit, since one client often has a whole /56 or /64. |
| `server.trustProxy` | `"loopback"` | Which proxies to trust for the client's IP address, as Express's [`trust proxy`](https://expressjs.com/en/guide/behind-proxies.html) setting. |
| `server.requestLog` | `true` | Log one line per request through `logger`, such as `GET /api/products?page=2 200 4ms 9b1d…`: method, URL, status, response time and request id. `false` turns it off. |

Each response carries its request id in an `X-Request-Id` header, which also ends the request's log line. A request that arrives with an `X-Request-Id` of up to 128 letters, digits, `_`, `-`, `.` or `:`, such as one set by a proxy, keeps it; any other value is replaced with a new UUID. Headers aren't logged, so credentials and cookies never reach the log.

### Behind a reverse proxy

By default the server trusts `X-Forwarded-For` only from a proxy on the same machine, so the rate limiter sees each client's real IP address. Behind a load balancer on another host, set `server.trustProxy` to the number of proxy hops, such as `1`, or to the proxy's address.

Don't set it to `true`: clients could then send any `X-Forwarded-For` value and get a fresh rate limit on every request.

## Development database

This repository's [`docker-compose.yml`](../docker-compose.yml) runs Postgres 17 for working on AdminX itself, with the user, password and database all set to `adminx`, and keeps the data in the `adminx-pgdata` volume.

| Command | Does |
| --- | --- |
| `pnpm db:up` | Start the database and wait until it's healthy |
| `pnpm db:down` | Stop it and keep the data |
| `pnpm db:reset` | Delete the data and start fresh |

It listens on host port 5433, so it doesn't clash with a Postgres already using 5432. To use another port, set `ADMINX_DB_PORT` when starting it (`ADMINX_DB_PORT=5434 pnpm db:up`) and change `DATABASE_URL` in `playground/.env` to match.
