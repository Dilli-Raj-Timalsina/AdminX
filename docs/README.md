# AdminX documentation

- [Entity definitions](entities.md): every option, in TypeScript or JSON, the checks and defaults, column types, validation rules, indexes and relations
- [Configuration](configuration.md): `adminx.config.ts`, the database, environment variables, mounting in an Express app, and the standalone server
- [Use a database you already have](existing-database.md): write the definitions from its tables with `adminx pull`
- [CLI](cli.md): `init`, `pull`, `dev`, `start`, `migrate`, `check`, `generate` and `mcp`
- [Migrations](migrations.md): change tables that have data when their definitions change
- [Deployment](deployment.md): the Docker image, environment variables, the health check and reverse proxies
- [Generated API](api.md): endpoints, filters, related records, aggregates, CSV export and import, responses and errors
- [MCP server](mcp.md): connect AI agents to every entity's tools
- [Builder MCP server](builder.md): let AI agents add and change entities, with your approval
- [AdminX and AI agents](ai.md): what agents can do today, the principles behind it, and the roadmap
- [Architecture](architecture.md): how definitions become tables, routes and admin pages
- [Library guide](../packages/adminx/GUIDE.md): how the `adminxjs` package works, file by file, and how to extend it
- [Admin panel guide](../packages/admin-ui/README.md): pages, data flow, forms and tables, and how to extend them

New to AdminX? Start with the [quick start](../README.md#quick-start). Want to help? Read [CONTRIBUTING.md](../CONTRIBUTING.md).
