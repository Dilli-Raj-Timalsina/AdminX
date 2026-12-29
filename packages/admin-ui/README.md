# @adminx/admin-ui: the admin panel

The AdminX admin panel: a single-page app built with Vite and React 19. It gives every entity a create form, and a table with search, sorting, pagination, editing and deleting. It also has a dashboard with record counts, a viewer and a designer for entity definitions, and a page that connects AI clients to the MCP endpoint.

This package is private: it isn't published on its own. Its build is copied into the published [`adminxjs`](../adminx/) package, which serves it at the admin path (`/admin` by default) and describes the entities to it in `config.json`. The panel calls the REST API from the browser, on the same origin.

This guide explains how the admin panel works and how to change it. The [library guide](../adminx/GUIDE.md) covers the server side, and [Architecture](../../docs/architecture.md) shows how the parts fit together.

- [Run it](#run-it)
- [Pages](#pages)
- [Source layout](#source-layout)
- [How data flows](#how-data-flows)
- [Routing under a base path](#routing-under-a-base-path)
- [The dashboard](#the-dashboard)
- [The list page](#the-list-page)
- [The record page](#the-record-page)
- [Forms](#forms)
- [The entity viewer and designer](#the-entity-viewer-and-designer)
- [Connect an AI client](#connect-an-ai-client)
- [Styling and components](#styling-and-components)
- [Configuration](#configuration)
- [How the build reaches adminxjs](#how-the-build-reaches-adminxjs)
- [Linting and types](#linting-and-types)
- [Extending the admin panel](#extending-the-admin-panel)
- [Testing your changes](#testing-your-changes)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)

## Run it

The panel needs the API. After the setup in [Develop AdminX](../../README.md#develop-adminx), run both from the repository root:

```sh
pnpm dev   # the playground API on http://localhost:8080 and the panel's dev server on http://localhost:3000
```

Then open http://localhost:3000/admin/. Keep the final slash: the dev server serves the app under `/admin/`, and answers `/admin` with a 404 page that links to `/admin/`. http://localhost:3000 redirects there.

The dev server updates the page as you edit `src/`. It proxies `/admin/config.json`, `/api`, `/api-docs`, `/mcp` and `/health-check` to the API, so the panel works as it does when the API serves it. From the root, `pnpm dev:api` and `pnpm dev:admin` start one of the two.

While `pnpm dev` runs, http://localhost:8080/admin works too, but it serves the last build in `dist/`, not your edits. Without a build, it shows a page that says the panel hasn't been built.

Run these scripts from `packages/admin-ui/`, or from the root with `pnpm --filter @adminx/admin-ui <script>`:

| Command | Does |
| --- | --- |
| `pnpm dev` | Start the Vite dev server on port 3000, at `/admin/` |
| `pnpm build` | Build into `dist/`, which the `adminxjs` build copies |
| `pnpm preview` | Serve the build at http://localhost:4173/admin/, with the same proxy. It doesn't add the `<base>` tag that the server adds, so start at `/admin/`: reloading a deeper page breaks it. |
| `pnpm lint` | Check `src/` and `vite.config.ts` with Biome |
| `pnpm lint:fix` | Apply Biome's formatting and lint fixes |
| `pnpm typecheck` | Type-check with TypeScript |
| `pnpm test` | Run the unit and component tests once, with Vitest |
| `pnpm test:watch` | Run them again whenever you save |

## Pages

| Path | File | Shows |
| --- | --- | --- |
| `/` | `src/pages/dashboard-page.tsx` | The dashboard: a card for each entity with its record count, and links to the API docs, the Connect page and the entity viewer |
| `/<table>/list` | `src/pages/list-page.tsx` | An entity's records, with search, filters, sorting, pages, column choice, editing and deleting, and CSV export and import |
| `/<table>/create` | `src/pages/create-page.tsx` | The form for a new record |
| `/<table>/<id>` | `src/pages/record-page.tsx` | One record, whole, with a URL to share |
| `/entities` | `src/pages/entities-page.tsx` | The entity viewer: every entity's definition |
| `/designer` | `src/pages/designer-page.tsx` | The entity designer, which drafts a new definition |
| `/connect` | `src/pages/connect-page.tsx` | How to connect an AI client to the MCP endpoint |
| anything else | `src/app.tsx` | "There's no page here." |

Paths are relative to the admin path: with the defaults, the list of users is at `/admin/users/list`. `<table>` is the entity's table name (`dbConfig.tableName`), the same name as in the API's `/api/<table>`. A name that isn't one of the entities shows "Unknown entity".

[`src/app.tsx`](src/app.tsx) declares the routes with [wouter](https://github.com/molefrog/wouter). It loads each page with `React.lazy`, so each page is a chunk of its own that the browser fetches when the page is first opened, and shows placeholder bars meanwhile. [`Layout`](src/components/layout.tsx) puts the sidebar around every page, and a bar above it with the button that hides the sidebar and the [theme](#styling-and-components) menu. The sidebar, [`src/components/app-sidebar.tsx`](src/components/app-sidebar.tsx), links to the dashboard, to each entity's list and create pages, and to the developer pages. It leaves out Connect an AI client and API docs when the server turns them off, and shows the AdminX version at the bottom.

## Source layout

```text
index.html                         the page: a root element and the script; the server adds a <base> tag
public/favicon.ico                 the tab icon, copied into the build
src/
  main.tsx                         loads config.json, then renders the app, or an error if that fails
  app.tsx                          the routes, each page loaded lazily, under the base path, inside the layout and the config context
  globals.css                      Tailwind layers, the theme's CSS variables and the font
  pages/
    dashboard-page.tsx             the dashboard
    list-page.tsx                  the list page, for any entity
    create-page.tsx                the create page, for any entity
    record-page.tsx                one record's page, for any entity
    entities-page.tsx              the entity viewer
    designer-page.tsx              the entity designer
    connect-page.tsx               Connect an AI client
  components/
    layout.tsx                     the sidebar and its toggle, around every page
    app-sidebar.tsx                the sidebar, built from config.json
    edit-dialog.tsx                the edit form, in a dialog
    delete-confirmation-dialog.tsx asks before deleting
    unsaved-changes.tsx            asks before a form's changes are thrown away
    theme-menu.tsx                 the menu for light and dark, in the top bar
    import-dialog.tsx              imports a CSV file, and shows what to correct in it
    admin/form/form-builder.tsx    the create or edit form for any entity
    admin/form/field-input.tsx     the input for each field type
    admin/form/record-select.tsx   the record picker, for fields that refer to another entity
    admin/datas/data-table.tsx     the table: pages, sorting, the search box and the column menu
    admin/datas/columns.tsx        an entity's columns, and what's in their cells
    admin/datas/record-link.tsx    a related record's name, which links to its page
    admin/datas/filters.tsx        the column filters above the table
    admin/datas/table-features.ts  the parts of TanStack Table the tables use, and their types
    ui/                            shadcn/ui components
  lib/
    config.ts                      loads config.json, and useConfig() and useEntity() to read it
    api.ts                         the API client: fetch calls that resolve to an ActionResult
    entity-form.ts                 a form's starting values and its Zod schema, from an entity's fields
    list-state.ts                  a list's page, sort, search and filters as the URL holds them
    format-value.ts                how a stored value is shown, such as a date in the reader's locale
    records.ts                     a record's id and name, and how to look for one in a list
    leave-guard.ts                 asks before a page with unsaved changes is left
    entity-draft.ts                the designer's draft, its checks, and the code it copies
    theme.ts                       light, dark or the system's setting, and useTheme() to read it
    utils.ts                       cn(), which merges class names, and the paths of record pages
  hooks/
    use-list-state.ts              reads a list's state from the URL, and changes it there
    use-mobile.tsx                 whether the window is narrower than 768 pixels, for the sidebar
```

The configuration files alongside are:

- `vite.config.ts`: the dev server (port 3000, the API proxy and a plugin that adds the `<base>` tag), the build (relative links, into `dist/`), and two import aliases: `@/` for `src/`, and `adminxjs/entities` for [`../adminx/src/entities/index.ts`](../adminx/src/entities/index.ts)
- `tsconfig.json`, with the same two aliases
- `biome.json`
- `tailwind.config.ts` and `postcss.config.mjs`
- `components.json`, for shadcn/ui

The entity types, and rules the server also uses such as `isSortable`, `searchesOf` and `referencesOf`, come from `adminxjs/entities`. The alias compiles them from the library's source, which doesn't depend on Node.js, so the panel always matches the server it's built with. The package doesn't list `adminxjs` as a dependency.

## How data flows

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as AdminX server
  B->>S: GET /admin/books/list
  S-->>B: index.html, with a base tag for /admin/
  B->>S: GET /admin/config.json
  S-->>B: { title, version, paths, entities }
  B->>B: render the page for books
  B->>S: GET /api/books?page=1&pageSize=25 (lib/api.ts)
  S-->>B: { success, message, responseObject, statusCode }
  B->>B: render the rows, or show the error
```

- **Starting:** [`main.tsx`](src/main.tsx) calls `loadConfig()` from [`lib/config.ts`](src/lib/config.ts), which fetches `config.json` once. If that fails, the page says "The admin panel couldn't start" and gives the reason. Otherwise it sets the tab's title and renders `App`, which provides the configuration through `ConfigContext`.
- **Pages** read it with `useConfig()`, and find the entity named in the URL with `useEntity(table)`. Code outside components, such as `lib/api.ts`, uses `getConfig()`.
- **Requests:** [`lib/api.ts`](src/lib/api.ts) calls the API with `fetch`, at `config.paths.api`. The API is on the same origin as the panel, so CORS doesn't apply, and the browser sends your app's cookies with each request.
- **Results:** every function in `lib/api.ts` except `countEntities` resolves to an `ActionResult` and never throws.
  - On success it's `{ data, status }`, where `data` is the API's response.
  - On failure it's `{ error, status, fieldErrors }`. `error` is the API's message, or `The API answered <status> <text>` when the response has none. When the request doesn't reach a server, `status` is 0 and `error` is the browser's message, such as `Failed to fetch`.
  - `fieldErrors` maps each body column named in `responseObject.errors` to its first message.
- **Errors** appear as toasts. Forms also show each message in `fieldErrors` under its input.

| Function | Request |
| --- | --- |
| `getAllEntities(table, { page, pageSize, sort?, search?, include?, filters? })` | `GET /api/<table>`, with those query parameters |
| `getEntity(id, table, include?)` | `GET /api/<table>/<id>`, with the related records that `include` names |
| `countEntities(table)` | `GET /api/<table>?page=1&pageSize=1`. It resolves to the response's `total`, or `undefined` when the request fails. |
| `importEntities(table, file, { update })` | `POST /api/<table>/import`, with the file as the body. The result also has `problems`: each with its row, its column and a message. |
| `createEntity(table, data)` | `POST /api/<table>` |
| `editEntity(id, table, changes)` | `PATCH /api/<table>/<id>` |
| `deleteEntity(id, table)` | `DELETE /api/<table>/<id>` |

`/api` stands for `config.paths.api`, which includes the path AdminX is mounted at. `exportUrl(apiPath, table, { sort, search, filters })` is the address of an export, for a link.

## Routing under a base path

The panel works under any path, because an app can mount AdminX anywhere ([Mounting in an Express app](../../docs/configuration.md#mounting-in-an-express-app)) and choose the admin path (`admin.path`). With `app.use("/internal", adminx(config))`, the panel is at `/internal/admin` and the API at `/internal/api`. Nothing in the panel names those paths:

1. The server answers every page under the admin path with `index.html`, adding `<base href="/internal/admin/">`: the mount path and the admin path, with a final slash. [`createAdminRouter`](../adminx/src/http/admin-ui.ts) does this.
2. The build's links are relative (`./assets/…`, `favicon.ico`), and `loadConfig()` fetches `config.json` relative to the base, so they work from any page, such as `/internal/admin/books/list`.
3. `App` reads the base path from `document.baseURI` and passes it to wouter's `<Router base>`. Routes, `<Link href>`, `useLocation()` and `navigate()` use paths relative to it, such as `/books/list`.
4. Links outside the panel and API requests use `config.paths`, which the server works out from the request, mount path included.

In new code, never write `/admin` or `/api`. Use wouter's `Link` and `navigate()` for the panel's pages, and `config.paths` for the rest.

In development, Vite serves the app at `/admin/`, and the `adminx-dev-base` plugin in `vite.config.ts` adds the `<base href="/admin/">` tag that the server adds in production.

## The dashboard

[`dashboard-page.tsx`](src/pages/dashboard-page.tsx) shows the title, and a card for each entity with:

- its plural name and record count: "…" while the count loads, and "—" if the API couldn't give it
- its description, or its number of fields and its table
- its API path
- Browse and New buttons, to its list and create pages

`countEntities` gets each count by asking for the first page with one row and reading `total`. It sends one request per entity, all at once.

Below the cards are links to the API docs (in a new tab), to Connect an AI client, and to the entity viewer. The first two appear only when the server serves docs and MCP. With no entities, the dashboard says to add one to `adminx.config.ts` or sketch one in the designer.

## The list page

[`list-page.tsx`](src/pages/list-page.tsx) renders `EntityList`, under a header with the entity's plural name, its `display.description`, and buttons to import a CSV file, to export one, and for a new record. It's keyed by the table name, so switching entities starts fresh on the first page.

- **State:** the page and page size (25 rows by default), the sort, the search and the column filters are in the page's URL, named and written as the API takes them, such as `?page=3&sort=-created_at&search=ada`. So a reload, a shared link and the browser's Back button show the same rows. [`useListState`](src/hooks/use-list-state.ts) reads them from there and changes them there. A change replaces the history entry, so Back leaves the list instead of undoing it. [`readListState`](src/lib/list-state.ts) leaves out what the list can't show, such as a column that can't be sorted, so a link that's broken or cut short still shows a list. The rest, such as the text in the search box, is React state.
- **Requests:** the state becomes the list endpoint's parameters: `page`, `pageSize`, `sort` (such as `-created_at,name`), `search` and the [filters](../../docs/api.md#filters), such as `price[lte]=20`. `include` asks for the [related records](../../docs/api.md#related-records) of every column that refers to another entity. When the parameters change, the page calls `getAllEntities`.
  - A response to an older request is ignored, so fast clicking or typing never shows the wrong rows.
  - The first load shows the header and placeholder rows. While a later page loads, the current rows stay on screen, dimmed.
- **Search** runs once typing has paused for 300 ms, and goes back to the first page, as a new sort does.
- **Filters:** [`FilterBar`](src/components/admin/datas/filters.tsx) has a control for each column that `filterOperators` from `adminxjs/entities` says can be filtered: checkboxes for options, a range for numbers and dates, yes or no for booleans, text to look for, and empty or not for nullable columns. A box applies on Enter or when it loses focus, and a change goes back to the first page. Active filters show as chips that remove them.
- **Empty states:** an entity with no records says so, with a button for the first one. Filters that match nothing say so, with a button that clears them, and a search that matches nothing names the search, with a button that clears it. Each is keyed to the request that ran, not the text being typed.
- **Past the last page:** if a page comes back empty while earlier pages have rows, as after deleting the last record on the last page, the table shows the last page instead.
- **Deleting** asks first, in a dialog with the [record's name](../../docs/entities.md#a-records-name). When other entities refer to this one, the dialog also says what happens to their records (`describeDeletion` from `adminxjs/entities`). Its Delete button sends one request and reads "Deleting…" until the API answers; the buttons are disabled meanwhile, and Escape doesn't close the dialog. It closes once the record is deleted. If the API refuses, an error toast shows and the dialog stays open, so you can try again or cancel.
- **Export CSV** is a link to the [export](../../docs/api.md#exporting-csv) with the page's filters, search and sort, so the browser downloads the file itself and the page never holds it.
- **Import CSV** opens [`ImportDialog`](src/components/import-dialog.tsx), which sends a file to the [import](../../docs/api.md#importing-csv). It names the columns that the file needs. When the API refuses the file, the dialog stays open and lists each problem with its row and column.
- **Reloading:** after an edit, a delete or an import, the reload counter changes, and the page loads again.

[`DataTable`](src/components/admin/datas/data-table.tsx) is a [TanStack Table](https://tanstack.com/table) 9 in manual mode. [`table-features.ts`](src/components/admin/datas/table-features.ts) registers the features it uses: pages, sorting and hiding columns. Register another there before you use its options or methods. It shows the rows it's given, and reports page, page size and sort changes to the list page. It offers:

- page sizes of 10, 25, 50 and 100, and a count such as "1–25 of 120"
- sorting by up to five columns; shift-click adds a column to the sort
- a search box, for entities with text columns or related records that have a name. Its tooltip names the columns it looks in.
- a menu to hide and show columns

[`generateColumns`](src/components/admin/datas/columns.tsx) makes a column for each field, plus an Actions column with a link to the record's page, and Edit and Delete buttons. A column's header sorts only when the API can sort by it (`isSortable` from `adminxjs/entities`). A column that refers to a record shows the record's name as a link to its page ([`RecordLink`](src/components/admin/datas/record-link.tsx)), and sorts by the name, when it has one. [`formatValue`](src/lib/format-value.ts) shows other values like this:

| Value | Shown as |
| --- | --- |
| a field that refers to a record | the record's name, or a few of its values when nothing names it (`labelOf` in [`records.ts`](src/lib/records.ts)) |
| `select` field | the option's label |
| `multi-select` field | the options' labels, separated by commas |
| `date` column | the day in the reader's locale, such as Sep 13, 2019. It's a calendar day, so it's read in UTC. |
| `timestamp` column | the date and time in the reader's locale, as they're stored. They have no time zone, so nothing is converted. |
| `timestamptz` column | the date and time in the reader's locale and time zone |
| `true`, `false` | `true`, `false` |
| object or array | JSON |
| `null` | nothing |

## The record page

[`record-page.tsx`](src/pages/record-page.tsx) shows one record at `/<table>/<id>`, so it can be bookmarked, reloaded and sent to someone. The list's View links lead to it, and so do the names of related records, here and in lists. A View link also says how the list was, in the history entry's state, so that the page's link back returns to the same rows.

- **Values** are shown as the list shows them, but whole: text keeps its line breaks, JSON is indented, and an empty value is a dash. The heading is the [record's name](../../docs/entities.md#a-records-name), or the entity's when its records have none.
- **Edit** opens the same dialog as the list, and loads the record again once it's saved. **Delete** asks first and says what happens to the records that refer to this one, as the list does, and then returns to the list.
- **A record that doesn't exist**, or an id its column can't hold, shows "not found" with a link to the list. Any other error shows its message and a button to try again.
- **Ids** can be any text, so build links with `recordHref(table, id)` from [`utils.ts`](src/lib/utils.ts), which encodes them. A record whose id is `list` or `create` has no page, since those paths are the entity's own.

## Forms

The create page and the edit dialog both render [`FormBuilder`](src/components/admin/form/form-builder.tsx), which builds the form from the entity's fields with [react-hook-form](https://react-hook-form.com) and Zod:

1. [`initialFormValues`](src/lib/entity-form.ts) gives each input its starting value: the field's `default` or an empty one for a new record, or the record's own values when editing.
2. [`FieldInput`](src/components/admin/form/field-input.tsx) renders the input for each field's `inputOptions.type`.
3. On submit, the schema from `buildFormSchema(entity)` checks every value and converts it to what the API takes. The Zod resolver hands the converted values to the form.
4. An edit sends only the fields that changed. If nothing changed, the dialog says so and closes without a request.
5. `onSubmit` returns the `ActionResult` from `lib/api.ts`. Each message in its `fieldErrors` appears under its input, and the first of those inputs gets focus.
6. After a create, the page goes to the entity's list. After an edit, the dialog closes and the list, or the record's page, loads again.

The Save button stays disabled from the click until the save finishes, so a double click can't save twice.

While a form has changes that aren't saved, [`useUnsavedChanges`](src/components/unsaved-changes.tsx) asks before they're thrown away: when the edit dialog would close, and when a link or the Back button would leave the page. A reload or a closed tab gets the browser's own question. [`leave-guard.ts`](src/lib/leave-guard.ts) watches for these. It needs the browser's Navigation API to notice the Back button; without it, Back leaves at once.

A field with `inputOptions.hidden` never appears. A field with `inputOptions.readOnly` is left out of the create form, and appears disabled in the edit dialog. Neither is ever sent. When the server resolves the entities, it makes a generated id read-only unless the definition says otherwise, and the `created_at` and `updated_at` fields that `dbConfig.timestamps` adds are always read-only.

### Inputs

| `inputOptions.type` | Input | Sends |
| --- | --- | --- |
| `text` | a text box, limited to the column's length (1 character for `char`, 255 for `varchar`) | the text, trimmed if the field sets `saveOptions.trim` |
| `textarea` | a multi-line text box | the text, trimmed as for `text` |
| `number` | a number box. For `smallint` and `integer` it takes whole numbers in the column's range | a number |
| `checkbox` | a checkbox, with its label after it | `true` or `false` |
| `select` | a menu of the `selectOptions`, plus "None" when the column is nullable | the chosen value, or `null` for None |
| `select`, on a field with `references` | the [record picker](#the-record-picker) | the chosen record's id, or `null` for None |
| `multi-select` | a checkbox for each option | the list of chosen values |
| `date` | a date picker for a `date` column, and a date and time picker for `timestamp` and `timestamptz` | `YYYY-MM-DD` for a `date`. The date and time as entered for a `timestamp`, and converted from the browser's time zone to UTC for a `timestamptz`, both as ISO 8601. |
| `json` | a monospaced text box | the parsed JSON |
| `uuid` | a monospaced text box | the UUID |

A definition that leaves out `inputOptions.type` gets one from its column type, or a select when it has `selectOptions` or `references` ([Entity definitions](../../docs/entities.md)). The panel receives the resolved type.

### The record picker

[`RecordSelect`](src/components/admin/form/record-select.tsx) chooses a record of the entity that a field [refers to](../../docs/entities.md#relations). It shows the chosen record's name, and opens a list of records with a search box above it.

- **The records** come from the list endpoint, 20 at a time and in the order of their names, or the latest first when nothing names them. "Show more" loads the next 20, as the down arrow does at the end of the list. So it works the same with ten records or a million.
- **The search** is the API's own. It runs once typing has paused for 300 ms, and also finds records by the names of those they refer to, such as books by their author. An entity with nothing to search in has no search box.
- **Each option** shows the record's name, and below it up to three other values that tell it from others with the same name. Unique values come first. An entity without a name shows only such values.
- **The chosen record's name** comes with the row in the edit dialog, because the list page includes related records. Otherwise the picker reads the record with `getEntity`. Until it has it, and when it can't, it shows the id.
- **The keyboard** stays in the search box: the arrow keys move through the list, Enter chooses, and Escape closes the list but not the dialog around it. It follows the [combobox pattern](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/), so screen readers hear the options and how many there are.

With `inputOptions.type` set to `uuid`, or to `number` or `text` for other kinds of ids, the form has a plain input for the id instead.

### What the form checks

The form checks values before sending them, with the same rules as the API, so mistakes show up at once and next to the right input:

- **Empty inputs:** a `required` text field or textarea can't be empty. Otherwise, an empty input sends `null` when its column is nullable. When the column isn't nullable:
  - an empty text field sends empty text
  - an empty select shows "Choose an option", and an empty record picker "*Label* is required"
  - any other empty input shows "*Label* is required"

  A checkbox always sends `true` or `false`, and a multi-select sends a list, which may be empty.
- **Numbers:** the value must be a number. For `smallint` and `integer` columns it must also be a whole number in the column's range.
- **Text:** the value must fit the column's length.
- **JSON and UUIDs:** JSON must parse, and a UUID must have the usual 8-4-4-4-12 form.
- **Options:** selects and multi-selects take only listed options. A `required` multi-select needs at least one.
- **The definition's rules:** `min`, `max`, `minLength`, `maxLength`, `pattern` and `format` in `saveOptions` apply here with the API's own function, `brokenRules`, and so with its messages.
- **The definition's functions:** `saveOptions.validate` and `saveOptions.transform` aren't in `config.json`, so they don't run in the browser. The API runs them on every save, and a message from `validate` appears under its input after you save.

The API checks everything again. The form's checks are there for faster and clearer messages, not for safety.

## The entity viewer and designer

- **The viewer** (`/entities`) shows each entity in a tab: its key, table, API path and description, its fields with their column, types and flags, and its relations: what its fields refer to, what refers to it, and what deleting a record does. The names of the other entities open their tabs. It shows the definition as code, with the `IEntity` import, and copies it. The code is the resolved entity from `config.json`, so it includes what the server filled in, such as column names, labels, the id field and the timestamp fields. Functions such as `saveOptions.validate` aren't in it.
- **The designer** (`/designer`) drafts a new definition in the browser: basic details, then fields with their database and input options. Its Refers To menu makes a field hold the id of a record of another entity, or of the draft itself. That sets the column type to the id's, and adds a menu for what happens when the other record is deleted. The designer checks the draft, previews it, and copies it as code that calls `defineEntity` from `adminxjs`. The Input Type menu offers only the inputs that suit the field's DB type (`COLUMN_INPUT_TYPES`), and changing the DB type switches the input to one that does. The Default input takes text, which [`cleanDraft`](src/lib/entity-draft.ts) turns into a value of the column's type: a number, `true` or `false`, or JSON for a `jsonb` column. Before it copies, [`checkDraft`](src/lib/entity-draft.ts) runs `findEntityProblems`, the [checks](../../docs/entities.md#checks) AdminX runs when it starts, on the draft, and puts each problem on the input it's about. Problems show in red under their inputs and as counts on the tabs, and update as you type. The code's constant is named from the singular name's words, such as `BlogPostEntity` for "Blog post", so the singular name must start with a letter. It doesn't save anything. Save the code in a file, and add the entity to the `entities` array of `adminx.config.ts`; in this repository, that's [`playground/adminx.config.ts`](../../playground/adminx.config.ts). Saving from the designer is planned ([#11](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/11)).

## Connect an AI client

[`connect-page.tsx`](src/pages/connect-page.tsx) shows the MCP endpoint's full URL, made from the page's origin and `config.paths.mcp`, and ready-to-copy settings for:

- Claude Code: `claude mcp add --transport http <name> <url>`
- Cursor, VS Code and other clients, as JSON for their MCP configuration
- clients that only start local servers, through `mcp-remote`

`<name>` is the title in kebab case, such as `adminx-playground`. The page also lists the tools, `describe_entities` and each entity's `<table>_list`, `_aggregate`, `_get`, `_create`, `_update` and `_delete`, and warns that the endpoint has no authentication of its own. When the server turns MCP off, the page says so instead. [MCP server](../../docs/mcp.md) documents the endpoint and its tools.

## Styling and components

- **Styles:** Tailwind CSS 3, configured in `tailwind.config.ts`. The theme's colors are CSS variables in `src/globals.css`, which also sets the system font.
- **Components:** `src/components/ui/` holds [shadcn/ui](https://ui.shadcn.com) components, built on Radix primitives and configured in `components.json`. shadcn/ui copies components into the repository rather than installing a package, so they're ordinary source files you can edit. The admin components build on them.
- **Routing:** [wouter](https://github.com/molefrog/wouter), a small router whose `<Router base>` gives the panel its base path.
- **Icons and notifications:** icons come from lucide-react. Notifications are [sonner](https://sonner.emilkowal.ski) toasts (`toast.success`, `toast.error`), shown at the bottom right. The `<Toaster />` is in `src/app.tsx`.
- **Light and dark:** [`src/lib/theme.ts`](src/lib/theme.ts) holds the choice of System, Light or Dark, which the [menu](src/components/theme-menu.tsx) in the top bar changes and `localStorage` keeps. It puts the class `dark` on the page's `<html>`, which switches the CSS variables and Tailwind's `dark:` classes. `useTheme()` says which one is on. Before the app has loaded, [`public/theme.js`](public/theme.js) does the same from the page's head, so a dark page never flashes white. It's a file of its own because the [Content Security Policy](#content-security-policy) allows no inline scripts.
- **Colors:** use the theme's, such as `text-muted-foreground` and `bg-background`, which suit both. A fixed one needs another next to it for dark pages, such as `text-slate-600 dark:text-slate-400`. [`theme.test.ts`](src/lib/__tests__/theme.test.ts) finds the ones without, and `e2e/tests/theme.spec.ts` measures the contrast of the text on every page, which has to be at least 4.5:1.
- **Class names:** `cn()` from `src/lib/utils.ts` merges Tailwind classes, letting later classes override earlier ones.

## Configuration

The built panel has no settings of its own. It reads everything from `config.json`, which the server builds from its own configuration ([options](../../docs/configuration.md#options)) and sends with `Cache-Control: no-cache`:

| Field | Comes from | The panel uses it for |
| --- | --- | --- |
| `title` | `admin.title`, by default `"AdminX"` | the sidebar, the tab's title, the dashboard's heading and the server name on the Connect page |
| `version` | the `adminxjs` version, or `0.0.0-dev` when the server runs from source | the sidebar's footer |
| `paths.api` | `api.path` | every request, and the API paths on the dashboard and the viewer |
| `paths.docs` | `docs.path`, or `null` when docs are off | the API docs links |
| `paths.mcp` | `mcp.path`, or `null` when MCP is off | the Connect page and its links |
| `paths.admin`, `paths.health`, `paths.llmsTxt` | `admin.path`, `health.path` and `llmsTxt.path`, or `null` when off | nothing yet |
| `entities` | the resolved entities, as JSON | the sidebar, the pages, the forms and the tables |

Every path is absolute, and starts with the path AdminX is mounted at. `admin: false` turns the panel off. The panel reads `config.json` once, when the page loads, so reload it after the entities change.

The dev server is configured in [`vite.config.ts`](vite.config.ts):

- **Port:** 3000, and Vite stops rather than pick another. Change `server.port` to use another.
- **API:** the proxy sends API requests to `ADMINX_API_URL`, by default `http://localhost:8080`. Set it to use an API at another address, such as `ADMINX_API_URL=http://localhost:9000 pnpm dev:admin`.
- **Paths:** the proxy and the dev `<base>` assume the default paths: the panel at `/admin`, and `/api`, `/api-docs`, `/mcp`, `/health-check` and `/llms.txt`. If you change one in `playground/adminx.config.ts`, change `vite.config.ts` to match.

### Content Security Policy

AdminX serves the built panel with a strict [Content Security Policy](../../docs/configuration.md#the-admin-panels-security-headers): scripts only from the panel's own files, no `eval`, requests only to its own server, and no framing by other sites. Keep the panel inside it:

- No inline scripts and no `eval` or `new Function`. Vite's build has none. `main.tsx` sets Zod's `jitless` option, because Zod would otherwise try `new Function` to compile its parsers, and the browser reports the refusal.
- Inline styles are allowed, as Radix adds `<style>` elements for its dialogs and menus.
- Nothing from other hosts: bundle fonts and images rather than linking to a CDN. A project that needs another host adds it with `admin.contentSecurityPolicy`.

`e2e/tests/security-headers.spec.ts` fails if a page reports a violation. The dev server on port 3000 doesn't send the policy, so run the e2e tests against a build to check a change.

## How the build reaches adminxjs

1. `pnpm build` here runs `vite build` into `dist/`: `index.html`, `favicon.ico` and `theme.js` from `public/`, and `assets/` with a hash in each file name. With `base: "./"`, every link in the build is relative.
2. The `adminxjs` build, in `packages/adminx`, runs [`scripts/copy-assets.mjs`](../adminx/scripts/copy-assets.mjs) after tsup. It copies `dist/` into `packages/adminx/dist/admin/`, and stops with an error if the panel isn't built. `adminxjs` lists `@adminx/admin-ui` as a dev dependency, so `pnpm build` at the root builds the panel first.
3. Packing `adminxjs` refuses to go ahead without `dist/admin/index.html`.
4. At run time, the library's [`adminUiDir()`](../adminx/src/assets.ts) finds `dist/admin/` next to its code. When the library runs from source, as in `pnpm dev`, it uses `packages/admin-ui/dist/` instead.
5. [`createAdminRouter`](../adminx/src/http/admin-ui.ts) serves the panel at the admin path:
   - `config.json`
   - `assets/`, cached for a year, since each name carries a hash. A missing file is a 404.
   - other files, such as `favicon.ico`, cached for an hour
   - `index.html` with its `<base>` tag, for every other `GET` or `HEAD` request, with `Cache-Control: no-cache`. It reads `index.html` once, when the server starts.

   When it finds no build, every page but `config.json` answers 503 with a page that says how to build the panel.

The panel's dependencies, such as React, are bundled into the build, so `adminxjs` doesn't depend on them.

## Linting and types

- **Biome 1.9**, configured in [`biome.json`](biome.json): two spaces, 120 columns, the recommended rules with a few turned off, and no hook dependency checks in `src/components/ui/`. `pnpm lint` runs `biome check src/ vite.config.ts`, and `pnpm lint:fix` applies its fixes.
- **TypeScript** runs in strict mode. `pnpm typecheck` runs `tsc --noEmit`.
- **Pre-commit:** the hook runs `biome check --write` on the `.ts`, `.tsx` and `.json` files you stage here.

## Extending the admin panel

### Add an entity

There's nothing to change here. The sidebar, pages, forms and tables all come from the entities in `config.json`. Define the entity as [Entity definitions](../../docs/entities.md) describes: a JSON file in `playground/entities/`, or one in TypeScript that you add to the `entities` array of [`playground/adminx.config.ts`](../../playground/adminx.config.ts). `pnpm dev` restarts the API; reload the panel to see it.

### Add an input type

1. In [`../adminx/src/entities/types.ts`](../adminx/src/entities/types.ts), allow the type for the column types it suits (`IEntityInputFieldType`). If `defineEntity` should pick it when a definition doesn't name one, change `defaultInputType` in [`resolve.ts`](../adminx/src/entities/resolve.ts).
2. In [`src/lib/entity-form.ts`](src/lib/entity-form.ts):
   - In `toInputValue`, say what the input holds for a stored value.
   - In `valueSchema`, check what it holds and convert it to what the API takes.
3. In [`src/components/admin/form/field-input.tsx`](src/components/admin/form/field-input.tsx), add a `case` that renders it. Spread `a11y` onto the focusable element, and pass it `ref`, `name`, `onBlur` and `disabled`, so that its label, error message and focus work.
4. In [`src/lib/format-value.ts`](src/lib/format-value.ts), add it to `formatValue` if the panel shouldn't show it as plain text.
5. Add it to `COLUMN_INPUT_TYPES` in [`resolve.ts`](../adminx/src/entities/resolve.ts), for the column types it can edit, to `INPUT_SENDS` in [`check.ts`](../adminx/src/entities/check.ts), and to `INPUT_TYPE_LABELS` in [`src/lib/entity-draft.ts`](src/lib/entity-draft.ts). The designer's Input Type menu then offers it.
6. If the API must treat it differently, change the library too ([library guide](../adminx/GUIDE.md)), and document it in [docs/entities.md](../../docs/entities.md).

### Add a page

1. Add a component in `src/pages/`, as the file's default export. It gets the sidebar from `Layout`. Read the entities and paths with `useConfig()`, and load data through `lib/api.ts`.
2. In [`src/app.tsx`](src/app.tsx), load it with `lazy(() => import("@/pages/reports-page"))` next to the other pages, rather than importing it, so it stays out of the code every page downloads. Then add a `<Route>` for it above the `/:table/list` route. Routes are tried in order, and the last one catches every path.
3. Link to it with wouter's `<Link href="/reports">`, using the path relative to the base. To put it in the sidebar, add a `NavItem` to [`src/components/app-sidebar.tsx`](src/components/app-sidebar.tsx).

### Call the API

Add a function to [`src/lib/api.ts`](src/lib/api.ts), next to the others, since its `request` helper isn't exported. For example, for the [aggregate endpoint](../../docs/api.md#aggregating):

```ts
/** Rows grouped and counted, such as books per genre. On success, `data.responseObject` is `{ groups, hasMore }`. */
export const aggregateEntities = (table: string, params: Record<string, string>) =>
  request("GET", `${entityPath(table)}/aggregate?${new URLSearchParams(params)}`);
```

Then call it from a component:

```tsx
const result = await aggregateEntities("books", { groupBy: "genre", sort: "-count" });
if (result.error) toast.error(result.error);
else setGroups(result.data.responseObject.groups);
```

`request` puts `config.paths.api` in front of the path, so the call works under any mount path. It returns an `ActionResult` instead of throwing, with the API's message and field errors. For an endpoint the API doesn't have yet, add it to the library first ([library guide](../adminx/GUIDE.md)).

### Change how values are shown

Change `formatValue` in [`format-value.ts`](src/lib/format-value.ts). It gets each field's definition, so it can treat a column type or an input type differently, and both the table and the record picker use it. What stands for a related record is up to `labelOf` in [`records.ts`](src/lib/records.ts). A definition's `displayOptions.format` is deprecated and ignored: it's a function, so it never reaches the browser.

## Testing your changes

The panel has fast unit and component tests, and browser tests in [`e2e/`](../../e2e/) (`pnpm test:e2e` from the root).

**Unit and component tests** use [Vitest](https://vitest.dev) with jsdom and [Testing Library](https://testing-library.com). Run them with `pnpm test` here, `pnpm test:watch` while you work, or `pnpm --filter @adminx/admin-ui test` from the root. They need no API or database, and `pnpm check` runs them. To write one:

- Put it in a `__tests__` folder next to the code, named `<file>.test.ts`, or `.test.tsx` for a component. Vitest finds `src/**/*.test.{ts,tsx}`.
- Build entities with `defineEntity` from `adminxjs/entities`, as the server does, so defaults such as column names apply.
- Render a component with `render` from `@testing-library/react`, find inputs by their label or role, and act with `@testing-library/user-event`. `src/test-setup.ts` adds the jest-dom matchers, cleans up after each test, and fills in the browser APIs that jsdom lacks and Radix UI needs.
- To test code that calls the API, stub `fetch` with `vi.stubGlobal`, as [`api.test.ts`](src/lib/__tests__/api.test.ts) does.

Before you open a pull request:

1. Run `pnpm lint`, `pnpm typecheck` and `pnpm test` here, or `pnpm check` from the root, which also builds the panel and the library.
2. With `pnpm dev` running, go through each entity you changed at http://localhost:3000/admin/. The playground's Books entity has every kind of input, and refers to an author.
   - Create a record.
   - Find it in the list with search and sorting.
   - Edit it, then delete it.
3. Submit some invalid values, and check that each message appears under its input.
4. Check the build as the library serves it: run `pnpm build` here, restart `pnpm dev`, and open http://localhost:8080/admin. Open a deeper page, such as `/admin/books/list`, and reload it, to check that links and assets resolve from the base path.

## Known limitations

- **No authentication** ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)). Anyone who can open the panel can change every record. Put your app's authentication in front of AdminX before you expose it.
- **Tables** have no link from a record to those that refer to it, such as from an author to their books. Searching the books for the author's name finds them. The filter of a column that refers to a record takes the record's id, not its name.
- **Functions in definitions** don't run in the browser. The form can't check `saveOptions.validate` before sending, and `displayOptions.format` is ignored.
- **The dev server** assumes the default paths. See [Configuration](#configuration).

## Troubleshooting

| What you see | What to do |
| --- | --- |
| "The admin panel couldn't start", with `config.json answered 502 Bad Gateway` | The dev server can't reach the API. Start it with `pnpm dev:api`, or set `ADMINX_API_URL` to its address. |
| A toast such as `The API answered 502 Bad Gateway` or `Failed to fetch` | The API stopped after the page loaded. Start it again, then reload. |
| "The server is configured with a public base URL of /admin/" | Open http://localhost:3000/admin/, with the final slash. |
| "Unknown entity" | The path needs one of the entities' table names, such as `/admin/users/list`. |
| "There's no page here." | No route in `src/app.tsx` matches the path. |
| A new entity isn't in the sidebar | Save its JSON file directly in `playground/entities/`, or add a TypeScript one to the `entities` array of `playground/adminx.config.ts`. The API restarts with it; then reload the panel. |
| http://localhost:8080/admin says the panel hasn't been built | Run `pnpm --filter @adminx/admin-ui build`, or use the dev server on port 3000. |
| http://localhost:8080/admin is blank or out of date after a build | The server reads `index.html` when it starts, so it still names the old assets. Restart `pnpm dev`. |
| `pnpm dev` stops with "Port 3000 is already in use" | Stop whatever uses port 3000, or change `server.port` in `vite.config.ts`. |
| Copy buttons do nothing | Browsers allow copying only on HTTPS and on `localhost`. Open the panel at one of those, or copy the text by hand. |
| A message appears under an input after you save | The API rejected that value, for example because another record already has it, or the definition's `validate` refused it. Change it and save again. |
