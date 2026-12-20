# @adminx/backend

The AdminX API generator: an Express app that creates Postgres tables, validated CRUD routes and OpenAPI docs from entity definitions.

Run it from the repository root with `pnpm dev:backend` after following the [quick start](../README.md#quick-start), or use these scripts from this folder:

| Command | Does |
| --- | --- |
| `pnpm dev` | Start with reload (tsx watch) |
| `pnpm build` / `pnpm start` | Build with tsup, then run the build |
| `pnpm test` / `pnpm test:watch` | Run the Vitest suite once, or in watch mode |
| `pnpm lint` / `pnpm lint:fix` | Check, or fix, formatting and lint with Biome |
| `pnpm typecheck` | Type-check with TypeScript |

- Entity definitions live in the [`entities/`](../entities/) package, shared with the admin panel; the [entity reference](../docs/entities.md) explains every option.
- Settings come from `.env`; see [configuration](../docs/configuration.md).
- [Architecture](../docs/architecture.md) explains how a definition becomes a table and routes.
