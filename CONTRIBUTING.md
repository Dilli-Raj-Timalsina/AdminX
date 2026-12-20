# Contributing to AdminX

Thanks for helping out! Bug reports, fixes, features, documentation and reviews are all welcome. This guide covers setup and what we look for in a pull request.

By taking part, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described in [SECURITY.md](SECURITY.md), never in public issues.

## Ways to contribute

- **Report a bug or suggest a feature** with the [issue forms](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/new/choose).
- **Pick up an issue.** [Good first issues](https://github.com/Dilli-Raj-Timalsina/AdminX/labels/good%20first%20issue) are small and spelled out step by step. [Help wanted](https://github.com/Dilli-Raj-Timalsina/AdminX/labels/help%20wanted) issues are larger but ready to build. Issues labelled [needs design](https://github.com/Dilli-Raj-Timalsina/AdminX/labels/needs%20design) need an agreed approach first, so comment with a proposal before writing code.
- **Improve the docs** in [`README.md`](README.md), [`docs/`](docs/), and the [backend](backend/README.md) and [admin panel](frontend/README.md) guides.

Comment on an issue before you start, so two people don't build the same thing. For a larger change that has no issue yet, open one first to discuss it.

## Development setup

You need:

- **Node.js 24**, as pinned in [`.nvmrc`](.nvmrc) (22 also works). With nvm, run `nvm use`.
- **pnpm**, at the version pinned in [`package.json`](package.json). Run `corepack enable` and the right version is used automatically.
- **Docker**, for the development database. Your own Postgres 13 or later works too.

```sh
git clone https://github.com/<your-username>/AdminX.git
cd AdminX
pnpm install
cp backend/.env.example backend/.env
pnpm db:up   # Postgres 17 on localhost:5433
pnpm dev     # API on http://localhost:8080, admin panel on http://localhost:3000/admin
```

`pnpm install` also installs a pre-commit hook that formats and lints the files you stage.

## Project layout

| Path | Contents |
| --- | --- |
| [`entities/`](entities/) | Entity definitions, shared by the API and the admin panel |
| [`backend/`](backend/) | The API generator: tables, validation, routes, OpenAPI docs, MCP tools and SQL. Its [guide](backend/README.md) explains it file by file. |
| [`frontend/`](frontend/) | The Next.js admin panel. Its [guide](frontend/README.md) explains it file by file. |
| [`docs/`](docs/) | Documentation |
| [`docker-compose.yml`](docker-compose.yml) | The development database |

[docs/architecture.md](docs/architecture.md) explains how an entity definition becomes a table, a validated API and an admin page.

Working with an AI coding agent? [AGENTS.md](AGENTS.md) gives it the commands, conventions and steps for common changes, and Claude Code also picks up the `/add-entity` skill. You're responsible for what you submit, so review generated code as carefully as your own.

## Making a change

1. Fork the repository and create a branch from `main`, named for the change: `feat/pagination`, `fix/delete-dialog`, `docs/api-filters`.
2. Make your change, with tests where they make sense (see below).
3. Run `pnpm check`. It runs the same lint, typecheck, test and build steps as CI.
4. Write commit messages in the [Conventional Commits](https://www.conventionalcommits.org/) style, for example `feat(backend): add a sort parameter to list endpoints` or `fix(frontend): keep filters when paginating`.
   - Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, `style`
   - Scopes: `backend`, `frontend`, `docs`, `ci`
5. Open a pull request against `main`, fill in the template, and link the issue it resolves (`Closes #12`).

Keep each pull request to one change. Small pull requests are quicker to review and safer to revert.

### Code style

- **Backend:** [Biome](https://biomejs.dev) formats and lints `backend/src`. `pnpm --filter @adminx/backend lint:fix` applies its fixes.
- **Frontend:** ESLint with the Next.js rules. Run `pnpm --filter @adminx/frontend lint`.
- TypeScript in strict mode everywhere. In new code, prefer real types to `any`.
- Never build SQL from request data. Table and column names come from entity definitions through `quoteIdent()`, and values are always bound as `$n` parameters.

### Tests

- Backend unit tests use [Vitest](https://vitest.dev) and live in `__tests__` folders next to the code they test. Run `pnpm test`, or `pnpm --filter @adminx/backend test:watch` while you work.
- Tests for SQL generation assert the exact query and parameters. [`crud-service.test.ts`](backend/src/api/crud/__tests__/crud-service.test.ts) shows the pattern.
- Integration tests against Postgres ([#5](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/5)) and browser tests ([#6](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/6)) are planned.

### Changelog

For changes users will notice, add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md).

## Reviews

A maintainer reviews every pull request. Expect questions and suggestions; they're part of the process. Once CI passes and the review is approved, a maintainer merges it.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
