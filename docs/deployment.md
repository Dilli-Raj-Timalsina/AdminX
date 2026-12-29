# Deployment

AdminX runs as one server: the REST API, the API docs, the admin panel and the MCP endpoint share one port. This guide covers running it with Docker and what to set up before others can reach it.

> **AdminX has no login yet** ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)). Anyone who can reach it can read and change every record. Don't expose it without a proxy that asks for a login, or [mount it in your app](configuration.md#mounting-in-an-express-app) behind your own authentication.

## Try it with Docker Compose

From a clone of the repository:

```sh
docker compose --profile app up -d --build --wait
```

This starts Postgres and the server, with the playground's entities. The admin panel is at http://localhost:8080/admin/ and the API docs are at http://localhost:8080/api-docs. The server is published on `127.0.0.1` only. Set `ADMINX_PORT` to use a port other than 8080.

```sh
docker compose --profile app logs -f app   # follow the server's log
docker compose --profile app down          # stop, and keep the data
```

The Compose file is for trying AdminX and working on it: its database password is `adminx`. In production, use a database of your own with a strong password.

## The image

The [`Dockerfile`](../Dockerfile) builds the admin panel and the library in one stage, and copies the server and its production dependencies into the next. It runs `adminx start` as the unprivileged `node` user.

It serves the playground's sample entities. To serve yours, write a config and [JSON definitions](entities.md#in-a-json-file):

```ts
// adminx.config.ts
import { defineConfig } from "adminxjs";

export default defineConfig({
  entities: ["./entities"],
  mcp: { allowedHosts: ["admin.example.com"] },
  server: { trustProxy: 1 },
});
```

Then mount them over the image's:

```sh
docker build -t adminx .
docker run -d --name adminx -p 127.0.0.1:8080:8080 \
  -e DATABASE_URL="postgres://user:password@db.example.com:5432/shop" \
  -v "$PWD/adminx.config.ts:/app/adminx.config.ts:ro" \
  -v "$PWD/entities:/app/entities:ro" \
  adminx
```

Or build an image that holds them. Remove the sample entities first, or `"./entities"` serves the sample JSON file too:

```dockerfile
FROM adminx
USER root
RUN rm -rf entities
USER node
COPY adminx.config.ts ./
COPY entities ./entities
```

## Environment variables

| Variable | In the image | Used for |
| --- | --- | --- |
| `DATABASE_URL` | not set | The Postgres database (13 or later), when the config doesn't set `database` |
| `PORT` | `8080` | The server's port |
| `HOST` | `0.0.0.0` | The interface it listens on |
| `NODE_ENV` | `production` | Keeps the database's error messages out of 500 responses |
| `CORS_ORIGIN` | not set | See [CORS](#cors) |
| `MCP_ALLOWED_HOSTS` | not set | Hostnames the MCP endpoint answers to, comma-separated. Default: `localhost`, `127.0.0.1` and `[::1]`. Add the name your server is reached under. |

A setting in the config file wins over its variable. [Configuration](configuration.md) lists every option.

## Health check

`GET /health-check` returns 200 when the database answers and 503 when it doesn't:

```json
{ "success": true, "message": "Service is healthy", "responseObject": { "database": "up" }, "statusCode": 200 }
```

The image's `HEALTHCHECK` calls it, so `docker ps` shows whether the container is healthy. Use it for your load balancer too. If you change `health.path` or turn `health` off, change the `HEALTHCHECK` as well.

## Tables and migrations

The server creates missing tables when it starts. It changes existing ones only when you run [`adminx migrate`](migrations.md). After you change a definition, preview the SQL, then apply it, before you start the new version:

```sh
docker compose --profile app run --rm --build app node node_modules/adminxjs/dist/cli.js migrate --dry-run
docker compose --profile app run --rm app node node_modules/adminxjs/dist/cli.js migrate --yes
```

With `docker run`, pass the same `-e` and `-v` options as for the server, and the same command after the image's name. Back up the database first.

## Behind a reverse proxy

Terminate TLS at a reverse proxy, and have it ask for a login.

The server limits requests per client IP address, so it needs to know which proxies to believe about that address. That is Express's [`trust proxy`](https://expressjs.com/en/guide/behind-proxies.html) setting, `server.trustProxy` in the config. It has no environment variable. The default, `"loopback"`, trusts only a proxy on the same machine. A proxy in another container or on another host isn't loopback, so all clients would share one limit. Set the number of proxy hops, or the proxy's address:

```ts
server: { trustProxy: 1 },
```

Don't set it to `true`: clients could send any `X-Forwarded-For` value and get a new limit on every request. With a hop count, make sure clients can't reach the server without going through the proxy.

Add your public hostname to `mcp.allowedHosts` or `MCP_ALLOWED_HOSTS`, or the MCP endpoint refuses requests for it.

Let requests through that are as large as [`api.importLimit`](configuration.md#options), 10 MB by default, or the proxy refuses larger [CSV imports](api.md#importing-csv) before AdminX sees them. nginx allows 1 MB unless you set `client_max_body_size`.

## CORS

The admin panel and the API docs are served from the same origin as the API, so they need no CORS. Only allow the other web apps that call the API from a browser, with `CORS_ORIGIN` or `server.cors`:

```sh
CORS_ORIGIN="https://app.example.com,https://reports.example.com"
```

`*` allows any origin. CORS only restricts browsers, and isn't a substitute for authentication.

## Rate limits

Each client IP address may make 1000 requests a minute, counting IPv6 clients per /56 network. Past that, the server answers 429. Health checks count too. Change or turn off the limit in the config:

```ts
server: { rateLimit: { windowMs: 60_000, limit: 300 } }, // or rateLimit: false
```

The counts are kept in memory, so each replica has its own, and they reset on restart.
