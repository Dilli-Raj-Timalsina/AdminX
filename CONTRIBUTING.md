# Contributing to AdminX

Thanks for helping out! Bug reports, fixes, features, documentation and reviews are all welcome. This guide covers setup and what we look for in a pull request.

By taking part, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described in [SECURITY.md](SECURITY.md), never in public issues.

## Ways to contribute

- **Report a bug or suggest a feature** with the [issue forms](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/new/choose).
- **Pick up an issue.** [Good first issues](https://github.com/Dilli-Raj-Timalsina/AdminX/labels/good%20first%20issue) are small and spelled out step by step. [Help wanted](https://github.com/Dilli-Raj-Timalsina/AdminX/labels/help%20wanted) issues are larger but ready to build. Issues labelled [needs design](https://github.com/Dilli-Raj-Timalsina/AdminX/labels/needs%20design) need an agreed approach first, so comment with a proposal before writing code.
- **Improve the docs** in [`README.md`](README.md), [`docs/`](docs/), and the [library](packages/adminx/GUIDE.md) and [admin panel](packages/admin-ui/README.md) guides.

Comment on an issue before you start, so two people don't build the same thing. For a larger change that has no issue yet, open one first to discuss it.

## Development setup

You need:

- **Node.js 24**, as pinned in [`.nvmrc`](.nvmrc) (22.22.1 or later also works). With nvm, run `nvm use`.
- **pnpm**, at the version pinned in [`package.json`](package.json). Run `corepack enable` and the right version is used automatically.
- **Docker**, for the development database. Your own Postgres 13 or later works too.

```sh
git clone https://github.com/<your-username>/AdminX.git
cd AdminX
pnpm install
cp playground/.env.example playground/.env
pnpm db:up   # Postgres 17 on localhost:5433
pnpm dev     # the playground's API on http://localhost:8080, the admin panel with hot reload on http://localhost:3000/admin/
```

`pnpm install` also installs a pre-commit hook that formats and lints the files you stage.

Run `pnpm install` again after you pull or switch branches. When the installed dependencies are behind `pnpm-lock.yaml`, pnpm stops scripts with `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` and `Run "pnpm install"` (the `verifyDepsBeforeRun` setting in [`pnpm-workspace.yaml`](pnpm-workspace.yaml)).

`pnpm dev` runs the library from source, so changes to `packages/adminx/src` restart the API and changes to `packages/admin-ui/src` reload the page. The playground's API also serves the built admin panel at http://localhost:8080/admin once you've run `pnpm build`.

## Project layout

| Path | Contents |
| --- | --- |
| [`packages/adminx/`](packages/adminx/) | The `adminxjs` package: the middleware, the CLI, tables, validation, routes, OpenAPI docs, MCP tools and SQL. Its [guide](packages/adminx/GUIDE.md) explains it file by file. |
| [`packages/admin-ui/`](packages/admin-ui/) | The admin panel, a Vite and React app that the build copies into `adminxjs`. Its [guide](packages/admin-ui/README.md) explains it file by file. |
| [`playground/`](playground/) | A project that uses `adminxjs`, with sample entities, for trying changes |
| [`create-adminx/`](create-adminx/) | `npm create adminx`, published on its own. `project/` is the project it creates; `npm test` in that folder packs and tests it. |
| [`docs/`](docs/) | Documentation |
| [`scripts/smoke-test.mjs`](scripts/smoke-test.mjs) | Installs a packed `adminxjs` into a new project and checks it works |
| [`scripts/create-adminx-test.mjs`](scripts/create-adminx-test.mjs) | Creates a project with a packed `create-adminx` and checks it works |
| [`docker-compose.yml`](docker-compose.yml) | The development database |

[docs/architecture.md](docs/architecture.md) explains how an entity definition becomes a table, a validated API and an admin page.

Working with an AI coding agent? [AGENTS.md](AGENTS.md) gives it the commands, conventions and steps for common changes, and Claude Code also picks up the `/add-entity` skill. You're responsible for what you submit, so review generated code as carefully as your own.

## Making a change

1. Fork the repository and create a branch from `main`, named for the change: `feat/pagination`, `fix/delete-dialog`, `docs/api-filters`.
2. Make your change, with tests where they make sense (see below).
3. Run `pnpm check`. It runs the same lint, typecheck, test and build steps as CI.
4. Write commit messages in the [Conventional Commits](https://www.conventionalcommits.org/) style, for example `feat(adminx): add a sort parameter to list endpoints` or `fix(admin-ui): keep filters when paginating`.
   - Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, `style`
   - Scopes: `adminx`, `admin-ui`, `playground`, `create-adminx`, `docs`, `ci`
5. Open a pull request against `main`, fill in the template, and link the issue it resolves (`Closes #12`).

Keep each pull request to one change. Small pull requests are quicker to review and safer to revert.

### Code style

- [Biome](https://biomejs.dev) formats and lints every package. `pnpm --filter adminxjs lint:fix` and `pnpm --filter @adminx/admin-ui lint:fix` apply its fixes.
- TypeScript in strict mode everywhere. In new code, prefer real types to `any`.
- Never build SQL from request data. Table and column names come from entity definitions through `quoteIdent()`, and values are always bound as `$n` parameters.

### Tests

- The library's unit tests use [Vitest](https://vitest.dev) and live in `__tests__` folders next to the code they test. Run `pnpm test`, or `pnpm --filter adminxjs test:watch` while you work.
- The admin panel's unit and component tests use Vitest with [Testing Library](https://testing-library.com) and jsdom, and live in `__tests__` folders next to the code they test, such as [`entity-form.test.ts`](packages/admin-ui/src/lib/__tests__/entity-form.test.ts). `pnpm test` runs them with the library's; run `pnpm --filter @adminx/admin-ui test:watch` while you work. [`form-builder.test.tsx`](packages/admin-ui/src/components/admin/form/__tests__/form-builder.test.tsx) shows how to render a component. They need no database or browser.
- Tests for SQL generation assert the exact query and parameters. [`crud-service.test.ts`](packages/adminx/src/core/__tests__/crud-service.test.ts) shows the pattern. HTTP tests mount `adminx()` on a fake database with `createTestApp` from [`helpers.ts`](packages/adminx/src/__tests__/helpers.ts).
- For changes to packaging, the CLI or the admin panel's assets, run `pnpm pack:adminx` and then `DATABASE_URL=… node scripts/smoke-test.mjs dist/adminxjs-<version>.tgz`, which installs the tarball in an empty project and uses it as a user would. CI runs it on every pull request.
- For changes to `create-adminx`, run `npm test` in that folder. Then, with the same tarball, run `DATABASE_URL=… node scripts/create-adminx-test.mjs dist/adminxjs-<version>.tgz`. It creates a project as `npm create adminx` does, install and first commit included, runs the project's `npm run check`, starts it and calls it. CI runs it on every pull request, on Node 22 and 24.
- Integration tests run against a real Postgres: `pnpm db:up`, then `pnpm test:integration`. They live in `packages/adminx/src/__tests__/integration/` as `*.integration.test.ts`, use `startIntegrationApp` from [`harness.ts`](packages/adminx/src/__tests__/integration/harness.ts), and each test file gets its own schema, dropped afterwards. They read `DATABASE_URL`, and default to the Compose database on `localhost:5433` (set it if you changed `ADMINX_DB_PORT`). `pnpm test` and `pnpm check` skip them and need no database; CI runs them on every pull request.
- Browser tests drive the admin panel with [Playwright](https://playwright.dev). They live in [`e2e/`](e2e/) and run against the built playground and a real Postgres, in their own schema. Run `pnpm db:up`, `pnpm build`, `pnpm --filter @adminx/e2e exec playwright install chromium` once, then `pnpm test:e2e` (set `DATABASE_URL` if you changed `ADMINX_DB_PORT`; `E2E_CHANNEL=chrome` uses an installed Chrome). CI runs them on every pull request and uploads the Playwright report when they fail. `pnpm check` skips them.

### The README

- [`README.md`](README.md) names everything AdminX offers. [`readme.test.ts`](packages/adminx/src/__tests__/readme.test.ts) fails when a tool, a command or an option is missing from it, so add yours there too.
- Its pictures show the shop in [`e2e/readme/`](e2e/readme/). When you change how the admin panel looks, take them again: `pnpm db:up`, `pnpm build`, then `pnpm --filter @adminx/e2e screenshots` (set `DATABASE_URL` if you changed `ADMINX_DB_PORT`). It writes them to `docs/images/`, and keeps the shop's tables in a schema of its own, dropped afterwards.
- npm shows the same README, without the parts between `<!-- not-on-npm -->` and `<!-- /not-on-npm -->`.

### GitHub Actions workflows

- Pin every action to a full commit SHA, with its version in a comment: `uses: actions/checkout@<sha> # v7.0.1`. Dependabot updates the SHA and the comment together.
- Give each workflow `permissions: contents: read`, and grant more only to the job that needs it, such as `packages: write` to the job that publishes.
- Check out with `persist-credentials: false` unless the job pushes, and pass `${{ … }}` values to `run:` scripts through `env:` instead of writing them into the script.
- CI's "Audit the GitHub Actions workflows" job runs [zizmor](https://docs.zizmor.sh) and fails on medium or high findings. Run it locally with `pipx run zizmor .github/workflows`.
- Pull requests also run CodeQL code scanning and dependency review, and `pnpm audit --prod` runs weekly. [SECURITY.md](SECURITY.md#how-the-code-is-checked) says what each catches and what to do when one fails.

### Changelog

For changes users will notice, add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md).

## Releases

Maintainers release from `main`:

1. Move the **Unreleased** notes in [CHANGELOG.md](CHANGELOG.md) under the new version, and set `version` in [`packages/adminx/package.json`](packages/adminx/package.json) and the other `package.json` files, [`create-adminx/package.json`](create-adminx/package.json) included: they keep the same version.
2. Merge that, then publish a GitHub release whose tag is `v<version>`, such as `v0.3.0`.
3. The [release workflow](.github/workflows/release.yml) checks that the tag matches the package version, runs `pnpm check` and the smoke test, and publishes `adminxjs` to npm with provenance. It needs an `NPM_TOKEN` secret in the `npm` environment, or [trusted publishing](https://docs.npmjs.com/trusted-publishers) set up for the package on npmjs.com. Without either, publish the tarball from `pnpm pack:adminx` by hand with `npm publish ./dist/adminxjs-<version>.tgz`. Keep the `./`: without it, npm reads the path as a GitHub repository.
4. [`publish-github-packages.yml`](.github/workflows/publish-github-packages.yml) publishes a copy of `create-adminx` to GitHub Packages. Publish it to npm by hand once `adminxjs` is there, since the projects it creates install that version: `npm publish` in `create-adminx/`.

## Reviews

A maintainer reviews every pull request. Expect questions and suggestions; they're part of the process. Once CI passes and the review is approved, a maintainer merges it.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
