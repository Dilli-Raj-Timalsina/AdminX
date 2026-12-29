# Generated API

Each entity gets eight endpoints under `/api/<tableName>`. Every request is validated against the entity's definition, and every endpoint appears in the OpenAPI docs.

- Swagger UI: http://localhost:8080/api-docs
- OpenAPI document: http://localhost:8080/api-docs/openapi.json (also served as `swagger.json`)
- A static copy of both, plus a Markdown reference: `adminx generate docs`

The paths here are the defaults. `api.path`, `docs.path` and the others in the [configuration](configuration.md#options) change them, and so does the path you mount AdminX at in your own app.

AI agents can call the same operations as MCP tools, with the same validation, except for the CSV ones: see the [MCP guide](mcp.md).

### For language models

- `/llms.txt` is a markdown summary of the API in the [llms.txt](https://llmstxt.org) format: how responses, filters and aggregates work, links to the OpenAPI document and the MCP endpoint, and a table of each entity's fields with their types, whether they're required, their rules, their filter operators and their allowed values. It's built from the entity definitions, so a new entity appears on its own, and its links follow the configured paths. `llmsTxt: false` turns it off.
- Each operation's `operationId` in the OpenAPI document is the name of the MCP tool that does the same thing: `<table>_list`, `<table>_aggregate`, `<table>_get`, `<table>_create`, `<table>_update` and `<table>_delete`, and `health_check`. Clients generated from the document, and models given it as function definitions, use the same names as agents over MCP. `<table>_export` and `<table>_import` have no tool.

## Endpoints

| Method | Path | Does | Success status |
| --- | --- | --- | --- |
| `GET` | `/api/<table>` | List records a page at a time, with filters, sorting and search | 200 |
| `GET` | `/api/<table>/aggregate` | Count records, and sum, average or find the lowest and highest values of their columns, in groups | 200 |
| `GET` | `/api/<table>/export` | Download the matching records [as CSV](#exporting-csv) | 200 |
| `GET` | `/api/<table>/:id` | Get one record | 200 |
| `POST` | `/api/<table>` | Create a record | 201 |
| `POST` | `/api/<table>/import` | Create or update records [from a CSV file](#importing-csv) | 200 |
| `PATCH` | `/api/<table>/:id` | Update some fields of a record | 200 |
| `DELETE` | `/api/<table>/:id` | Delete a record | 200 |

`:id` is checked against the primary key's type: a UUID for `uuid` ids, digits for `integer` and `smallint` ids. Anything else is rejected with 400 before the database is queried. In an entity with a text primary key, `GET /api/<table>/aggregate` and `GET /api/<table>/export` are these endpoints, so a record whose id is `aggregate` or `export` can't be read by id.

## Examples

With the bundled `users` entity:

```sh
# Create a user. Postgres generates the id.
curl -X POST http://localhost:8080/api/users \
  -H 'Content-Type: application/json' \
  -d '{"name": "Ada Lovelace", "email": "ada@example.com", "role": "admin", "is_active": true}'

# List active admins
curl 'http://localhost:8080/api/users?role=admin&is_active=true'

# Admins and users whose name contains "ada". -g stops curl from reading the brackets as a pattern.
curl -g 'http://localhost:8080/api/users?role[in]=admin,user&name[contains]=ada'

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

Every response, successful or not, has the same shape. Only a [CSV export](#exporting-csv) is a file instead.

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
| `responseObject` | The record, a [page of records](#listing), the [inputs at fault](#errors), or `null`. It has only the columns that the definition has, whatever else is in the table. |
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
| `sort` | the primary key | Columns to sort by, separated by commas, such as `?sort=-created_at,name`. A leading `-` sorts that column in descending order. Up to 5 columns. A [related record](#related-records) can be one of them. |
| `search` | none | Text that at least one text column (`char`, `varchar` or `text`), or the name of a [related record](#related-records), must contain, ignoring case, such as `?search=ada`. Up to 200 characters, and an empty value matches every row. Entities with neither don't accept it. |
| `include` | none | [Related records](#related-records) to put into each row, separated by commas, such as `?include=author`. |
| `<column>` | none | A [filter](#filters) on that column, such as `?role=admin` or `?price[lte]=50`. |

- Filters and the search combine with AND.
- Rows are ordered by the sort columns and then by primary key, so consecutive pages neither repeat nor skip rows.
- Unknown parameters and unknown sort columns return 400, so a typo can't silently return everything.
- `jsonb` columns can't be sorted.
- The search matches `%` and `_` literally. It uses `ILIKE` on every text column, and on the names of related records, which reads the whole tables. On large ones, filter on indexed columns as well, or add a [trigram index](https://www.postgresql.org/docs/current/pgtrgm.html) to the searched columns.

### Filters

A filter is named after a column. A bare value matches the column exactly, and an operator in brackets compares it another way:

```http
GET /api/books?genre=fiction&price[lt]=20&published_on[gte]=2000-01-01
```

| Operator | Keeps rows whose column | Columns | Example |
| --- | --- | --- | --- |
| `eq` | equals the value. A bare value means `eq`. | all but `jsonb` | `?role=admin` |
| `ne` | doesn't equal the value. Empty (`NULL`) values match too. | all but `jsonb` | `?role[ne]=guest` |
| `gt`, `gte`, `lt`, `lte` | is greater than, at least, less than, or at most the value | numbers and dates | `?price[gte]=10&price[lt]=20` |
| `in` | equals one of the values, separated by commas | all but `boolean` and `jsonb` | `?role[in]=admin,user` |
| `contains` | contains the text, ignoring case | text: `char`, `varchar` and `text` | `?title[contains]=dune` |
| `has` | is a [multi-select](entities.md#multi-select) list that includes every one of the options. A bare value means `has`. | multi-select | `?formats=ebook`, `?formats[has]=ebook,audiobook` |
| `null` | is empty (`NULL`), with `true`, or isn't, with `false` | nullable columns | `?published_on[null]=true` |

- Filters, and several operators on one column, combine with AND.
- An unknown column returns 400, and so does an operator the column doesn't take. The message lists the operators it does take: `Invalid input: in_print: Can't filter with "gt" here. This column's operators: eq, ne`.
- Values are converted by column type: `true` or `false` for booleans, numbers for numeric columns, and UUIDs, dates and a multi-select's options are checked.
- `in` and `has` take up to 100 values. To match values that contain commas, repeat the parameter instead: `?title[in]=Dune&title[in]=Hello, World`.
- `contains` matches `%` and `_` literally. Empty text matches every row.
- A column named `page`, `pageSize`, `sort`, `search` or `include` can't be filtered in the query string, because the list parameter of that name takes precedence.
- The API docs at `/api-docs` list a parameter for each column and operator, named as it's sent, such as `price` and `price[gte]`, so Swagger UI and generated clients can send any of them. Over [MCP](mcp.md), `describe_entities` lists each field's operators.

### Related records

A column with [`references`](entities.md#relations) holds the id of another record. `include` returns that record too, next to the column:

```sh
curl 'http://localhost:8080/api/appointments?include=doctor&sort=doctor'
```

A row then has the doctor in it:

```json
{
  "id": "0d5c2a7e-7a35-4a0c-9d0e-3f6f3c1b8a42",
  "patient_id": "c7e1a5d2-4b3f-4e8a-9c16-2d8b5f0e7a94",
  "doctor_id": "5b1f0c9a-2e8d-4c6b-8f27-9a4d7e6c1b30",
  "starts_at": "2027-01-04T09:30:00.000Z",
  "doctor": { "id": "5b1f0c9a-2e8d-4c6b-8f27-9a4d7e6c1b30", "name": "Asha Rao", "specialty": "Cardiology" }
}
```

- **What it's called:** the column without its `_id`, so `doctor` for `doctor_id`. If there's a column with that name already, `_record` is added: `created_by` includes `created_by_record`. The API docs, `/llms.txt` and `describe_entities` list the names.
- **Where it works:** in lists, in `GET /api/<table>/:id`, and in [aggregates](#aggregating) grouped by the column. Separate several names with commas, as in `?include=patient,doctor`.
- **What you get:** the record as its own endpoint returns it, or `null` when the column is empty. The records that it refers to in turn aren't included.
- **What it costs:** one more query for each table, however many rows there are.
- **Sorting:** `?sort=doctor` puts the rows in the order of the doctors' [names](entities.md#a-records-name), and `?sort=-doctor` in the opposite one. Rows without a doctor come last, or first with `-`.
- **Searching:** `?search=asha` also finds the appointments of doctors with that name, whether they're included or not.

For the other direction, filter by the column: `GET /api/appointments?doctor_id=<id>` lists a doctor's appointments.

## Aggregating

`GET /api/<table>/aggregate` answers questions such as "how many books per genre?" or "how many users signed up each month?" without fetching the rows. It takes the same [filters](#filters) and `search` as the list, groups the matching rows, and returns each group's row count and the functions you ask for:

```sh
# Books in print, per genre: how many, their total price and their average length, most common genre first
curl -g 'http://localhost:8080/api/books/aggregate?groupBy=genre&sum=price&avg=pages&in_print=true&sort=-count'

# Users created each month
curl 'http://localhost:8080/api/users/aggregate?groupBy=created_at:month'

# Users created each day, as days go in Kathmandu
curl 'http://localhost:8080/api/users/aggregate?groupBy=created_at:day&timeZone=Asia/Kathmandu'
```

```json
{
  "success": true,
  "message": "Records aggregated",
  "responseObject": {
    "groups": [
      { "group": { "genre": "fiction" }, "count": 2, "sum": { "price": 22.49 }, "avg": { "pages": 220 } },
      { "group": { "genre": "technology" }, "count": 1, "sum": { "price": 45 }, "avg": { "pages": 657 } }
    ],
    "hasMore": false
  },
  "statusCode": 200
}
```

| Parameter | Default | Does |
| --- | --- | --- |
| `groupBy` | none | Columns to group by, separated by commas, at most 3, each once. Any column but a `jsonb` one. A date column can be grouped by `year`, `quarter`, `month`, `week` or `day`, written `created_at:month`: the group's value is then the first day of the period, such as `2026-12-01`. Without `groupBy`, one group covers every matching row. |
| `sum`, `avg` | none | Numeric columns to add up or average in each group, separated by commas. |
| `min`, `max` | none | Numeric and date columns whose lowest or highest value each group reports. |
| `sort` | the grouped columns | `count`, a grouped column, or a function of a column such as `sum.price`, separated by commas, each prefixed with `-` to sort descending. Sorting by a function computes it even if you didn't ask for it. Groups are then ordered by the grouped columns. |
| `limit` | `100` | The most groups to return, up to 1000. `hasMore` is `true` when there are more. |
| `timeZone` | the database's | An IANA time zone, such as `Asia/Kathmandu`, `Europe/London` or `UTC`, in which the date periods of `timestamptz` columns begin and end. |
| `include` | none | [Related records](#related-records) that the grouped columns refer to, to put into each group, as in `?groupBy=doctor_id&include=doctor`. |
| filters and `search` | none | As in the [list](#filters). |

- Each group has `group`, the grouped columns and their values, with the included records next to them, and `count`, its number of rows. `sum`, `avg`, `min` and `max` appear when asked for, each an object of columns and values. A function of a column with no values in the group is `null`.
- Rows with an empty grouped column form a group of their own, whose value is `null`.
- Date periods follow the database's time zone, which is UTC unless you change it, or `timeZone` for a `timestamptz` column, daylight saving time included. Weeks start on Monday.
- `date` and `timestamp` columns have no time zone, so `timeZone` leaves them as they are. It doesn't change how [filters](#dates-and-times) are read either: give their times an offset, as in `created_at[gte]=2026-01-31T00:00:00%2B05:45`.
- A `timeZone` is `UTC` or a name with an area. An unknown one returns 400, and so do offsets such as `+05:45` and abbreviations such as `CET`, which Postgres reads differently. Only entities with date columns take it.
- An unknown column, a function of a column it doesn't apply to, or a period on a column that isn't a date returns 400 and says what would work: `Invalid input: sum.0: Invalid enum value. Expected 'price' | 'pages', received 'title'`.
- Entities without numeric columns don't take `sum` or `avg`, and those without numeric or date columns don't take `min` or `max`.
- A column named `groupBy`, `sum`, `avg`, `min`, `max`, `sort`, `limit`, `search`, `include` or `timeZone` can't be filtered here, because the parameter of that name takes precedence.

Over MCP, the same aggregate is the [`<table>_aggregate`](mcp.md#table_aggregate) tool.

## Exporting CSV

`GET /api/<table>/export` returns every matching row, on all pages, as a CSV file to download:

```sh
# The lighting products, the most expensive ones first
curl -o products.csv 'http://localhost:8080/api/products/export?category=lighting&sort=-price'
```

```csv
id,name,price,category,tags,in_stock,released_on,created_at,updated_at
b0b0e2e3-a4c5-4f5f-b5d2-a3b528994d24,Arc lamp,129,lighting,,true,,2026-12-26T18:26:41.061803Z,2026-12-26T18:26:41.061803Z
```

It takes the list's [filters](#filters), `search` and `sort`, and refuses the same mistakes. It has no pages, and no `include`: a column that refers to another record holds its id.

- **Any size.** The rows are read and sent 2,000 at a time, so a large table doesn't have to fit into memory. A row that changes while the file is being written can be in it as it was before or after. If the database fails halfway, the connection closes early, so the download fails instead of looking complete.
- **Values** are written so that they can be imported again: booleans as `true` and `false`, dates and times as [ISO 8601](#dates-and-times) with every digit the database has, and `jsonb` columns as JSON. An empty (`NULL`) value is an empty cell, and empty text is `""`.
- **For spreadsheets,** the file is UTF-8 with a byte order mark, so Excel shows every letter as it is. Text that a spreadsheet would run as a formula, such as `=HYPERLINK(…)`, gets an apostrophe in front. Otherwise, somebody could store a formula that runs on the computer of whoever opens the file. An import takes the apostrophe away again.

In the admin panel, **Export CSV** on a list page downloads the rows that the page's filters and search leave, in its order.

## Importing CSV

`POST /api/<table>/import` creates a record for each row of a CSV file. The file is the request's body, and its first row names the columns:

```csv
name,price,category,in_stock
Arc lamp,129,lighting,yes
Desk mat,24.5,accessories,no
```

```sh
curl -X POST http://localhost:8080/api/products/import \
  -H 'Content-Type: text/csv' --data-binary @products.csv
```

```json
{
  "success": true,
  "message": "Records imported",
  "responseObject": { "created": 2, "updated": 0 },
  "statusCode": 200
}
```

**All of the file is imported, or nothing is.** Every row follows the same [rules](entities.md#rules) as a `POST`. When something is wrong, the response lists it with its row, as a spreadsheet numbers them, and its column. It lists at most 100 problems:

```json
{
  "success": false,
  "message": "Nothing was imported. Row 2, price: Expected a number, such as 1234.5; Row 3, price: Price must be at least 0",
  "responseObject": {
    "errors": [
      { "in": "body", "path": [2, "price"], "message": "Expected a number, such as 1234.5" },
      { "in": "body", "path": [3, "price"], "message": "Price must be at least 0" }
    ]
  },
  "statusCode": 400
}
```

| Parameter | Default | Does |
| --- | --- | --- |
| `existing` | `refuse` | What to do about a row whose id a record has already. `refuse` imports nothing, and answers with a 409. `update` changes that record. Columns that the file doesn't have keep their values. |

So to change many records at once, export them, edit the file, and import it with `?existing=update`. The file has to have the id and every required column. [Defaults](entities.md#default-values) are only for the new records. A row without an id, or with one that no record has, becomes a new record.

What a file can look like:

- **Columns** can be in any order, and are named after the column, the field's key or its label, in upper or lower case. Leave out the ones that can be empty or have a [default](entities.md#default-values), and an id that Postgres generates. A name that the entity doesn't have is a 400 that suggests the closest one.
- **Separators** can be commas, semicolons or tabs. Quote cells that contain one, as `"Paperback, signed"`.
- **An empty cell** is no value (`NULL`) in a column that can be empty. In any other column with a [default](entities.md#default-values), it's the default, unless it's in quotes (`""`). In a required text column without one, it's empty text.
- **Booleans** can be `true`, `yes`, `y`, `t` or `1`, and `false`, `no`, `n`, `f` or `0`.
- **Dates and times** are [ISO 8601](#dates-and-times). Times as Postgres writes them, such as `2025-01-31 09:30:00+00`, work too.
- **`jsonb` columns** take JSON. A [multi-select](entities.md#multi-select) also takes its options separated by commas, such as `"hardcover,ebook"`.
- **Timestamps that the database sets,** such as `created_at`, are skipped, so an exported file can be imported as it is.

The file has to be UTF-8, or the encoding that the `Content-Type` names, as in `text/csv; charset=windows-1252`. It can have at most 10 MB, or what [`api.importLimit`](configuration.md#options) says. It has to be sent as `Content-Type: text/csv`: anything else gets a 415.

In the admin panel, **Import CSV** on a list page does the same, and shows the problems next to their rows.

Neither has an MCP tool. An agent that needs many rows can call these endpoints itself, and `/llms.txt` describes them.

## Creating, updating and deleting

- **`POST`** needs every column except a generated id, nullable columns and those with a [default](entities.md#default-values). Properties that aren't columns are ignored. It returns 201 and the created row, including generated values.
- **`PATCH`** takes at least one column and can't change the id. It returns 200 and the updated row.
- **`DELETE`** returns 200 with `responseObject: null`. When records refer to this one, [`onDelete`](entities.md#when-a-record-is-deleted) in their definition says whether they're deleted too, are emptied, or keep it from being deleted with a 409.

A column with [`references`](entities.md#relations) takes the id of a record that exists. Any other id is a 409.

Entities with [timestamps](entities.md#timestamps) also return `created_at` and `updated_at`. The database sets them, so request bodies can't: `POST` and `PATCH` drop them like any other unknown property.

A `date` column comes back as `YYYY-MM-DD` text, such as `"2019-09-13"`, the same calendar day whatever the server's time zone. A `timestamp` column comes back as it's stored, without an offset, such as `"2026-12-20T09:30:00"`. A `timestamptz` column comes back as an ISO 8601 date-time in UTC, such as `"2026-12-20T06:45:00.000Z"`.

Times come back with every digit that Postgres stores, up to microseconds, as in `"2026-12-20T06:45:00.123456Z"`. So a returned time finds its row again, and `created_at[gt]` with the last `created_at` you saw returns only the rows after it. JavaScript's `Date` reads such a time and drops the microseconds: keep the text to filter by it.

### Dates and times

Dates and times are ISO 8601, in request bodies, filters and MCP tools alike. Anything else gets a 400 that names the field and the format, before any query runs.

| Column type | Accepts | Examples |
| --- | --- | --- |
| `date` | `YYYY-MM-DD` | `2025-01-31` |
| `timestamp`, `timestamptz` | a date and a time, to the minute or the second with any fraction, with an optional offset (`Z`, or `+HH:MM`), or a date alone for midnight | `2025-01-31T09:30:00Z`, `2025-01-31T09:30:00.123+05:45`, `2025-01-31T09:30`, `2025-01-31` |

- Days that don't exist, such as `2024-02-30`, are refused, and so are other formats, such as `01/02/2024`, which Postgres would read as January or February depending on its `DateStyle` setting.
- A `timestamptz` without an offset is read in the database session's time zone (Postgres's `TimeZone` setting). Send `Z` or an offset to be sure.
- A `timestamp` column has no time zone, like a clock on the wall: the time you send is the time that's stored and returned, whatever the time zone of the server or the database. Postgres drops an offset you send with one, and stores `2025-01-31T09:30:00+05:45` as 09:30. For a moment in time, such as when an order was placed, use `timestamptz`.

[entities.md](entities.md#column-types) lists what each column type accepts.

## Errors

| Status | When |
| --- | --- |
| 400 | The request failed validation, has an unknown filter or sort column, isn't valid JSON, or holds a value Postgres rejects |
| 404 | No record has that id, or the route doesn't exist |
| 409 | A unique value is taken, a column refers to a record that doesn't exist, or other records refer to the one to delete |
| 413 | The JSON body is larger than 100 kB, or a CSV file larger than 10 MB |
| 415 | An [import](#importing-csv) whose `Content-Type` isn't `text/csv` |
| 429 | The client exceeded the [rate limit](#rate-limiting). Only the standalone server has one. |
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
| `path` | The property, such as `["email"]`, or `["formats", 1]` for an item of a list. In a CSV file it's the row and the column, such as `[3, "price"]`. Empty when the problem is the whole part, such as an unknown query parameter. |
| `message` | What's wrong with it |

A duplicate value returns 409 with one item for each column of the unique constraint, an id that no record has returns 409 with its column, and a value Postgres rejects returns 400 with its column, when Postgres names one. When an error isn't about particular inputs, `responseObject` is `null`.

Some other messages:

| Request | Message |
| --- | --- |
| Duplicate unique value | `Key (email)=(ada@example.com) already exists.` |
| Id that no record has | `doctor_id: No doctor has the id "9b2f7a3e-1c4d-4e5f-8a6b-7c8d9e0f1a2b"` |
| Deleting a record that others refer to | `Can't delete this doctor: appointments still refer to it. Change or delete those first.` |
| Unknown filter | `Invalid input: Unrecognized key(s) in object: 'rol'` |
| Operator the column doesn't take | `Invalid input: is_active: Can't filter with "gt" here. This column's operators: eq, ne` |
| Malformed filter value | `Invalid input: price.gte: Expected a number` |
| Date that isn't `YYYY-MM-DD` | `Invalid input: published_on: Invalid date. Use YYYY-MM-DD, such as 2025-01-31` |
| Period on a column that isn't a date | `Invalid input: groupBy.0: Only date columns can be grouped by month. Date columns: published_on, created_at, updated_at` |
| Record to include without its grouped column | `Invalid input: include.0: Can't include doctor without its column. Add doctor_id to groupBy` |
| Unknown sort column | `Invalid input: sort: Can't sort by "age". Sortable columns: id, name, role, email, is_active` |
| Page size over 100 | `Invalid input: pageSize: Too big: expected number to be <=100` |
| Malformed id | `Invalid input: id: Invalid GUID` |
| Empty `PATCH` body | `Invalid input: Provide at least one field to update` |
| Column in a CSV file that the entity doesn't have | `Nothing was imported. Row 1: There's no column "prize". Did you mean "price"?` |
| Unknown route | `Route not found: GET /api/nope` |

## Rate limiting

Only the [standalone server](configuration.md#the-standalone-server) limits requests: `adminx dev`, `adminx start` and `startServer()`. An app that mounts `adminx()` has no limit unless it adds its own in front of AdminX, such as [express-rate-limit](https://github.com/express-rate-limit/express-rate-limit).

The standalone server allows each client IP address 1000 requests a minute, counting IPv6 clients per /56 network. One limit covers every route: the API, `/mcp`, the docs and the admin panel. `server.rateLimit` changes it (`{ windowMs, limit }`) or turns it off (`false`).

Each response carries the standard headers:

| Header | Value |
| --- | --- |
| `RateLimit-Limit` | Requests allowed in the window, such as `1000` |
| `RateLimit-Remaining` | Requests left in the current window |
| `RateLimit-Reset` | Seconds until the window resets |
| `RateLimit-Policy` | The limit and the window in seconds, such as `1000;w=60` |

Over the limit, the server answers 429 with a `Retry-After` header, in seconds, and this body:

```json
{ "success": false, "message": "Too many requests, please try again later.", "responseObject": null, "statusCode": 429 }
```

## Health check

`GET /health-check` runs `SELECT 1` against the database. It returns 200 with `responseObject: { "database": "up" }`, or 503 with `{ "database": "down" }` when the database can't be reached. Use it for container health checks and load balancer probes.
