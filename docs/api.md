# Generated API

Each entity gets five endpoints under `/api/<tableName>`. Every request is validated against the entity's definition, and every endpoint appears in the OpenAPI docs.

- Swagger UI: http://localhost:8080/api-docs
- OpenAPI document: http://localhost:8080/api-docs/swagger.json

AI agents can call the same operations as MCP tools, with the same validation: see the [MCP guide](mcp.md).

## Endpoints

| Method | Path | Does | Success status |
| --- | --- | --- | --- |
| `GET` | `/api/<table>` | List records, optionally filtered | 200 |
| `GET` | `/api/<table>/:id` | Get one record | 200 |
| `POST` | `/api/<table>` | Create a record | 201 |
| `PATCH` | `/api/<table>/:id` | Update some fields of a record | 200 |
| `DELETE` | `/api/<table>/:id` | Delete a record | 200 |

`:id` is checked against the primary key's type: a UUID for `uuid` ids, digits for `integer` and `smallint` ids. Anything else is rejected with 400 before the database is queried.

## Examples

With the bundled `users` entity:

```sh
# Create a user. Postgres generates the id.
curl -X POST http://localhost:8080/api/users \
  -H 'Content-Type: application/json' \
  -d '{"name": "Ada Lovelace", "email": "ada@example.com", "role": "admin", "is_active": true}'

# List active admins
curl 'http://localhost:8080/api/users?role=admin&is_active=true'

# Deactivate a user
curl -X PATCH http://localhost:8080/api/users/<id> \
  -H 'Content-Type: application/json' \
  -d '{"is_active": false}'

# Delete a user
curl -X DELETE http://localhost:8080/api/users/<id>
```

## Response format

Every response, successful or not, has the same shape:

```json
{
  "success": true,
  "message": "Record created",
  "responseObject": {
    "id": "a0cd72ce-b3a1-40bc-bf76-3e5050b28de3",
    "name": "Ada Lovelace",
    "role": "admin",
    "email": "ada@example.com",
    "is_active": true
  },
  "statusCode": 201
}
```

| Property | Contents |
| --- | --- |
| `success` | `true` for 2xx responses |
| `message` | What happened, or what went wrong |
| `responseObject` | The record, an array of records, or `null` |
| `statusCode` | The HTTP status, repeated |

## Listing and filtering

`GET /api/<table>` returns every row. Query parameters filter by exact column values, combined with AND: `?role=admin&is_active=true`.

- Parameter names are column names. Unknown names return 400, so a typo can't silently return everything.
- Values are converted by column type: `true` or `false` for booleans, numbers for numeric columns, and UUIDs and dates are checked.
- `jsonb` columns can't be filtered.

Pagination and sorting aren't supported yet ([#3](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/3)).

## Creating, updating and deleting

- **`POST`** takes every column except a generated id and nullable columns. Properties that aren't columns are ignored. It returns 201 and the created row, including generated values.
- **`PATCH`** takes at least one column and can't change the id. It returns 200 and the updated row.
- **`DELETE`** returns 200 with `responseObject: null`.

Entities with [timestamps](entities.md#timestamps) also return `created_at` and `updated_at`. The database sets them, so request bodies can't: `POST` and `PATCH` drop them like any other unknown property.

[entities.md](entities.md#column-types) lists what each column type accepts.

## Errors

| Status | When |
| --- | --- |
| 400 | The request failed validation, has an unknown filter, isn't valid JSON, or holds a value Postgres rejects |
| 404 | No record has that id, or the route doesn't exist |
| 409 | A unique constraint was violated (foreign key violations too, once relations exist) |
| 413 | The JSON body is larger than 100 kB |
| 429 | The client exceeded the rate limit |
| 500 | Something unexpected failed. In production the message is generic. |
| 503 | Only from `/health-check`: the database is unreachable |

Error messages say what to fix:

```json
{
  "success": false,
  "message": "Invalid input: role: Invalid enum value. Expected 'admin' | 'user' | 'guest', received 'owner'; email: Required",
  "responseObject": null,
  "statusCode": 400
}
```

Some other messages:

| Request | Message |
| --- | --- |
| Duplicate unique value | `Key (email)=(ada@example.com) already exists.` |
| Unknown filter | `Invalid input: Unrecognized key(s) in object: 'rol'` |
| Malformed id | `Invalid input: id: Invalid uuid` |
| Empty `PATCH` body | `Invalid input: Provide at least one field to update` |
| Unknown route | `Route not found: GET /api/nope` |

## Rate limiting

All routes share a per-IP limit of `COMMON_RATE_LIMIT_MAX_REQUESTS` requests per `COMMON_RATE_LIMIT_WINDOW_MS` milliseconds; `.env.example` allows 1000 per minute. Responses carry both the standard `RateLimit-*` headers and the older `X-RateLimit-*` ones. See [configuration.md](configuration.md).

## Health check

`GET /health-check` runs `SELECT 1` against the database. It returns 200 with `responseObject: { "database": "up" }`, or 503 with `{ "database": "down" }` when the database can't be reached. Use it for container health checks and load balancer probes.
