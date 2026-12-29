# AdminX and AI agents

AdminX's promise is one definition, every surface: describe a data model once and get the Postgres table, the REST API, the API docs and the admin panel. AI agents take that further in two directions. They can write the definition from a plain description, and they can use everything AdminX generates.

The goal is that a person describes what they need, reviews what an agent proposes, and gets the table, API, docs, admin panel and agent tools in one step.

- [What works today](#what-works-today)
- [Try it](#try-it)
- [Principles](#principles)
- [Roadmap](#roadmap)

## What works today

| An agent can | Through |
| --- | --- |
| **Build:** add or change an entity end to end | [`AGENTS.md`](../AGENTS.md), which tells any coding agent (Claude Code, Cursor, Codex, Copilot and others) how the repository works and how to add an entity. In Claude Code, the `/add-entity` skill runs the whole procedure. A definition can be a [JSON file](entities.md#in-a-json-file), with a JSON Schema in the package, and `adminx check` lists [every mistake and how to fix it](entities.md#checks) in one pass. |
| **Propose:** add or change entities, with your approval | The [builder](builder.md), a local MCP server (`npx adminx mcp`). An agent previews the files, the SQL, the API paths and the tools, and AdminX writes the definitions once you accept. |
| **Adopt:** serve a database that's there already | [`adminx pull`](existing-database.md) writes the definitions from its tables, and says what it left out and why. An agent can then improve them, with better labels, help texts and rules, and `adminx check` finds its mistakes. `--dry-run` prints them without writing. |
| **Migrate:** change tables that have data, with your approval | [`adminx migrate`](migrations.md#for-ai-agents). `--dry-run` prints the SQL without running it. When only a person can decide something, such as whether a field was renamed, the output says what to ask and which option gives the answer. |
| **Operate:** read and change data | The [MCP endpoint](mcp.md) at `/mcp`, which gives every entity six tools that use the REST API's validation, including filters and aggregates. One call can also read the [records that others refer to](api.md#related-records), such as each appointment's doctor. |
| **Understand:** learn the data model and the API | `describe_entities`, which also says [which entities refer to which](mcp.md#tools) and what deleting a record does; [`/llms.txt`](api.md#for-language-models), a markdown summary of every entity, its fields, filters and tools; OpenAPI `operationId`s that match the MCP tool names; the field labels, help text and value formats in the tool schemas and the OpenAPI document; and the MCP [resources](mcp.md#resources) `adminx://openapi.json` and `adminx://entities/{table}` |

## Try it

In a project that uses AdminX, with [Claude Code](https://claude.com/claude-code) and `npx adminx dev` running:

1. Connect the MCP server:

   ```sh
   claude mcp add --transport http adminx http://localhost:8080/mcp
   ```

2. Add an entity from a description:

   ```text
   /add-entity tasks with a title, a status (todo, doing or done) and a due date
   ```

   The agent writes the definition, as a JSON file in `entities/` if `adminx.config.ts` lists that folder, runs `adminx check`, and calls the new endpoints. `adminx dev` restarts and creates the `tasks` table.

   The `/add-entity` skill lives in this repository's [`.claude/skills/`](../.claude/skills/add-entity/SKILL.md). Copy it into your project's `.claude/skills/` to use it there; without it, ask for the same thing in plain words.

3. Reconnect the MCP server so the agent sees the new `tasks_*` tools, then ask it to *"add three sample tasks due next week"*.

Other agents read `AGENTS.md` and can follow the same steps by hand.

Or let the agent work through the [builder](builder.md), which checks and previews its definitions and asks you before it writes them. It needs no skill and works with any MCP client:

```sh
claude mcp add adminx-builder -- npx adminx mcp
```

## Principles

These guide the AI work in AdminX. Proposals that break one should say why.

1. **One definition, every surface.** Tables, validation, routes, OpenAPI, MCP tools and admin pages all come from the entity definition. An agent changes one thing and every surface follows, so nothing drifts.
2. **No side door for agents.** MCP tools call the same Zod schemas and the same `CrudService` as the REST API. There's one path to secure and one set of rules to learn.
3. **Errors are instructions.** Validation errors name the field and the rule that failed, and definition errors name the property and what to write instead, so an agent can fix its call or its definition without asking a person.
4. **People approve the model.** Agents propose definitions as code changes, or through the [builder](builder.md), which shows a person what would change and writes it only when they accept. Drafts in the designer come next ([#25](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/25)). A change that can lose data needs a person to confirm it.
5. **Safe by default.** `/mcp` answers only to known hosts and refuses requests from other sites' pages. Neither the REST API nor `/mcp` should be exposed publicly before authentication lands ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13), [#27](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/27)).

## Roadmap

| When | Work |
| --- | --- |
| Done | [#29](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/29) A "Connect an AI agent" page in the admin panel · [#30](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/30) MCP resources for the OpenAPI document and entity definitions · [#24](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/24) Entity definitions as JSON, with a JSON Schema and a checker |
| v0.3 | [#25](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/25) Generate entities from a plain-language description in the designer |
| v0.4 | [#27](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/27) Authenticate MCP requests · [#26](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/26) Let agents propose and apply entity changes over MCP. The [builder](builder.md) does it on a developer's machine; doing it in a running app needs permissions. |
| v1.0 | [#31](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/31) Ship the agent workflow as a Claude Code plugin |

Each step builds on the core roadmap: [migrations](migrations.md) and [relations](entities.md#relations), which are done, definitions stored as data ([#11](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/11)) and authentication ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)). The [roadmap](../ROADMAP.md) lists everything by milestone.
