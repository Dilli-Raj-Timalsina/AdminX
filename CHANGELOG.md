# Changelog

All notable changes to AdminX are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- A `Dockerfile` for the server, a Compose profile that runs it with Postgres (`docker compose --profile app up -d --build --wait`), and a [deployment guide](docs/deployment.md). CI builds the image on pull requests, without publishing it ([#12](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/12)).
- `timeZone` on the aggregate endpoint and the `<table>_aggregate` tools: `?groupBy=created_at:day&timeZone=Asia/Kathmandu` splits days, weeks, months, quarters and years of `timestamptz` columns at that time zone's midnight. A column named `timeZone` can no longer be filtered in the aggregate's query string ([#141](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/141)).
- Integration tests that run the generated API against a real Postgres: table sync, CRUD for every column type, 400, 404 and 409 responses, filters and unknown keys. Run them with `pnpm test:integration`; CI runs them on every pull request. `pnpm test` still needs no database ([#5](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/5)).
- Browser tests of the admin panel with Playwright: creating, editing and deleting records, error toasts, the entity viewer and the docs page. Run them with `pnpm test:e2e`; CI runs them on every pull request and uploads the report when they fail ([#6](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/6)).
- Entities can be JSON files. `entities` in the config takes paths of files and folders next to definitions from code, so `entities: [products, "./entities"]` serves every JSON file in `entities/`, with no import. They have the same options and defaults as `defineEntity`, except functions. `adminx init` and `npm create adminx` list the folder, and the playground has an example, `reviews.json` ([#24](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/24)).
- `adminxjs/entity.schema.json`, the JSON Schema (2020-12) of an entity definition, for completion and errors in editors, and for tools and AI agents that write definitions ([#24](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/24)).
- `adminx mcp`, the [builder](docs/builder.md): a local MCP server that lets an AI agent add and change entities. The agent previews the files, the SQL, the API paths and the tools of its definitions, or gets every mistake in them with how to fix it, and AdminX writes the JSON files once you approve in your MCP client. It has four tools however many entities there are, and never touches the database ([#26](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/26)).
- `adminx migrate` changes a table that has rows when its definition changes: it adds and renames columns, changes their types, and makes them required, optional or unique. It shows the SQL and asks before it applies it, all of it or nothing. When only you can decide something, it says so and names the option: `--rename`, `--fill` for what existing rows get in a required column, or `--drop`, without which no column is ever deleted. `--dry-run` prints the SQL, `--out` writes it to a file for another migration tool, and `--yes` applies it without asking, for deployments and AI agents. See the [migrations guide](docs/migrations.md) ([#9](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/9)).
- Relations. A field with `dbConfig.references` holds the id of a record of another entity, or of its own, and `onDelete` says what happens when that record is deleted: `"restrict"`, `"cascade"` or `"set-null"`. The column becomes a foreign key with an index, and an id that no record has is a 409 that names the column. `adminx migrate` adds foreign keys to tables that have rows, and finds the ids that would keep it from doing so. See [Relations](docs/entities.md#relations) ([#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8)).
- `adminx pull` writes the definitions of tables that a database has already, one JSON file each, and a config if there's none. It reads primary and foreign keys, enums, lengths, unique columns, indexes, timestamps and comments, and it never changes the database. Columns that look like secrets, such as `password_hash`, are left out, and it says why it skipped a table. `--dry-run` prints the definitions instead. See [Use a database you already have](docs/existing-database.md).
- `GET /api/<table>/export` returns every record that matches the list's filters and search, in its order, as a CSV file. It reads the rows in batches, so tables of any size work, and text that a spreadsheet would run as a formula is made harmless. List pages in the admin panel have an **Export CSV** button. See [Exporting CSV](docs/api.md#exporting-csv).
- `POST /api/<table>/import` creates a record for each row of a CSV file, with the same rules as a single create: all of them, or none, with the row and column of each mistake. `?existing=update` changes the records whose id is there already, so an exported file can be edited and imported again. List pages in the admin panel have an **Import CSV** button. `api.importLimit` sets the largest file, 10 MB by default. See [Importing CSV](docs/api.md#importing-csv).
- Default values. `dbConfig.default` is what a new record gets when nobody gives the field a value, such as `"todo"` or `false`, so the field is optional on create without being `nullable`. The API, the MCP tools, CSV imports and the create form all use it, and it's in the API docs, `describe_entities` and `/llms.txt`. `adminx migrate` adds and changes it, and gives it to the rows there when the column is new, so a required one doesn't need `--fill`. `adminx pull` keeps the fixed defaults that a table has. See [Default values](docs/entities.md#default-values) ([#130](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/130)).
- `?include=author` puts related records into the rows of a list, the groups of an aggregate or a single record. `?sort=author` sorts by their names, and `search` looks in them. The MCP tools do the same, and `describe_entities` tells agents which entities refer to which ([#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8)).
- The admin panel shows related records by name instead of by id, with a link to each one's page, and its forms have a searchable list of them to choose from. Before you delete a record, it says what happens to those that refer to it. The entity viewer lists each entity's relations, and the designer's Refers To menu adds them. `display.titleFields` chooses which fields name a record ([#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8)).
- Rules that need no function: `saveOptions` takes `min` and `max` for numbers, and `minLength`, `maxLength`, `format` (`"email"` or `"url"`), `pattern` and `patternMessage` for text. The REST API, the MCP tools and the admin panel's forms apply them with the same messages, and the API docs, the MCP tool schemas and `/llms.txt` describe them ([#24](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/24)).
- `findEntityProblems`, from `adminxjs` and `adminxjs/entities`, returns every problem AdminX would refuse to start with in a list of definitions of any shape, each with its place and what to write instead. `defineEntity` and `adminx()` throw them as one `EntityDefinitionError`. `adminxjs/entities` also exports `COLUMN_INPUT_TYPES`, the inputs that suit each column type.
- The MCP server offers resources: `adminx://openapi.json`, the REST API's OpenAPI document as the docs serve it, and `adminx://entities/{table}`, each entity's whole definition as JSON. `resources/list` lists the document and one resource per entity, and table names complete ([#30](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/30)).
- Unit and component tests for the admin panel, with Vitest and Testing Library: the form schema and value conversion for every input type, how API errors become field errors, and `FormBuilder`. Run them with `pnpm --filter @adminx/admin-ui test`; `pnpm test` and `pnpm check` run them too ([#66](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/66)).
- Tests that request data never reaches SQL text: every REST endpoint and MCP tool, on an entity with a column of every type, gets hostile values, column names, operators, sort keys and groups, fixed and generated with fast-check. Each query may hold only AdminX's own SQL and the entity's quoted names, with every value bound as a parameter, and invalid names are refused before any query runs. `pnpm test` runs them without a database ([#65](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/65)).
- Each record has a page of its own in the admin panel, such as `/admin/books/<id>`, with a URL to share. It shows every field whole, with long text and indented JSON, and has Edit and Delete buttons. Rows on list pages link to it with View ([#103](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/103)).
- Dark mode for the admin panel. It follows the system's setting, and a menu in the top bar chooses System, Light or Dark, which the browser remembers. Text on every dark page has a contrast of at least 4.5:1, and light pages look as before ([#142](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/142)).
- List pages in the admin panel keep their page, page size, sort and search in the URL too, named as the API takes them. So after opening a record, the Back button and the link back to the list return to the same rows, a reload keeps them, and a link to a sorted search can be shared. A sidebar link shows the whole list again ([#143](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/143)).
- List pages in the admin panel filter by column: options, ranges of numbers and dates, yes or no, text, and empty or not. Filters combine with the search and the sort, show as chips that remove them, and stay in the page's URL, so a filtered list survives a reload and can be shared ([#102](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/102)).

### Changed

- `adminx start` and `adminx dev` now print a clear, actionable message instead of a Node stack trace when the server can't listen (`EADDRINUSE`, `EACCES`, `EADDRNOTAVAIL`, `ENOTFOUND`) ([#134](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/134)).
- **Breaking:** definitions with a list of `relations` are refused, with the `references` to write instead. AdminX never did anything with them. An empty list is still accepted. The types `IEntityRelation` and `IEntityRelationType` are gone ([#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8)).
- **Breaking:** `include` is a parameter of lists and aggregates now, so a column with that name can't be filtered in the query string ([#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8)).
- **Breaking:** date, timestamp and timestamptz values must be ISO 8601, in request bodies, filters and MCP tools: `YYYY-MM-DD` for dates, and a date with an optional time and offset for timestamps. Other formats, such as `01/02/2024`, got stored by the database's `DateStyle` setting (January 2 or February 1) and now get a 400 naming the field and the format, such as `published_on: Invalid date. Use YYYY-MM-DD, such as 2025-01-31`, before any query runs. Days that don't exist, such as `2024-02-30`, get the same 400 instead of Postgres's error. To upgrade, send ISO 8601; the admin panel already does ([#108](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/108)).
- **Breaking:** responses of the REST API and the MCP tools hold only the columns that the definition has. To get another column of the table, add a field for it.
- **Breaking:** `BIGINT` and `NUMERIC` columns, which tables made by something else can have, come back as numbers instead of text. A value with more than 15 digits is still text, because a number would change it.
- An `autoTimestamp` field can be `nullable`, and `adminx migrate` leaves a `VARCHAR(80)` column alone when its field has `maxLength: 80`. Both are for tables that something else made.
- **Breaking:** `timestamp` columns come back as they're stored, without an offset, such as `2025-01-31T09:30:00`. The API used to read them in the server's time zone and return them in UTC, so on a server that isn't in UTC, 09:30 came back as another time, and filtering by a returned value didn't find its row. The admin panel now saves, shows and filters by the time that was entered, without converting it. It used to save it in UTC, and now shows such rows in UTC, as they're stored. If those times are moments, change the column to `timestamptz` and run `adminx migrate`, which reads them as UTC. For `timestamptz` columns, see the next entry ([#127](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/127)).
- **Breaking:** `timestamptz` columns, such as `created_at`, come back with the microseconds that Postgres stores, as in `2026-12-26T17:57:23.755123Z`. The API and the MCP tools used to cut them to milliseconds, so filtering by a returned value missed its row, and `created_at[gt]` with the last value returned that row again. Times without microseconds look as before. JavaScript's `Date` reads both, but drops the microseconds, so keep the text to filter by it ([#128](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/128)).
- The README shows the whole product on one page: pictures of every part of the admin panel, both MCP servers with all their tools, the REST API with its filters, every command, column type, rule and setting, and how to run AdminX from the repository until `adminxjs` is on npm.
- Definitions are checked more strictly, so AdminX refuses to start with mistakes it used to ignore: properties it doesn't know, such as a misspelled `nulable`, values of the wrong type, inputs that can't fill their column, such as a `checkbox` for a `varchar`, options that are missing, repeated or unused, a primary key of a type that a URL can't hold, and a field that would share the `id` column AdminX adds. It lists every problem at once instead of the first one, and says how to fix each. Run `npx adminx check` after you upgrade ([#24](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/24)).
- When a table doesn't match its definition at startup, the warning says everything `adminx migrate` would change, such as types and unique columns, instead of only naming missing columns ([#9](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/9)).
- List pages show the entity's description under its name, placeholder rows instead of a spinner while the first page loads, and two empty states: "No books yet" with a button for the first record, and "No books match …" with a button that clears the search ([#20](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/20)).
- Moved to Zod 4 and `@asteasolutions/zod-to-openapi` 8, which fixes the memory exhaustion advisory GHSA-mrhx-c7xc-m3w5 in `pnpm audit --prod`. Error messages keep their wording for missing fields (`Required`), options and unknown keys; other messages, such as `Too big: expected number to be <=100`, use Zod 4's ([#7](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/7)).
- Ids are checked as any 8-4-4-4-12 hex string, as before, not only as RFC 9562 UUIDs, so rows with other ids stay reachable.
- The standalone server's rate limit counts IPv6 clients per /56 network instead of per address, so a client can't get a fresh limit by switching addresses within its own block (express-rate-limit 8). IPv4 clients are still counted per address.
- The admin panel loads each page's code when the page is first opened, instead of all of it up front. Its first script is 398 kB (126 kB gzipped) instead of 682 kB (208 kB), and opening a list page no longer downloads the entity designer or the Connect page ([#101](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/101)).

### Fixed

- `adminx check`, the start of AdminX and the builder's preview warn about a required field that's `hidden` or `readOnly` and has no `default`: the admin panel's create form leaves it out, so saving always failed. The form now shows what the API says about fields without an input, above the Save button. `findEntityWarnings`, from `adminxjs/entities`, returns the same warnings ([#131](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/131)).
- List pages in the admin panel now show an error state with a **Try again** button instead of the empty state when the first load fails, and keep the current rows on screen with a retry banner when a later request (such as paging or sorting) fails ([#129](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/129)).
- NUL characters (`U+0000`) in text fields, JSON values or keys, `search`, and text filters are now refused with a 400 naming the field (and the same message in MCP tools), instead of failing in Postgres with a 500. Postgres error codes `22021` and `22P05` are also mapped to 400 ([#126](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/126)).
- `/llms.txt` and the reference that `adminx generate docs` writes keep the backslashes in labels and help texts. One before a pipe or other punctuation, as in `a\|b`, was missing from the rendered table.
- The admin panel can open, edit and delete the records of an entity whose id has another column name, such as `{ "key": "id", "dbConfig": { "columnName": "code", … } }`. It looked for their id in a column named `id`.
- AdminX starts when a definition gains an indexed field that its table doesn't have yet, or a unique index that the rows don't allow. It used to fail at startup, or to answer every request with a 503 when mounted in an app. Now it warns about what's missing ([#9](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/9)).
- Several servers can start at the same time on an empty database. All but one could fail, because they created the same tables.
- `Could not prepare the database tables on localhost:5432/…` says why, such as a refused connection. The reason was missing for a host with more than one address, as `localhost` often has.
- Admin pages no longer stretch to fit a wide table. On the books list, for example, the New button, the Columns menu and the pagination were off the right of the screen; the table now scrolls sideways in its own box ([#20](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/20)).
- Generated names for indexes on long table names now retain a hash suffix, so distinct unique indexes don't collapse to the same PostgreSQL name and leave a uniqueness constraint unenforced.
- The admin panel's delete dialog waits for the API: it shows "Deleting…" and disables its buttons until the request ends, sends one request however often Delete is clicked, closes once the record is deleted, and stays open with the error when deleting fails. It used to close at once, and report nothing in the dialog ([#74](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/74)).
- The admin panel smooths its text in Firefox on macOS too, as Tailwind's `antialiased` does ([#76](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/76)).
- The entity designer checks a draft the way AdminX does before it copies the code: table, column and key names must be plain identifiers of at most 63 characters, keys and columns must not repeat, an `id` field needs a primary key type, and select options need a label and a unique value. Problems show under their inputs and on the tabs ([#77](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/77)).
- The designer offers only the inputs that suit a field's DB type, such as Number for an integer, and switches the input when the DB type changes. It offers every DB type, `char`, `smallint` and `timestamptz` included ([#79](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/79)).
- The designer names the copied code's constant from the singular name's words, such as `BlogPostEntity` for "Blog post", and asks for a singular name that starts with a letter, so the code always compiles ([#75](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/75)).
- `describe_entities` includes the path AdminX is mounted at in each entity's `restPath`, such as `/backoffice/api/users`, as `/llms.txt` does. It used to give `/api/users`, which doesn't exist there ([#97](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/97)).

### Security

- The API docs no longer redirect to another site. In an app that mounts AdminX on a regular expression, or under a parameter such as `/:tenant` after merging repeated slashes, a link such as `https://your-app.example//evil.example/api-docs` led to `evil.example`. Apps that mount AdminX at the root or a fixed path were not affected by such links.
- The admin panel sends a Content Security Policy and other security headers with every response, wherever AdminX is mounted: scripts only from the panel's own files, no `eval`, requests only to its own server, no framing by other sites (`frame-ancestors 'none'` and `X-Frame-Options: DENY`), plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` and a restrictive `Permissions-Policy`. `admin.contentSecurityPolicy` adds sources to its directives, or `false` turns the policy off for an app that sends its own ([#64](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/64)).
- The API docs send a Content Security Policy and the same security headers with every response, `openapi.json` included, wherever AdminX is mounted. Only the standalone server protected them before, through Helmet. `docs.contentSecurityPolicy` adds sources to the policy, or `false` turns it off ([#98](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/98)).

## [0.4.0] - 2026-12-20

AdminX is now an npm package, [`adminxjs`](https://www.npmjs.com/package/adminxjs). Install it in your project instead of cloning this repository ([#15](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/15)).

### Added

- `npm install adminxjs`, then `npx adminxjs init` and `npx adminx dev`: a REST API, API docs, an admin panel and MCP tools from the entities in `adminx.config.ts`, with no build step for TypeScript config and entity files.
- `adminx(config)` is Express middleware for Express 4 and 5, from ESM or CommonJS. Mount it in your own app at the root or under any path, put your authentication in front of it, pass your own `pg` pool, and turn off the parts you don't need. `ready()` creates the tables up front, and `close()` ends the pool AdminX opened.
- The `adminx` CLI: `init`, `dev` (restarts on file changes), `start`, `check` (validates definitions without a database), `generate openapi`, `generate docs` (a static Swagger UI site and a Markdown reference of every endpoint, field, filter and aggregate) and `generate sql`.
- `defineEntity` fills in what a definition leaves out: the table and column names in snake_case, display names, labels, input types and a generated `id` uuid primary key.
- `adminx.config.ts` options for every path, the docs' title and version, the admin panel's title, MCP's allowed hosts, the logger, error details, and the standalone server's port, CORS, rate limit and proxy setting. See [docs/configuration.md](docs/configuration.md).
- The admin panel has a dashboard with each entity's record count, a heading and a "New" button on list pages, and a **Connect an AI client** page with the commands and configuration for Claude Code, Cursor, VS Code and other MCP clients ([#29](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/29)). The sidebar shows the configured title and the AdminX version instead of a hard-coded profile ([#19](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/19)).
- `npm create adminx@latest my-app` creates a new project that uses `adminxjs`: `adminx.config.ts`, an example entity, a Docker Compose database with its `.env`, a README, and an `AGENTS.md` that tells coding agents how to add entities. It installs the dependencies with the package manager it was run with, and runs `git init`. Each version of the [create-adminx](https://www.npmjs.com/package/create-adminx) package ([source](create-adminx/)) creates a project for the `adminxjs` release with the same number. Its 0.3 versions copied this whole repository instead.
- The standalone server (`adminx dev`, `adminx start` and `startServer()`) logs each HTTP request when its response finishes: method, URL, status, response time and request id, without headers, so credentials and cookies are never logged. Each response carries an `X-Request-Id` header, which reuses the request's own `X-Request-Id` when it sends one. `server.requestLog: false` turns the log off ([#17](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/17)).

### Changed

- **Breaking:** the repository is a pnpm workspace of `packages/adminx` (the `adminxjs` package), `packages/admin-ui` (the admin panel, built into the package) and `playground/` (an example project). `backend/`, `frontend/` and `entities/` are gone. To upgrade a project built on the template, install `adminxjs`, move your definitions into files that import `IEntity` or `defineEntity` from `adminxjs`, and list them in `adminx.config.ts`.
- **Breaking:** the database is set with one `DATABASE_URL` (or `database` in the config) instead of the `DB_*` variables. `MCP_ENABLED` is replaced by `mcp: false`, and the rate limit variables by `server.rateLimit`.
- **Breaking:** the admin panel is a single-page app served by AdminX itself at `/admin`, on the API's port, instead of a separate Next.js server on port 3000. It reads the entities from the server, so functions in definitions run only on the server: `saveOptions.validate` errors appear on the form's inputs after the API answers, and `displayOptions.format` is deprecated and no longer used.
- The OpenAPI document is at `/api-docs/openapi.json`; `/api-docs/swagger.json` still works. Swagger UI is served from files in the package, with no inline scripts.
- Errors are logged through a logger you can replace (the console by default) instead of pino.
- List and aggregate filters read the query string themselves, so `price[gte]=10` works whatever query parser the host app uses.
- `api.bodyLimit` limits MCP request bodies too, instead of a fixed 100 kB, and takes a number of bytes as well as a size such as `"1mb"`.
- The MCP endpoint checks the `Host` and `Origin` headers before it waits for the database, so a refused request never starts table creation.
- A `dbConfig.indexes` entry that names a field the entity doesn't have is refused at startup and by `adminx check`, instead of failing when the tables are created.
- The guides to the library and the admin panel are in `packages/adminx/GUIDE.md` and `packages/admin-ui/README.md`, rewritten for the package.
- File names and URLs spell "definition" correctly, such as `core/table-definition.ts` ([#18](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/18)).

## [0.3.1] - 2026-12-20

### Fixed

- In the MCP list and aggregate tools' `where`, a bare `null` matches NULL in JSON (`jsonb`) columns again, as it did in 0.2, such as `{ "details": null }`. 0.3.0 refused it, and needed `{ "details": { "null": true } }`, which still works.

## [0.3.0] - 2026-12-20

### Added

- Guides to the backend and the admin panel, in `backend/README.md` and `frontend/README.md`: how each app works, file by file, and how to extend it.
- List filters take operators: `?price[gte]=10&price[lt]=20`, `?role[in]=admin,user`, `?title[contains]=dune`, `?published_on[null]=true`, and `?formats[has]=ebook` for multi-selects. A bare value still matches exactly, and means `has` for a multi-select. The MCP `<table>_list` tools take the same operators in `where`, such as `{ "price": { "gte": 10 } }`, and `describe_entities` lists each field's operators. An operator a column doesn't take returns 400 with the ones it does ([#36](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/36)).
- Each entity gets an aggregate endpoint, `GET /api/<table>/aggregate`, and an MCP tool, `<table>_aggregate`: row counts, and sums, averages, minimums and maximums of columns, grouped by up to 3 columns or by a date's year, quarter, month, week or day, with the list's filters, sorting and a limit. Agents can answer "how many" and "how much" without listing rows ([#42](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/42)).
- `/llms.txt` summarizes the API in markdown for language models: how responses, filters and aggregates work, links to the OpenAPI document and the MCP endpoint, and each entity's fields, filter operators and tools ([#28](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/28)).
- Each operation in the OpenAPI document has an `operationId`, the name of the matching MCP tool, such as `users_list`. Clients generated from the document name their methods after it, so regenerating a client renames its methods.

### Changed

- **Breaking:** in the MCP list tools' `where`, JSON (`jsonb`) columns are no longer compared with `=`. A multi-select takes a list of options and matches rows that have all of them, and a nullable JSON column matches NULL with `{ "null": true }` instead of `null`. Other JSON columns can't be filtered by value. The REST API never filtered JSON columns, so it isn't affected.
- The API docs list a query parameter for each column filter operator, such as `price[gte]` and `role[in]`, and document numeric filters as numbers. In the MCP list tools' input schemas, each `where` column is an object of operators, and a bare value stands for `eq`, or `has` for a multi-select.

## [0.2.0] - 2026-12-20

### Added

- `dbConfig.timestamps: true` adds `created_at` and `updated_at` columns. The database fills them in, every update refreshes `updated_at`, and responses include them, but clients can't set them ([#4](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/4)). Fields can also use `dbConfig.autoTimestamp` directly.
- List endpoints paginate, sort and search on the server: `?page=2&pageSize=50&sort=-created_at,name&search=ada`. Pages hold 25 rows by default and at most 100, and unknown sort columns return 400. The MCP `<table>_list` tools take `sort` and `search` arguments too ([#3](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/3)).
- The admin panel's tables load one page at a time from the API and sort and search there, so they work on tables of any size. They get a search box, sort direction arrows and page sizes up to 100.
- The admin panel's create form and edit dialog have an input for every field type: numbers, dates and date-times, JSON, UUIDs and multi-selects, as well as text, textareas, checkboxes and selects. They check each value against the entity's rules, including `saveOptions.validate`, before sending it, and show the API's message about an input, such as a duplicate value, on that input ([#10](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/10)).
- `multi-select` fields store any number of their `selectOptions` values as a JSON array in a `jsonb` column. The REST API, the OpenAPI document and the MCP tools take them as arrays of the listed values.
- 400 and 409 responses list the inputs at fault in `responseObject.errors`, each with the request part, the property and a message.
- A `books` example entity that uses every kind of field.

### Changed

- **Breaking:** `GET /api/<table>` returns one page of rows instead of all of them, and its `responseObject` changes from an array of rows to `{ rows, total, page, pageSize }`. To upgrade, read the rows from `responseObject.rows`, and request further pages with `page`. The query parameters `page`, `pageSize`, `sort` and `search` no longer filter columns with those names ([#3](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/3)).
- Entities are defined once, in the new `entities/` workspace package, and the API and the admin panel both import them, so adding an entity takes two edits instead of four ([#2](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/2)). To upgrade, move your definitions from `backend/src/api/crud/entity/` into `entities/`, import `IEntity` from `./types`, register them in `entities/index.ts`, and delete the admin panel's copies in `frontend/lib/store/`.
- Admin tables show dates and times in the reader's locale, and the labels of select and multi-select values instead of the stored values.
- The admin panel's edit dialog sends only the fields that changed.
- The backend refuses to start if a `multi-select` field's column isn't `jsonb` or it has no `selectOptions`.

### Fixed

- `date` columns are returned as `YYYY-MM-DD` text. They were returned as midnight in the server's time zone, which is the previous day in UTC when the server is ahead of UTC.
- `saveOptions.validate` and `saveOptions.transform` get `jsonb` values as parsed JSON instead of JSON text.
- Double-clicking Save in an admin form no longer saves twice.

## [0.1.0] - 2026-12-20

### Security

- Request body and query string keys are no longer interpolated into SQL. Routes pass only validated data to the service, table and column names come from entity definitions, and values are always bound as parameters.
- The backend no longer trusts `X-Forwarded-For` from any client, so the rate limit can't be bypassed by spoofing it.
- The admin panel moves from Next.js 14 to 16.5, which resolves the 26 advisories reported against Next.js 14, three of them critical ([#1](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/1)).

### Added

- An MCP endpoint at `/mcp` for AI agents. Every entity gets `list`, `get`, `create`, `update` and `delete` tools, validated with the same schemas as the REST API, plus a `describe_entities` tool. It speaks the 2026-07-28 protocol, serves clients on the 2025 protocol, and answers only to the hosts in `MCP_ALLOWED_HOSTS`. Set `MCP_ENABLED=false` to turn it off.
- Field labels, help text and value formats in the OpenAPI document's schemas.
- `AGENTS.md` and `CLAUDE.md`, which describe the repository for AI coding agents, and a Claude Code skill, `/add-entity`, that adds an entity end to end.
- Tables, primary keys, constraints and indexes are created from entity definitions at startup, and definitions are checked at boot.
- uuid and integer primary keys are generated by Postgres, so clients no longer send ids.
- Zod validation that follows each column's type and the entity's `saveOptions`.
- JSON responses for unknown routes and unhandled errors, and a health check that reports the database's status.
- A read-only entity viewer in the admin panel.
- A pnpm workspace with root scripts (`pnpm dev`, `pnpm check`, `pnpm db:up` and more), a Docker Compose database, and CI for lint, typecheck, tests and builds.
- Unit tests for SQL generation, schemas and the CRUD service.
- Documentation, a contributing guide, a code of conduct, a security policy, and issue and pull request templates.

### Changed

- The admin panel runs on Next.js 16 and React 19, builds with Turbopack, and lints with the ESLint 10 CLI and a flat config, since Next.js 16 removed `next lint`.
- `POST` returns `201` with the created row.
- Database errors map to HTTP statuses: 404 for missing rows, 409 for unique violations, 400 for invalid values.
- `CORS_ORIGIN` is honoured instead of allowing every origin.
- `backend/.env.development` is now `backend/.env.example`.

### Fixed

- Listing records on a fresh database failed with "Table not found".
- The rate-limit window was 900 times longer than configured.
- Deleting a row in the admin panel deleted the last row instead.
- The edit dialog didn't refresh the list after saving.
- Unchecked checkboxes were left out of create requests, so the API rejected them.
- Boolean filters on list endpoints returned 400.
- The entity management page failed to build.
- API docs said "a" before names that start with a vowel, such as "Create a Insight".

[Unreleased]: https://github.com/Dilli-Raj-Timalsina/AdminX/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/Dilli-Raj-Timalsina/AdminX/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/Dilli-Raj-Timalsina/AdminX/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/Dilli-Raj-Timalsina/AdminX/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Dilli-Raj-Timalsina/AdminX/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Dilli-Raj-Timalsina/AdminX/releases/tag/v0.1.0
