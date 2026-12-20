# Roadmap

AdminX is in early development. This is the plan, grouped by milestone; the [milestones on GitHub](https://github.com/Dilli-Raj-Timalsina/AdminX/milestones) always have the current state. Priorities can change, so comment on an issue if it matters to you.

Issues labelled [`ai`](https://github.com/Dilli-Raj-Timalsina/AdminX/labels/ai) make AdminX work for AI agents as well as people. [AdminX and AI agents](docs/ai.md) explains that direction.

## v0.2: a modern, tested core

Current dependencies, tests against a real database and browser, one definition per entity, server-side pagination, and form inputs for every field type.

- [#1](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/1) Upgrade the admin panel to Next.js 16 and React 19
- [#2](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/2) Define each entity once and share it between the API and the admin panel
- [#3](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/3) Paginate, sort and filter list endpoints on the server
- [#4](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/4) Add automatic created_at and updated_at timestamps
- [#5](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/5) Run integration tests against a real Postgres in CI
- [#6](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/6) Add end-to-end browser tests for the admin panel
- [#7](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/7) Migrate to Zod 4
- [#10](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/10) Support number, date, JSON and multi-select fields in the admin forms

## v0.3: data modeling

Relations, migrations, an entity designer that saves, and production Docker images.

- [#8](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/8) Relations: foreign keys, nested reads and relation inputs
- [#9](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/9) Migrate the database when entity definitions change
- [#11](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/11) Save entities created in the entity designer
- [#12](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/12) Add production Dockerfiles and a deployment guide
- [#24](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/24) Publish a JSON Schema for entity definitions
- [#25](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/25) Generate entities from a plain-language description in the designer
- [#36](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/36) Filter list endpoints by ranges, sets and text, not only exact values
- [#15](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/15) Ship AdminX as an installable Express package and CLI, brought forward from v1.0

## v0.4: auth and extensibility

Authentication, role-based permissions, lifecycle hooks and custom endpoints.

- [#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13) Authentication and role-based access control
- [#14](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/14) Lifecycle hooks and custom endpoints
- [#27](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/27) Authenticate MCP requests
- [#26](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/26) Let agents propose and apply entity changes over MCP

## v1.0: AdminX in any Express app

A stable entity format and API, a typed client SDK, and the agent workflow as a plugin. The installable package and CLI (#15) came early.

- [#16](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/16) Generate a typed client SDK from the OpenAPI spec
- [#31](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/31) Ship the AdminX agent workflow as a Claude Code plugin

## Good first issues

Small, well-described tasks for new contributors. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

- [#17](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/17) Log HTTP requests with pino-http
- [#18](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/18) Rename "defination" to "definition" in file names and URLs
- [#19](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/19) Replace the hard-coded profile in the sidebar
- [#20](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/20) Give list pages a header, a create button and an empty state
- [#21](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/21) Automate dependency updates
- [#28](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/28) Serve /llms.txt describing the API
- [#29](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/29) Add a "Connect an AI agent" page to the admin panel

## Help wanted

Larger tasks that are ready to build.

- [#30](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/30) Expose the OpenAPI document and entity definitions as MCP resources

Have an idea that isn't here? [Open a feature request](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/new/choose).
