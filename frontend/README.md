# @adminx/frontend

The AdminX admin panel: a Next.js app that renders create forms and data tables for each entity, and calls the API through server actions.

Run it from the repository root with `pnpm dev` (which also starts the API) after following the [quick start](../README.md#quick-start), then open http://localhost:3000/admin. From this folder:

| Command | Does |
| --- | --- |
| `pnpm dev` | Start the development server on port 3000 |
| `pnpm build` / `pnpm start` | Build for production, then serve the build |
| `pnpm lint` | Lint with ESLint |
| `pnpm typecheck` | Type-check with TypeScript |

- The API's address is `NEXT_PUBLIC_API_URL` in `.env`; see [configuration](../docs/configuration.md#admin-panel).
- The panel renders its forms and tables from the entity definitions in [`entities/`](../entities/), the same ones the API uses.
