# Entities

Each file here defines one entity: its table, its fields and validation rules, and how the admin panel shows it. The API and the admin panel both import these definitions, so a change here shows up in the database, the REST API, the API docs, the MCP tools and the admin panel.

To add an entity:

1. Create `<name>-entity.ts` exporting an `IEntity`. [`user-entity.ts`](user-entity.ts) is a good starting point.
2. Import it in [`index.ts`](index.ts) and add it to `entityList`.
3. Restart `pnpm dev`. The backend creates the table and logs `Database tables ready: …`.

[docs/entities.md](../docs/entities.md) documents every option, and [`types.ts`](types.ts) holds the `IEntity` type.
