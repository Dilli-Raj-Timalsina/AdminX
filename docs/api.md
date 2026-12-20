# Generated API

Each entity gets five endpoints under `/api/<tableName>`. Every request is validated against the entity's definition, and every endpoint appears in the OpenAPI docs.

- Swagger UI: http://localhost:8080/api-docs
- OpenAPI document: http://localhost:8080/api-docs/swagger.json

AI agents can call the same operations as MCP tools, with the same validation: see the [MCP guide](mcp.md).

## Endpoints

| Method | Path | Does | Success status |
| --- | --- | --- | --- |
| `GET` | `/api/<table>` | List records a page at a time, with filters, sorting and search | 200 |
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

# The second page of 10 users whose name, role or email contains "ada", by name
curl 'http://localhost:8080/api/users?search=ada&sort=name&page=2&pageSize=10'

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
| `responseObject` | The record, a [page of records](#listing), the [inputs at fault](#errors), or `null` |
| `statusCode` | The HTTP status, repeated |

## Listing

`GET /api/<table>` returns one page of rows, and how many rows match on all pages:

```json
{
  "success": true,
  "message": "Records found",
  "responseObject": {
    "rows": [
      { "id": "a0cd72ce-b3a1-40bc-bf76-3e5050b28de3", "name": "Ada Lovelace", "role": "admin", "email": "ada@example.com", "is_active": true }
    ],
    "total": 31,
    "page": 1,
    "pageSize": 25
  },
  "statusCode": 200
}
```

The last page is `Math.ceil(total / pageSize)`. A page past it has no rows.

| Parameter | Default | Does |
| --- | --- | --- |
| `page` | `1` | The page to return, counting from 1. |
| `pageSize` | `25` | How many rows a page holds, from 1 to 100. |
| `sort` | the primary key | Columns to sort by, separated by commas, such as `?sort=-created_at,name`. A leading `-` sorts that column in descending order. Up to 5 columns. |
| `search` | none | Text that at least one text column (`char`, `varchar` or `text`) must contain, ignoring case, such as `?search=ada`. Up to 200 characters, and an empty value matches every row. Entities without text columns don't accept it. |
| `<column>` | none | Keep rows whose column equals the value, such as `?role=admin&is_active=true`. |

- Filters and the search combine with AND.
- Rows are ordered by the sort columns and then by primary key, so consecutive pages neither repeat nor skip rows.
- Filter names are column names. Unknown names and unknown sort columns return 400, so a typo can't silently return everything.
- Filter values are converted by column type: `true` or `false` for booleans, numbers for numeric columns, and UUIDs and dates are checked.
- `jsonb` columns can't be filtered or sorted.
- A column named `page`, `pageSize`, `sort` or `search` can't be filtered in the query string, because the list parameter of that name takes precedence.
- The search matches `%` and `_` literally. It uses `ILIKE` on every text column, which reads the whole table. On large tables, filter on indexed columns as well, or add a [trigram index](https://www.postgresql.org/docs/current/pgtrgm.html) to the searched columns.

Filters match exact values only. Operators such as greater than are being discussed in [#36](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/36).

## Creating, updating and deleting

- **`POST`** takes every column except a generated id and nullable columns. Properties that aren't columns are ignored. It returns 201 and the created row, including generated values.
- **`PATCH`** takes at least one column and can't change the id. It returns 200 and the updated row.
- **`DELETE`** returns 200 with `responseObject: null`.

Entities with [timestamps](entities.md#timestamps) also return `created_at` and `updated_at`. The database sets them, so request bodies can't: `POST` and `PATCH` drop them like any other unknown property.

A `date` column comes back as `YYYY-MM-DD` text, such as `"2019-09-13"`, the same calendar day whatever the server's time zone. A `timestamptz` column comes back as an ISO 8601 date-time in UTC, such as `"2026-12-20T06:45:00.000Z"`.

[entities.md](entities.md#column-types) lists what each column type accepts.

## Errors

| Status | When |
| --- | --- |
| 400 | The request failed validation, has an unknown filter or sort column, isn't valid JSON, or holds a value Postgres rejects |
| 404 | No record has that id, or the route doesn't exist |
| 409 | A unique constraint was violated (foreign key violations too, once relations exist) |
| 413 | The JSON body is larger than 100 kB |
| 429 | The client exceeded the rate limit |
| 500 | Something unexpected failed. In production the message is generic. |
| 503 | Only from `/health-check`: the database is unreachable |

Error messages say what to fix. A 400 or 409 also lists the inputs at fault in `responseObject.errors`, so a client can show each message next to its input:

```json
{
  "success": false,
  "message": "Invalid input: role: Invalid enum value. Expected 'admin' | 'user' | 'guest', received 'owner'; email: Required",
  "responseObject": {
    "errors": [
      { "in": "body", "path": ["role"], "message": "Invalid enum value. Expected 'admin' | 'user' | 'guest', received 'owner'" },
      { "in": "body", "path": ["email"], "message": "Required" }
    ]
  },
  "statusCode": 400
}
```

| Property | Contents |
| --- | --- |
| `in` | The part of the request: `body`, `query` or `params` |
| `path` | The property, such as `["email"]`, or `["formats", 1]` for an item of a list. Empty when the problem is the whole part, such as an unknown query parameter. |
| `message` | What's wrong with it |

A duplicate value returns 409 with one item for each column of the unique constraint, and a value Postgres rejects returns 400 with its column, when Postgres names one. When an error isn't about particular inputs, `responseObject` is `null`.

Some other messages:

| Request | Message |
| --- | --- |
| Duplicate unique value | `Key (email)=(ada@example.com) already exists.` |
| Unknown filter | `Invalid input: Unrecognized key(s) in object: 'rol'` |
| Unknown sort column | `Invalid input: sort: Can't sort by "age". Sortable columns: id, name, role, email, is_active` |
| Page size over 100 | `Invalid input: pageSize: Number must be less than or equal to 100` |
| Malformed id | `Invalid input: id: Invalid uuid` |
| Empty `PATCH` body | `Invalid input: Provide at least one field to update` |
| Unknown route | `Route not found: GET /api/nope` |

## Rate limiting

All routes share a per-IP limit of `COMMON_RATE_LIMIT_MAX_REQUESTS` requests per `COMMON_RATE_LIMIT_WINDOW_MS` milliseconds; `.env.example` allows 1000 per minute. Responses carry both the standard `RateLimit-*` headers and the older `X-RateLimit-*` ones. See [configuration.md](configuration.md).

## Health check

`GET /health-check` runs `SELECT 1` against the database. It returns 200 with `responseObject: { "database": "up" }`, or 503 with `{ "database": "down" }` when the database can't be reached. Use it for container health checks and load balancer probes.
