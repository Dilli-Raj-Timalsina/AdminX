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
npm run db:up   # Postgres 17 on localhost:5433 (needs Docker)
npm run dev     # the admin panel on http://localhost:8080/admin
```

You need Node.js 22 or later, and Docker for the database. To use a Postgres database of your own, point `DATABASE_URL` in `.env` at it and skip `db:up`.

## What it does

1. Creates a project that depends on [`adminxjs`](https://www.npmjs.com/package/adminxjs): `adminx.config.ts`, an example entity in `entities/products.ts`, a `docker-compose.yml` for the database, a `README.md`, and an `AGENTS.md` that tells coding agents how to add entities.
2. Names the project after the folder, and writes `.env` from `.env.example`.
3. Runs `git init`, installs the dependencies with the package manager you ran it with (npm, pnpm, Yarn or Bun), and makes a first commit.

## Options

| Option | Does |
| --- | --- |
| `--no-install` | Skip installing the dependencies |
| `--no-git` | Skip `git init` and the first commit |
| `-y`, `--yes` | Don't ask; use `my-adminx-app` when no folder is given |
| `-v`, `--version` | Print the version |
| `-h`, `--help` | Print the help |

Each version of create-adminx creates a project for the `adminxjs` release with the same number.

## Developing create-adminx

`project/` holds the project it creates. Its `adminx.config.ts` and `entities/products.ts` are what `adminx init` writes; a test in `packages/adminx` fails when they differ. `scripts/pack-template.mjs` builds `template/` from `project/` before `npm pack` and `npm publish`: it adds the repository's `docker-compose.yml`, sets the `adminxjs` version from `packages/adminx/package.json`, and points the docs links at that release. `npm test` in this folder packs the template and runs the tests. CI also creates a project and checks it against the packed `adminxjs`.

To release, set `version` here to the repository's version, then, once that version of `adminxjs` is on npm, from this folder:

```sh
npm publish
```

Publishing a GitHub release also publishes a copy to GitHub Packages, as `@dilli-raj-timalsina/create-adminx`, through `.github/workflows/publish-github-packages.yml`. That copy lists the package on the repository page; people still install from npmjs.com. The workflow fails if this `version` doesn't match the release tag, and it can also be run by hand from the Actions tab.

## License

MIT
