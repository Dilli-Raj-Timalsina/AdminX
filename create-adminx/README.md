# create-adminx

Create an [AdminX](https://github.com/Dilli-Raj-Timalsina/AdminX) project. Define your data model once and get Postgres tables, a validated REST API, OpenAPI docs, an admin panel and tools for AI agents.

```sh
npm create adminx@latest my-app
# or
pnpm create adminx my-app
```

Then:

```sh
cd my-app
pnpm db:up   # Postgres 17 on localhost:5433 (needs Docker)
pnpm dev     # API on :8080, admin panel on http://localhost:3000/admin
```

You need Node.js 22 or later, pnpm (`corepack enable` provides it) and Docker for the database.

## What it does

1. Copies the AdminX app into a new folder: `entities/` for your models, the Express API in `backend/`, the Next.js admin panel in `frontend/`, the docs and a Docker Compose database.
2. Names the project after the folder and writes `backend/.env` from `.env.example`.
3. Runs `git init` and `pnpm install`, then makes a first commit.

## Options

| Option | Does |
| --- | --- |
| `--no-install` | Skip `pnpm install` |
| `--no-git` | Skip `git init` and the first commit |
| `-y`, `--yes` | Don't ask; use `my-adminx-app` when no folder is given |
| `-v`, `--version` | Print the version |
| `-h`, `--help` | Print the help |

Each version of create-adminx creates the AdminX release with the same number.

## Developing create-adminx

The template isn't committed. `scripts/pack-template.mjs` copies it from the repository into `template/` before `npm pack` and `npm publish`, leaving out files about developing AdminX itself (CONTRIBUTING, CHANGELOG and the like). `pnpm test` in this folder packs the template and runs the tests.

To release, set `version` here to the repository's version, then from this folder:

```sh
npm publish
```

Publishing a GitHub release also publishes a copy to GitHub Packages, as `@dilli-raj-timalsina/create-adminx`, through `.github/workflows/publish-github-packages.yml`. That copy lists the package on the repository page; people still install from npmjs.com. The workflow fails if this `version` doesn't match the release tag, and it can also be run by hand from the Actions tab.

## License

MIT
