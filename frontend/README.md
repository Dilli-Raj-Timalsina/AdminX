# @adminx/frontend

The AdminX admin panel: a Next.js 16 app, using the App Router and React 19. It reads the entity definitions in [`entities/`](../entities/) and gives every entity a create form, and a table with search, sorting, pagination, editing and deleting. It reaches the [backend](../backend/) over HTTP from server actions, so the browser never calls the API itself.

This guide explains how the admin panel works and how to change it. [Architecture](../docs/architecture.md) shows how it fits with the rest of AdminX.

- [Run it](#run-it)
- [Pages](#pages)
- [Source layout](#source-layout)
- [How data flows](#how-data-flows)
- [The list page](#the-list-page)
- [Forms](#forms)
- [The entity viewer and designer](#the-entity-viewer-and-designer)
- [Styling and components](#styling-and-components)
- [Configuration](#configuration)
- [Linting and types](#linting-and-types)
- [Extending the admin panel](#extending-the-admin-panel)
- [Testing your changes](#testing-your-changes)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)

## Run it

The panel needs the API. After the [quick start](../README.md#quick-start), run both from the repository root:

```sh
pnpm dev   # the API on http://localhost:8080 and the admin panel on http://localhost:3000
```

Then open http://localhost:3000/admin. If the API is already running, `pnpm dev:frontend` starts only the panel.

Run these scripts from `frontend/`, or from the root with `pnpm --filter @adminx/frontend <script>`:

| Command | Does |
| --- | --- |
| `pnpm dev` | Start the development server on port 3000, with Turbopack |
| `pnpm build` | Build for production |
| `pnpm start` | Serve the production build |
| `pnpm lint` | Lint with ESLint |
| `pnpm typecheck` | Type-check with TypeScript |

Next.js 16 changed APIs and conventions that older guides and AI models still describe. Before you write Next.js code, read [`AGENTS.md`](AGENTS.md) in this folder. The docs for the installed version are in `node_modules/next/dist/docs/`.

## Pages

| URL | File | Shows |
| --- | --- | --- |
| `/` | `app/page.tsx` | Redirects to `/admin` |
| `/admin` | `app/admin/page.tsx` | The dashboard, which links to the designer, the entity viewer and the guide |
| `/admin/<table>/list` | `app/admin/[entity]/list/page.tsx` | An entity's records, with search, sorting, pages, column choice, editing and deleting |
| `/admin/<table>/create` | `app/admin/[entity]/create/page.tsx` | The form for a new record |
| `/admin/entity/manage-entity-defination` | `app/admin/entity/manage-entity-defination/page.tsx` | The entity viewer: every registered definition |
| `/admin/create-entity-defination` | `app/admin/create-entity-defination/page.tsx` | The entity designer, which drafts a new definition |
| `/docs` | `app/docs/page.tsx` | A getting-started guide |

`<table>` is the entity's table name (`dbConfig.tableName`), the same name as in the API's `/api/<table>`. A name that isn't registered shows "Unknown entity". [`app/admin/layout.tsx`](app/admin/layout.tsx) puts the sidebar around every admin page. The sidebar, [`components/app-sidebar.tsx`](components/app-sidebar.tsx), links to each entity's create and list pages.

## Source layout

```text
app/
  layout.tsx                       the root layout: font, global styles and the toast container
  page.tsx                         redirects to /admin
  globals.css                      Tailwind layers and the theme's CSS variables
  admin/
    layout.tsx                     the sidebar around every admin page
    page.tsx                       the dashboard
    [entity]/create/page.tsx       the create page, for any entity
    [entity]/list/page.tsx         the list page, for any entity
    entity/manage-entity-defination/page.tsx   the entity viewer
    create-entity-defination/page.tsx          the entity designer
  docs/page.tsx                    the getting-started guide
components/
  admin/form/form-builder.tsx      the create or edit form for any entity
  admin/form/field-input.tsx       the input for each field type
  admin/datas/data-table.tsx       the table: pages, sorting, the search box and the column menu
  admin/datas/columns.tsx          an entity's columns, and how values are shown
  edit-dialog.tsx                  the edit form, in a dialog
  delete-confirmation-dialog.tsx   asks before deleting
  app-sidebar.tsx                  the sidebar, built from entityList
  ui/                              shadcn/ui components
lib/
  entity-form.ts                   a form's starting values and its Zod schema, from an entity's fields
  action-error.ts                  ActionResult, and how API errors become one
  utils.ts                         cn(), which merges class names
server/entity/                     server actions that call the API
hooks/use-mobile.tsx               whether the window is narrower than 768 pixels, for the sidebar
public/                            icons, and the sidebar's placeholder profile picture
```

The configuration files alongside are:

- `next.config.mjs`
- `eslint.config.mjs`
- `tailwind.config.ts` and `postcss.config.mjs`
- `components.json`, for shadcn/ui
- `tsconfig.json`, where `@/…` maps to this folder

Some file names and URLs spell "definition" as "defination"; [#18](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/18) renames them.

## How data flows

```mermaid
sequenceDiagram
  participant P as Page (browser)
  participant S as Server action (Next.js server)
  participant A as AdminX API
  P->>S: getAllEntities("users", { page: 1, pageSize: 25 })
  S->>A: GET /api/users?page=1&pageSize=25
  A-->>S: { success, message, responseObject, statusCode }
  S-->>P: { data, status }, or { error, status, fieldErrors }
  P->>P: render the rows, or show the error
```

- **Pages** are client components (`"use client"`). Each imports `entityList` from `@adminx/entities`, finds its entity by the table name in the URL, and calls server actions to load and save records.
- **Server actions**, in [`server/entity/`](server/entity/), run on the Next.js server and call the API with axios at `NEXT_PUBLIC_API_URL`. The browser only talks to Next.js, so the API's `CORS_ORIGIN` doesn't affect the panel.
- **Results:** every action resolves to an `ActionResult` and never throws.
  - On success it's `{ data, status }`, where `data` is the API's response.
  - On failure it's `{ error, status, fieldErrors }`. [`toActionError`](lib/action-error.ts) takes `error` from the API's message, or from axios's when there's no response. `fieldErrors` maps each body column named in `responseObject.errors` to its first message.
- **Errors** appear as toasts. Forms also show each message in `fieldErrors` under its input.

| Action | Request |
| --- | --- |
| `getAllEntities(table, { page, pageSize, sort?, search? })` | `GET /api/<table>`, with those query parameters |
| `getEntityById(table, id)` | `GET /api/<table>/<id>`. No page uses it yet. |
| `createEntity(table, data)` | `POST /api/<table>` |
| `editEntity(id, table, changes)` | `PATCH /api/<table>/<id>` |
| `deleteEntity(id, table)` | `DELETE /api/<table>/<id>` |

## The list page

[`app/admin/[entity]/list/page.tsx`](app/admin/[entity]/list/page.tsx) renders `EntityList`. It's keyed by the table name, so switching entities starts fresh on the first page.

- **State:** the page and page size (25 rows by default), the sort, the search box's text and the search that's running, the record waiting for delete confirmation, and a reload counter.
- **Requests:** the state becomes the list endpoint's parameters: `page`, `pageSize`, `sort` (such as `-created_at,name`) and `search`. When they change, the page calls `getAllEntities`.
  - A response to an older request is ignored, so fast clicking or typing never shows the wrong rows.
  - While the next page loads, the current rows stay on screen, dimmed.
- **Search** runs once typing has paused for 300 ms, and goes back to the first page, as a new sort does.
- **Past the last page:** if a page comes back empty while earlier pages have rows, as after deleting the last record on the last page, the table shows the last page instead.
- **Reloading:** after an edit or a delete, the reload counter changes, and the page loads again.

[`DataTable`](components/admin/datas/data-table.tsx) is a [TanStack Table](https://tanstack.com/table) in manual mode. It shows the rows it's given, and reports page, page size and sort changes to the list page. It offers:

- page sizes of 10, 25, 50 and 100
- sorting by up to five columns; shift-click adds a column to the sort
- a search box, for entities with text columns
- a menu to hide and show columns

[`generateColumns`](components/admin/datas/columns.tsx) makes a column for each field, plus an Actions column with Edit and Delete buttons. A column's header sorts only when the API can sort by it (`isSortable` from `@adminx/entities`). Values are shown like this:

| Value | Shown as |
| --- | --- |
| `select` field | the option's label |
| `multi-select` field | the options' labels, separated by commas |
| `date` column | the day in the reader's locale, such as Sep 13, 2019. It's a calendar day, so it's read in UTC. |
| `timestamp` or `timestamptz` column | the date and time in the reader's locale and time zone |
| `true`, `false` | `true`, `false` |
| object or array | JSON |
| `null` | nothing |

If a field's definition has `displayOptions.format`, the value goes through it first.

## Forms

The create page and the edit dialog both render [`FormBuilder`](components/admin/form/form-builder.tsx), which builds the form from the entity's fields with [react-hook-form](https://react-hook-form.com) and Zod:

1. [`initialFormValues`](lib/entity-form.ts) gives each input its starting value: empty for a new record, or the record's own values when editing.
2. [`FieldInput`](components/admin/form/field-input.tsx) renders the input for each field's `inputOptions.type`.
3. On submit, the schema from `buildFormSchema(entity)` checks every value and converts it to what the API takes. The Zod resolver hands the converted values to the form.
4. An edit sends only the fields that changed. If nothing changed, the dialog says so and closes without a request.
5. `onSubmit` returns the server action's result. Each message in its `fieldErrors` appears under its input, and the first of those inputs gets focus.

The Save button stays disabled from the click until the save finishes, so a double click can't save twice.

A field with `inputOptions.hidden` never appears. A field with `inputOptions.readOnly` is left out of the create form, and appears disabled in the edit dialog. Neither is ever sent. The id and the timestamp columns are read-only.

### Inputs

| `inputOptions.type` | Input | Sends |
| --- | --- | --- |
| `text` | a text box, limited to the column's length (1 character for `char`, 255 for `varchar`) | the text, trimmed if the field sets `saveOptions.trim` |
| `textarea` | a multi-line text box | the text, trimmed as for `text` |
| `number` | a number box. For `smallint` and `integer` it takes whole numbers in the column's range | a number |
| `checkbox` | a checkbox, with its label after it | `true` or `false` |
| `select` | a menu of the `selectOptions`, plus "None" when the column is nullable | the chosen value, or `null` for None |
| `multi-select` | a checkbox for each option | the list of chosen values |
| `date` | a date picker for a `date` column, and a date and time picker for `timestamp` and `timestamptz` | `YYYY-MM-DD`, or the date and time in UTC as ISO 8601, converted from the browser's time zone |
| `json` | a monospaced text box | the parsed JSON |
| `uuid` | a monospaced text box | the UUID |

### What the form checks

The form checks values before sending them, with the same rules as the API, so mistakes show up at once and next to the right input:

- **Empty inputs:** a `required` text field or textarea can't be empty. Otherwise, an empty input sends `null` when its column is nullable. When the column isn't nullable:
  - an empty text field sends empty text
  - an empty select shows "Choose an option"
  - any other empty input shows "*Label* is required"

  A checkbox always sends `true` or `false`, and a multi-select sends a list, which may be empty.
- **Numbers:** the value must be a number. For `smallint` and `integer` columns it must also be a whole number in the column's range.
- **Text:** the value must fit the column's length.
- **JSON and UUIDs:** JSON must parse, and a UUID must have the usual 8-4-4-4-12 form.
- **Options:** selects and multi-selects take only listed options. A `required` multi-select needs at least one.
- **The definition's own rule:** the field's `saveOptions.validate` runs on the converted value, as it does in the API. That means a definition's `validate` runs in the browser too, so it can't use Node.js APIs or reach the database.

The API checks everything again. The form's checks are there for faster and clearer messages, not for safety.

## The entity viewer and designer

- **The viewer** (`/admin/entity/manage-entity-defination`) shows each registered definition in a tab: its fields, their types and flags, and its relations. It copies a definition as code. Functions such as `saveOptions.validate` are left out of the copy.
- **The designer** (`/admin/create-entity-defination`) drafts a new definition in the browser: basic details, then fields with their database and input options, then relations. It checks the draft, previews it, and copies it as code. It doesn't save anything. Paste the code into a new file in `entities/`, and register it in `entities/index.ts`. Saving from the designer is planned ([#11](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/11)), and the API doesn't create relations yet ([#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8)).

## Styling and components

- **Styles:** Tailwind CSS 3, configured in `tailwind.config.ts`. The theme's colors are CSS variables in `app/globals.css`.
- **Components:** `components/ui/` holds [shadcn/ui](https://ui.shadcn.com) components, built on Radix primitives and configured in `components.json`. shadcn/ui copies components into the repository rather than installing a package, so they're ordinary source files you can edit. The admin components build on them.
- **Icons and notifications:** icons come from lucide-react. Notifications are [sonner](https://sonner.emilkowal.ski) toasts (`toast.success`, `toast.error`), shown at the bottom right.
- **Class names:** `cn()` from `lib/utils.ts` merges Tailwind classes, letting later classes override earlier ones.

## Configuration

`NEXT_PUBLIC_API_URL` is the API's base URL. The committed `frontend/.env` sets it to `http://127.0.0.1:8080`, the backend's default address. To use another address, set it in `frontend/.env.local`, which git ignores and which overrides `.env`. Then restart the development server, or rebuild a production build. [Configuration](../docs/configuration.md#admin-panel) has the details.

The development server's port is 3000. To change it, add `--port` to `next dev` in `package.json`.

[`next.config.mjs`](next.config.mjs) has Next.js compile `@adminx/entities`, because that workspace package is TypeScript source, not a build.

## Linting and types

- **ESLint 10**, with a flat config in [`eslint.config.mjs`](eslint.config.mjs): the Next.js core web vitals and TypeScript rules. They include the React Hooks rules, which also flag code that the React Compiler couldn't optimize. Next.js 16 removed `next lint`, so `pnpm lint` runs `eslint .`.
- **TypeScript** runs in strict mode. `pnpm typecheck` runs `tsc --noEmit`.
- **Pre-commit:** the hook runs `eslint --fix` on the files you stage.

## Extending the admin panel

### Add an entity

There's nothing to change here. The sidebar, pages, forms and tables all come from `entityList`. Follow [Add an entity](../AGENTS.md#add-an-entity).

### Add an input type

1. In [`entities/types.ts`](../entities/types.ts), allow the type for the column types it suits (`IEntityInputFieldType`).
2. In [`lib/entity-form.ts`](lib/entity-form.ts):
   - In `toInputValue`, say what the input holds for a stored value.
   - In `valueSchema`, check what it holds and convert it to what the API takes.
3. In [`components/admin/form/field-input.tsx`](components/admin/form/field-input.tsx), add a `case` that renders it. Spread `a11y` onto the focusable element, and pass it `ref`, `name`, `onBlur` and `disabled`, so that its label, error message and focus work.
4. In [`components/admin/datas/columns.tsx`](components/admin/datas/columns.tsx), add it to `formatValue` if the table shouldn't show it as plain text.
5. Offer it in the designer's Input Type menu, in `app/admin/create-entity-defination/page.tsx`.
6. If the API must treat it differently, change the backend too ([Add a column type](../backend/README.md#add-a-column-type)), and document it in [docs/entities.md](../docs/entities.md).

### Add a page

Add a folder under `app/admin/` with a `page.tsx`. It gets the sidebar from the admin layout. The existing pages are client components that load and save records through the server actions. To link to the page, add it to [`components/app-sidebar.tsx`](components/app-sidebar.tsx).

### Add a server action

Follow the actions in [`server/entity/`](server/entity/):

```ts
"use server";

import axios from "axios";
import { type ActionResult, toActionError } from "@/lib/action-error";

export const countEntities = async (table: string): Promise<ActionResult> => {
  try {
    const res = await axios({ method: "GET", baseURL: process.env.NEXT_PUBLIC_API_URL, url: "/count", params: { table } });
    return { data: res.data, status: res.status };
  } catch (error) {
    return toActionError(error);
  }
};
```

That calls the example route in the [backend guide](../backend/README.md#add-a-route). Returning `toActionError(error)` instead of throwing gives every caller the same `ActionResult`, with the API's message and field errors.

### Change how values are shown

For one field, set `displayOptions.format` in its definition, such as `format: (cents) => cents / 100` for a price stored in cents. For every value of a kind, change `formatValue` in [`columns.tsx`](components/admin/datas/columns.tsx).

## Testing your changes

The panel has no automated tests yet; browser tests are planned ([#6](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/6)). Before you open a pull request:

1. Run `pnpm lint` and `pnpm typecheck`, or `pnpm check` from the root.
2. With `pnpm dev` running, go through each entity you changed:
   - Create a record.
   - Find it in the list with search and sorting.
   - Edit it, then delete it.
3. Submit some invalid values, and check that each message appears under its input.

## Known limitations

- **No authentication** ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)). Anyone who can open the panel can change every record, so don't expose it publicly.
- **Placeholder profile:** the sidebar's profile is hard-coded ([#19](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/19)).
- **List pages:** they have no header or create button yet, and an empty table only says "No results." ([#20](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/20)).
- **Tables:** they search text columns, but don't filter by column yet.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| A toast such as `connect ECONNREFUSED 127.0.0.1:8080` | The API isn't running, or `NEXT_PUBLIC_API_URL` points somewhere else. Start the API with `pnpm dev:backend`. |
| "Unknown entity" | The URL needs a registered table name, such as `/admin/users/list`. |
| A new entity isn't in the sidebar | Register it in `entities/index.ts`. The backend creates its table when it restarts, and the panel shows it after a reload. |
| A changed `NEXT_PUBLIC_API_URL` has no effect | Restart `pnpm dev`, or rebuild. Next.js reads it when it starts or builds. |
| A message appears under an input after you save | The API rejected that value, for example because another record already has it. Change it and save again. |
