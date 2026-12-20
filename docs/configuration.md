# Configuration

## Backend

The backend reads `backend/.env`. Copy it from [`backend/.env.example`](../backend/.env.example), whose values work with the Compose database. Every variable without a default is required: the backend lists any missing or invalid ones and exits.

| Variable | Example | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `production` or `test`. In production, unexpected errors return a generic message instead of details. |
| `HOST` | `localhost` | Host name used in the URLs printed at startup. The server listens on all interfaces. |
| `PORT` | `8080` | Port the API listens on. |
| `CORS_ORIGIN` | `http://localhost:3000` | Origins that browsers may call the API from: `*`, or a comma-separated list. |
| `COMMON_RATE_LIMIT_WINDOW_MS` | `60000` | Length of the rate-limit window, in milliseconds. |
| `COMMON_RATE_LIMIT_MAX_REQUESTS` | `1000` | Requests allowed per IP address in each window. |
| `DB_TYPE` | `postgres` | Only `postgres` is supported. |
| `DB_HOST` | `localhost` | Postgres host. |
| `DB_PORT` | `5433` | Postgres port. The Compose database uses 5433. |
| `DB_USERNAME` | `adminx` | Postgres user. |
| `DB_PASSWORD` | `adminx` | Postgres password. |
| `DB_NAME` | `adminx` | Database name. |
| `MCP_ENABLED` | `true` | Serve the [MCP endpoint](mcp.md) at `/mcp`. Defaults to `true`. |
| `MCP_ALLOWED_HOSTS` | `localhost,127.0.0.1,[::1]` | Hostnames `/mcp` answers to, comma-separated. Defaults to the localhost names; add any other name the backend is reached under. See [MCP security](mcp.md#security). |

## Admin panel

The admin panel reads `frontend/.env`.

| Variable | Example | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://127.0.0.1:8080` | Base URL of the API. The admin panel's server actions use it, so the browser never calls the API directly. Restart the dev server, or rebuild a production build, after changing it. |

## Development database

[`docker-compose.yml`](../docker-compose.yml) runs Postgres 17 with the user, password and database all set to `adminx`, and keeps the data in the `adminx-pgdata` volume.

| Command | Does |
| --- | --- |
| `pnpm db:up` | Start the database and wait until it's healthy |
| `pnpm db:down` | Stop it and keep the data |
| `pnpm db:reset` | Delete the data and start fresh |

It listens on host port 5433, so it doesn't clash with a Postgres already using 5432. To use another port, set `ADMINX_DB_PORT` when starting it (`ADMINX_DB_PORT=5434 pnpm db:up`) and update `DB_PORT` in `backend/.env` to match.

To use your own Postgres instead, point the `DB_*` variables at it. Version 13 or later works: uuid primary keys use `gen_random_uuid()`, which is built in from Postgres 13.

## Ports

| Service | Default port | Where to change it |
| --- | --- | --- |
| API | 8080 | `PORT` in `backend/.env` |
| Admin panel | 3000 | `next dev --port` in `frontend/package.json` |
| Postgres | 5433 | `ADMINX_DB_PORT` and `DB_PORT` |

## Behind a reverse proxy

The backend trusts `X-Forwarded-For` only from a proxy on the same machine (`app.set("trust proxy", "loopback")` in [`backend/src/server.ts`](../backend/src/server.ts)), so the rate limiter sees each client's real IP address. Behind a load balancer on another host, change the setting to the number of proxy hops or the proxy's address; see [Express behind proxies](https://expressjs.com/en/guide/behind-proxies.html).

Don't set it to `true`: clients could then send any `X-Forwarded-For` value and get a fresh rate limit on every request.

## CORS and security headers

[Helmet](https://helmetjs.github.io/) sets standard security headers on every response. `CORS_ORIGIN` only matters for browsers calling the API directly. The admin panel calls it from its server, so the panel works whatever `CORS_ORIGIN` is set to.
