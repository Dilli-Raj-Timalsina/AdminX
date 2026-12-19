# AdminX

Define your data model once and get Postgres tables, a validated REST API, OpenAPI docs and an admin panel for it.

![AdminX](https://img.shields.io/badge/AdminX-1.0.0-blue)
![TypeScript](https://img.shields.io/badge/TypeScript-5.0+-blue)
![Express](https://img.shields.io/badge/Express-4.x-green)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14+-blue)

## Description

AdminX is a powerful backend framework built with Express.js that automatically generates database tables and CRUD endpoints from entity definitions. Simply define your data model once, and the system will create PostgreSQL tables, validation schemas, and RESTful API endpoints with proper documentation. The architecture follows a code-first approach where entity definitions drive the entire API lifecycle, making development faster and more consistent. This system is designed for rapid application development while maintaining type safety, validation, and comprehensive documentation throughout.

## Features

- **Dynamic CRUD Generation**: list, get, create, update and delete endpoints for every entity.
- **Automatic Table Creation**: tables, primary keys, constraints and indexes are created from the definitions at startup.
- **Validation with Zod**: request bodies, filters and ids are validated against schemas generated from each entity, including its `saveOptions` (trim, validate, transform).
- **Safe SQL**: values are always query parameters, and table/column names come only from entity definitions.
- **OpenAPI + Swagger UI**: generated documentation for every entity endpoint.
- **Admin panel**: a Next.js app with create forms and editable tables for each entity.
- **Type Safety**: TypeScript throughout.
- **Logging with Pino**, environment-based configuration, rate limiting, Helmet and CORS.

## Quick start

Requirements: Node.js 22+ (24 recommended, see `.nvmrc`), pnpm 12, and Docker for the database.

```sh
pnpm install                              # installs backend and frontend (pnpm workspace)
cp backend/.env.example backend/.env      # defaults match docker-compose.yml
pnpm db:up                                # Postgres 17 on localhost:5433
pnpm dev                                  # backend and frontend together
```

| What | URL |
| --- | --- |
| Admin panel | http://localhost:3000/admin |
| REST API | http://localhost:8080/api/{table} |
| Swagger UI | http://localhost:8080/api-docs |
| OpenAPI JSON | http://localhost:8080/api-docs/swagger.json |
| Health check (includes database) | http://localhost:8080/health-check |

The database runs on host port 5433 so it doesn't clash with a Postgres already installed on 5432. To use your own Postgres instead, point the `DB_*` variables in `backend/.env` at it.

### Scripts (run from the repo root)

| Command | Does |
| --- | --- |
| `pnpm dev` | Run backend (tsx watch) and frontend (next dev) together |
| `pnpm dev:backend` / `pnpm dev:frontend` | Run one of them |
| `pnpm check` | Lint, typecheck, test and build everything (what CI runs) |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build` | The individual steps |
| `pnpm db:up` / `pnpm db:down` | Start / stop the Postgres container |
| `pnpm db:reset` | Delete the database volume and start fresh |

A pre-commit hook (husky + lint-staged) formats staged backend files with Biome and lints staged frontend files with ESLint.

### Project structure

```
backend/                     Express API
  src/api/crud/entity/       entity definitions  <- define your models here
  src/common/constants/      entity-list.ts registers them
  src/api/crud/helpers/      table DDL, Zod schemas, routes and OpenAPI paths generated from entities
  src/api/crud/crud-service.ts  parameterised SQL for the CRUD operations
frontend/                    Next.js admin panel
  lib/store/                 copy of the entity definitions the panel renders from
docker-compose.yml           Postgres for local development
.github/workflows/ci.yml     lint, typecheck, test, build on every push and PR
```

## Entity Definition

### Entity Structure

Entities are defined using a TypeScript interface:

```typescript
export type IDbColumnType =
  | "boolean"
  | "char"
  | "varchar"
  | "text"
  | "smallint"
  | "integer"
  | "float"
  | "date"
  | "timestamp"
  | "timestamptz"
  | "jsonb"
  | "uuid";

type IEntityInputFieldType<ColType extends IDbColumnType> =
  ColType extends "boolean"
    ? "checkbox"
    : ColType extends "char" | "varchar"
    ? "text"
    : ColType extends "text"
    ? "textarea"
    : ColType extends "smallint" | "integer" | "float"
    ? "number"
    : ColType extends "date" | "timestamp" | "timestamptz"
    ? "date"
    : ColType extends "jsonb"
    ? "json"
    : ColType extends "uuid"
    ? "uuid"
    : ColType extends "select"
    ? "select"
    : never;

export interface IEntityField<
  ColType extends IDbColumnType,
  InputType extends IEntityInputFieldType<ColType> = IEntityInputFieldType<ColType>,
  OtherInputType = "select" | "multi-select" | InputType
> {
  key: string;

  // How this field is stored in the DB
  dbConfig: {
    columnName: string;
    type: ColType;
    nullable?: boolean;
    unique?: boolean;
    indexed?: boolean;
  };

  // How input for this field is shown in the Admin Client
  inputOptions: {
    type: OtherInputType;
    placeholder?: string;
    label: string;
    helpText?: string;
    readOnly?: boolean;
    required?: boolean;
    hidden?: boolean;

    selectOptions?: OtherInputType extends "select" | "multi-select"
      ? Readonly<Array<{ label: string; value: string }>>
      : never;
  };

  saveOptions?: {
    validate?: (value: any) => { error: string } | undefined;
    trim?: boolean;
    transform?: (value: any) => any;
  };

  // How this field's value is displayed when viewing data in the Admin Client, by default, raw value is shown
  displayOptions?: {
    format?: (value: any) => any;
  };
}

type IEntityRelationType =
  // a column with _id suffix is created in the source entity
  | "many-to-one"

  // similar to many-to-one, but with unique constraint on the column
  | "one-to-one"

  // a new table with mm_source_entity_key_target_entity_key is created
  | "many-to-many"

  // similar to many-to-many, but with unique constraint on the columns
  | "one-to-many";

type IEntityRelations<RelType = IEntityRelationType> = Array<{
  key: string;
  type: RelType;
  targetEntityKey: string;
  targetFieldKey: string;
}>;

export interface IEntity {
  key: string;

  // How this entity is stored in the DB
  dbConfig: {
    tableName: string;

    indexes?: Array<{
      fields: Array<string>;
      unique: boolean;
    }>;
  };

  // How this entity is shown in the Admin Client
  display: {
    singularName: string;
    pluralName: string;
    description?: string;
  };

  fields: Array<IEntityField<IDbColumnType>>;

  relations: IEntityRelations;
}
```

### Field Types

The system supports various field types:

```typescript
export type IDbColumnType =
  | "boolean"
  | "char"
  | "varchar"
  | "text"
  | "smallint"
  | "integer"
  | "float"
  | "date"
  | "timestamp"
  | "timestamptz"
  | "jsonb"
  | "uuid";
```

### Example Entity Definition

```typescript
const UserEntity: IEntity = {
  key: "users",
  dbConfig: {
    tableName: "users",
    indexes: [],
  },
  display: {
    singularName: "User",
    pluralName: "Users",
    description: "System users",
  },
  fields: [
    {
      key: "id",
      dbConfig: {
        columnName: "id",
        type: "uuid",
        unique: true,
        indexed: true,
      },
      inputOptions: {
        type: "text",
        label: "ID",
        readOnly: true, // generated by Postgres
      },
    },
    {
      key: "name",
      dbConfig: {
        columnName: "name",
        type: "varchar",
      },
      inputOptions: {
        type: "text",
        label: "Name",
        placeholder: "Enter full name",
        required: true,
      },
    },
    {
      key: "email",
      dbConfig: {
        columnName: "email",
        type: "varchar",
        unique: true,
      },
      inputOptions: {
        type: "text",
        label: "Email",
        required: true,
      },
    },
  ],
  relations: [],
};
```

## How it works

1. **Startup**: every entity is checked (valid identifiers, an `id` field, no duplicate columns), then `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` run for it. The `id` field becomes the primary key: `uuid` ids default to `gen_random_uuid()` and `integer` ids are identity columns, so clients don't send them. Existing tables are not altered; if a definition gained columns, startup logs which ones are missing.
2. **Schemas** (`generate-crud-schema.ts`): each entity gets a create schema, an update schema (any subset of fields, never the primary key), a filter schema for query strings and a row schema for docs. Column types become Zod types (`varchar` is capped at 255 characters, `uuid` must be a UUID, `select` inputs only accept their options) and `saveOptions` run on the server.
3. **Routes** (`generate-crud-routes.ts`): requests are validated and only the parsed values reach the service, so unknown keys are dropped or rejected.
4. **Service** (`crud-service.ts`): builds parameterised SQL with quoted identifiers and maps Postgres errors to HTTP statuses (duplicate key: 409, bad value: 400).
5. **Docs** (`generate-crud-paths.ts`): the same schemas are registered with zod-to-openapi for Swagger UI.

To add an entity: create a file in `backend/src/api/crud/entity/`, add it to `backend/src/common/constants/entity-list.ts`, and restart. For the admin panel, also add it to `frontend/lib/store/entity-list.ts`.

## API Endpoints

Once an entity is defined, the following endpoints are automatically available:

| Method | Endpoint          | Description         |
| ------ | ----------------- | ------------------- |
| GET    | /api/{entity}     | Get all records     |
| GET    | /api/{entity}/:id | Get record by ID    |
| POST   | /api/{entity}     | Create a new record |
| PATCH  | /api/{entity}/:id | Update a record     |
| DELETE | /api/{entity}/:id | Delete a record     |

`{entity}` is the entity's `dbConfig.tableName`. `GET /api/{entity}` accepts equality filters on columns, for example `/api/users?role=admin&is_active=true`; unknown filter keys return 400.

Every response has the same shape:

```json
{ "success": true, "message": "Record created", "responseObject": { "id": "…", "name": "Ada" }, "statusCode": 201 }
```

Status codes: 400 for invalid input, 404 for an unknown id or route, 409 for a unique constraint violation, 429 when rate limited.

## Frontend Admin Interface

The Next.js admin panel renders a section per entity in the sidebar:

- **Create**: a form generated from the entity's fields (text, textarea, select and checkbox inputs).
- **List**: a sortable, filterable table with edit and delete actions.
- **Entity definitions** (`/admin/entity/manage-entity-defination`): a read-only view of each entity's fields, relations and definition code.
- **Entity designer** (`/admin/create-entity-defination`): build a new definition in the browser and copy the generated code into `backend/src/api/crud/entity/`.

## Known limitations

- Relations are part of the definition format but are not created in the database yet.
- Changing a definition doesn't migrate an existing table; add the column by hand or drop the table (`pnpm db:reset` wipes everything).
- The frontend keeps its own copy of the entity definitions in `frontend/lib/store/`, which has to be kept in sync with the backend.
- There is no authentication, pagination or sorting on the API yet.

## Contributing

Contributions are welcome! Please fork the repository and submit a pull request for any improvements or bug fixes. Run `pnpm check` before opening a pull request.

---

Built with ❤️ using TypeScript, Express, and PostgreSQL.
