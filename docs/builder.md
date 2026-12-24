# Builder MCP server

`adminx mcp` is an MCP server that lets an AI agent add entities to your project and change them. The agent describes the entities it wants, sees exactly what they would do, and AdminX writes them once you approve. You get the table, the REST API, the docs, the admin pages and the agent tools from one sentence, and the only thing that changes in your project is a reviewable JSON file per entity.

- [Set it up](#set-it-up)
- [Use it](#use-it)
- [Tools](#tools)
- [Your approval](#your-approval)
- [What it can't do](#what-it-cant-do)
- [The two MCP servers](#the-two-mcp-servers)
- [Troubleshooting](#troubleshooting)

## Set it up

You need a project with an `adminx.config.ts` whose `entities` list a folder for [JSON definitions](entities.md#in-a-json-file), such as `entities: [products, "./entities"]`. `npm create adminx` and `adminx init` set that up.

**Claude Code:** run this in the project's folder:

```sh
claude mcp add adminx-builder -- npx adminx mcp
```

To share it with everyone working on the project, add it to `.mcp.json` at the project root instead:

```json
{
  "mcpServers": {
    "adminx-builder": { "command": "npx", "args": ["adminx", "mcp"] }
  }
}
```

**Other clients:** add a local (stdio) server with the command `npx` and the arguments `adminx mcp`. The client has to start it in the project's folder. If it starts servers somewhere else, name the config file: `npx --prefix /path/to/project adminx mcp --config /path/to/project/adminx.config.ts`.

The client starts and stops the server. It needs no port, no database and no running app.

## Use it

Keep `npx adminx dev` running, and ask for what you need:

> Add patients, doctors and appointments for a small clinic.

The agent previews the definitions and corrects any mistakes AdminX finds in them. Then your client shows AdminX's question:

```text
- Create entities/patients.json, table "patients": id, name, born_on, created_at, updated_at.
- Create entities/doctors.json, table "doctors": id, name, specialty, created_at, updated_at.
- Create entities/appointments.json, table "appointments": id, patient_id → patients (deleted together), doctor_id → doctors, starts_at, status, created_at, updated_at.
```

An arrow shows whose id a column holds ([Relations](entities.md#relations)). "Deleted together" means that deleting a patient deletes their appointments too.

Once you accept, AdminX writes the three files. `adminx dev` restarts by itself and creates the tables, and the admin panel shows the new entities. Review the files and commit them like any other code.

## Tools

There are four, however many entities the project has, so they take little of the agent's context.

| Tool | Does |
| --- | --- |
| `describe_project` | Lists the entities, with their columns and the file each is defined in, and any problems in the definitions |
| `get_entity` | Returns one entity's whole definition, to edit |
| `preview_entities` | Checks new or changed definitions and returns what they would do. Writes nothing. |
| `apply_preview` | Writes the files of a preview, once you approve |

`preview_entities` takes whole definitions, one or many, in the format of a [JSON file](entities.md#in-a-json-file). Its input schema is AdminX's own [JSON Schema](entities.md#in-a-json-file), so the agent knows every option. For each entity it returns the file, the REST path, the admin page and the names of the tools. For a new one it also returns the SQL of its table and indexes, and for a change what's different, such as `adds the column phone (VARCHAR(255))`.

If a definition has mistakes, the result lists [all of them](entities.md#checks), each with its place and what to write instead:

```text
Nothing was previewed, because of 2 problems:
- entities[1], name: unknown property. Did you mean "key"?
- entities[1], field "name", dbConfig.type: "string" isn't a column type. Did you mean varchar?
```

The new definitions are checked together with the ones the project has. So they can refer to those, and two entities can't end up with the same table.

## Your approval

`apply_preview` asks you before it writes, through your MCP client ([elicitation](https://modelcontextprotocol.io/specification/latest/client/elicitation)). AdminX composes the question from the file names, the column names and the SQL, so it shows what will happen and not what the agent says will happen.

- **Only what was previewed is written.** If the project changed after the preview, even while you were reading the question, nothing is written and the agent has to preview again.
- **Declining or closing the question writes nothing**, and tells the agent to ask you what to change.
- **If your client can't show questions, nothing is written.** You can save the definitions yourself, or start the server with `--yes`: `npx adminx mcp --yes`. AdminX then doesn't ask, so approving is up to your client, which may ask before it runs a tool. `apply_preview` is marked as destructive for that reason.

The approval keeps you informed about what this server does. It doesn't limit the agent itself: a coding agent that can edit files can also edit the definitions directly.

## What it can't do

- **It never touches the database.** It only writes definition files, and AdminX creates the missing tables when it starts. With [`syncTables: false`](configuration.md#options), `npx adminx migrate --dry-run` prints the SQL for your own migrations.
- **It doesn't change tables that exist.** [`adminx migrate`](migrations.md) does. When a change affects a table's columns, the preview and the question say so. The agent is told to run `npx adminx migrate --dry-run`, show you what it would change, and migrate only once you agree.
- **It doesn't edit code.** It shows entities defined with `defineEntity` but can't change them. Functions such as `saveOptions.validate` need code too.
- **It doesn't delete entities.** Delete the file yourself. The table and its rows stay in the database.

## The two MCP servers

| | Builder | [Your app's server](mcp.md) |
| --- | --- | --- |
| Changes | The data model | The data |
| Runs | On your machine, started by your MCP client | In your app, at `/mcp` |
| Tools | Four | Six per entity |
| Needs | The project's folder | The running app and its database |

They work well together: the builder adds `patients`, and the app's server then has `patients_create` to fill it. Reconnect the client to `/mcp` to see a new entity's tools.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| `No adminx.config.ts in …` | The client started the server in another folder. Pass `--config` as shown in [Set it up](#set-it-up). |
| `… doesn't list a folder for JSON definitions` | Create the folder, and add it to `entities` in `adminx.config.ts`, as in `entities: [products, "./entities"]`. The next call sees it. |
| Nothing happens when you run `adminx mcp` in a terminal | It's waiting for an MCP client. Add it to your client instead. |
| The server doesn't start | Run `npx adminx check` in the project's folder to see whether AdminX is installed and the config loads. The server's log, including what the config prints, goes to standard error, which clients keep in their MCP logs. |
