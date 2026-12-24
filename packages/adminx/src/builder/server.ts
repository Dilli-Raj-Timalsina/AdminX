import {
  CLIENT_CAPABILITIES_META_KEY,
  type CallToolResult,
  type ClientCapabilities,
  type InputRequiredResult,
  McpServer,
  type ServerContext,
  type StandardSchemaWithJSON,
  inputRequired,
  inputResponse,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import type { AdminxConfig } from "@/config";
import { entityJsonSchema } from "@/entities/schema";
import { displayPath } from "@/load-entities";
import { failure, success } from "@/mcp/tool-result";
import { toolSchema } from "@/mcp/tool-schema";
import { VERSION } from "@/version";
import {
  HOW_TO_MIGRATE,
  type Preview,
  approvalQuestion,
  describePreview,
  previewDefinitions,
  writePreview,
} from "./preview";
import { BuilderError, type Project, keyOf, problemLines, readProject, resolveIfValid } from "./project";

const INSTRUCTIONS = `AdminX turns entity definitions into Postgres tables, a REST API, API docs, an admin panel and MCP tools. These tools add entities to the project in this folder, and change them. They write definition files, and never touch the database.

1. Call describe_project to see the entities it has.
2. Work out the entities the person needs. Name them in the plural, such as "patients". Leave out what AdminX adds: the id, the column names and the labels. Set dbConfig.timestamps unless the rows don't need them. When a record belongs to one of another entity, give it a field with references, such as { "key": "doctorId", "dbConfig": { "type": "uuid", "references": "doctors" } }: the database then keeps the ids right, and people pick the record by its name.
3. Call preview_entities with all of them at once. Fix every problem it lists, and call it again.
4. Tell the person in a few words what would be created, and call apply_preview. AdminX asks them to approve it.

To change an entity, call get_entity, edit the definition it returns, and preview the whole definition. A table that already exists stays as it is until you migrate it: ${HOW_TO_MIGRATE}.

To read or change the rows, use the running app's own MCP server, at /mcp unless the project moved it. It has tools for each entity, and gets a new entity's once the app has restarted.`;

type LoadConfig = () => Promise<{ config: AdminxConfig; path: string }>;

export type BuilderOptions = {
  /** Loads the project's config. It's called for each tool call, so changes to the project are seen. */
  load: LoadConfig;
  /** Write what the agent applies without asking the person. */
  approve?: boolean;
};

const entitiesInput = (): StandardSchemaWithJSON<{ entities: unknown[] }, { entities: unknown[] }> => {
  const { $schema, $id, title, ...entity } = entityJsonSchema();
  const schema = {
    type: "object",
    properties: {
      entities: { type: "array", minItems: 1, items: entity, description: "The definitions, one for each entity." },
    },
    required: ["entities"],
    additionalProperties: false,
  };
  const shape = z.object({ entities: z.array(z.unknown()).min(1) }).strict();
  const { validate } = toolSchema(shape)["~standard"];
  return {
    "~standard": {
      version: 1,
      vendor: "adminx",
      // Only the list is checked here. The definitions get AdminX's own checks, which say how to fix each mistake.
      validate,
      jsonSchema: { input: () => structuredClone(schema), output: () => structuredClone(schema) },
    },
  };
};

/** Whether the client can ask the person a question. A client that says only `elicitation: {}` can. */
const canAsk = (server: McpServer, ctx: ServerContext): boolean => {
  // A 2026-07-28 client says what it can do with each request, and an older one when it connects.
  const envelope = ctx.mcpReq.envelope as { [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities } | undefined;
  const elicitation = (envelope?.[CLIENT_CAPABILITIES_META_KEY] ?? server.server.getClientCapabilities())?.elicitation;
  return elicitation !== undefined && (elicitation.form !== undefined || elicitation.url === undefined);
};

const afterWriting = ({ paths, syncTables }: Project, { changes }: Preview): string =>
  [
    syncTables
      ? "If `adminx dev` is running, it restarts by itself and creates the tables that are missing. Otherwise, restart the app that serves AdminX, or start it with `npx adminx dev`."
      : "This project doesn't let AdminX create its tables (syncTables is false), so change the database the way the project does before the app restarts. `npx adminx migrate --dry-run` prints the SQL for that.",
    ...(syncTables && changes.some(({ tableDiffers }) => tableDiffers)
      ? [`Also change the tables that exist: ${HOW_TO_MIGRATE}.`]
      : []),
    ...(paths.mcp
      ? [`The app's own MCP server, at ${paths.mcp}, has the new tools once the client reconnects to it.`]
      : []),
  ].join(" ");

/** Previews kept, so that a long conversation doesn't fill the memory. */
const MAX_PREVIEWS = 50;

/** The MCP server behind `adminx mcp`: a fixed set of tools, however many entities the project has. */
export const createBuilderServer = ({ load, approve = false }: BuilderOptions) => {
  const server = new McpServer(
    {
      name: "adminx-builder",
      title: "AdminX builder",
      version: VERSION,
      websiteUrl: "https://github.com/Dilli-Raj-Timalsina/AdminX",
    },
    { instructions: INSTRUCTIONS },
  );
  /** The definitions of each preview, by its id. */
  const previews = new Map<string, unknown[]>();

  const withProject = async <T extends CallToolResult | InputRequiredResult>(use: (project: Project) => T) => {
    try {
      const { config, path } = await load();
      return use(readProject(config, path));
    } catch (error) {
      // A BuilderError is for the agent to put right. Anything else may be AdminX's own mistake, so it's logged too.
      if (!(error instanceof BuilderError)) console.error(error);
      return failure((error as Error).message);
    }
  };

  server.registerTool(
    "describe_project",
    {
      title: "Describe the project",
      description:
        "List the project's entities, with their columns and the file each is defined in, and any problems in their definitions. Call this first.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      withProject(({ configFile, folder, found }) => {
        const problems = problemLines(found);
        return success({
          config: displayPath(configFile),
          ...(folder && { folder: displayPath(folder) }),
          entities: found.map(({ definition, file }) => {
            const entity = resolveIfValid(definition);
            return {
              key: keyOf(definition) ?? null,
              definedIn: file ? displayPath(file) : "code",
              ...(entity && {
                table: entity.dbConfig.tableName,
                columns: Object.fromEntries(
                  entity.fields.map(({ dbConfig: { columnName, type, references } }) => [
                    columnName,
                    references ? `${type} references ${references}` : type,
                  ]),
                ),
              }),
            };
          }),
          ...(problems.length && { problems }),
        });
      }),
  );

  server.registerTool(
    "get_entity",
    {
      title: "Get an entity's definition",
      description:
        "Get an entity's whole definition as it's written, to change it: edit the definition and pass it to preview_entities.",
      inputSchema: toolSchema(z.object({ key: z.string().describe('The entity\'s key, such as "tasks".') }).strict()),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ key }) =>
      withProject(({ found }) => {
        const match = found.find(({ definition }) => keyOf(definition) === key);
        if (!match) {
          const keys = found.map(({ definition }) => keyOf(definition)).filter(Boolean);
          throw new BuilderError(
            `There's no entity "${key}". ${keys.length ? `The entities are ${keys.join(", ")}.` : "The project has no entities yet."}`,
          );
        }
        return success({
          definedIn: match.file ? displayPath(match.file) : "code",
          ...(!match.file && {
            note: "It's defined in the project's code, so preview_entities can't change it, and functions such as saveOptions.validate are left out here. Edit the file that defines it instead.",
          }),
          definition: match.definition,
        });
      }),
  );

  server.registerTool(
    "preview_entities",
    {
      title: "Preview entities",
      description:
        "Check new or changed entity definitions, and see what they would do: the files, the SQL of new tables, the API paths, the admin pages and the tools. Writes nothing. Give the whole definition of each entity, and all entities that belong together in one call. Returns a preview id for apply_preview.",
      inputSchema: entitiesInput(),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ entities }) =>
      withProject((project) => {
        const preview = previewDefinitions(project, entities);
        const changed = preview.changes.some(({ action }) => action !== "none");
        if (changed) {
          previews.delete(preview.id);
          previews.set(preview.id, entities);
          if (previews.size > MAX_PREVIEWS) previews.delete(previews.keys().next().value as string);
        }
        return success({
          ...describePreview(preview, project),
          next: changed
            ? "Nothing is written yet. Tell the person what this would do, then call apply_preview with the preview id."
            : "The project already has these definitions, so there's nothing to apply.",
        });
      }),
  );

  /** Asks the person to approve the preview. Undefined means they did. */
  const askPerson = (preview: Preview, ctx: ServerContext): CallToolResult | InputRequiredResult | undefined => {
    if (approve) return undefined;
    if (!canAsk(server, ctx)) {
      return failure(
        "Nothing was written: this needs the person's approval, and their MCP client can't show the question. Tell them, and let them choose: they can save the definitions themselves in the files that the preview names, or add \"--yes\" to the arguments of the adminx mcp command in their client's settings, which leaves the approval to the client. Don't change that setting yourself.",
      );
    }
    const answer = inputResponse(ctx.mcpReq.inputResponses, "approval");
    if (answer.kind === "missing") {
      const question = inputRequired.elicit({
        message: approvalQuestion(preview),
        // No fields: the person only accepts or declines.
        requestedSchema: { type: "object", properties: {} },
      });
      return inputRequired({ inputRequests: { approval: question } });
    }
    if (answer.kind === "elicit" && answer.action === "accept") return undefined;
    return failure(
      answer.kind === "elicit" && answer.action === "decline"
        ? "Nothing was written: the person declined. Ask what they'd like to change before you try again."
        : "Nothing was written: the person closed the question without an answer. Ask whether they want this before you try again.",
    );
  };

  server.registerTool(
    "apply_preview",
    {
      title: "Apply a preview",
      description:
        "Write the definition files of a preview, once the person approves. AdminX asks them. Only what was previewed is written.",
      inputSchema: toolSchema(
        z.object({ preview: z.string().describe("The preview id that preview_entities returned.") }).strict(),
      ),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ preview: id }, ctx) =>
      withProject((project) => {
        const entities = previews.get(id);
        if (!entities) throw new BuilderError(`There's no preview "${id}". Call preview_entities to get one.`);
        // Also after the person's answer: the project may have changed while they were reading.
        const preview = previewDefinitions(project, entities);
        if (preview.id !== id) {
          throw new BuilderError(
            "Nothing was written: the project has changed since this preview. Call preview_entities again.",
          );
        }
        const refusal = askPerson(preview, ctx);
        if (refusal) return refusal;
        const written = writePreview(preview);
        previews.delete(id);
        return success({ written, next: afterWriting(project, preview) });
      }),
  );

  return server;
};
