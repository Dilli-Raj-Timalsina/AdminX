import { Router } from "express";

import { LIST_PAGE_SIZE } from "@/core/crud-schema";
import { type IEntity, describeDeletion, describeRules } from "@/entities";
import { perMountPath } from "@/http/per-mount";
import { describeEntity } from "@/mcp/server";
import { tableCell } from "./markdown";

export type LlmsTxtOptions = {
  /** The file's heading. Default: "AdminX API". */
  title?: string;
  /** The REST API's path. Default: "/api". */
  apiPath?: string;
  /** Swagger UI's path, or null when the docs are turned off. Default: "/api-docs". */
  docsPath?: string | null;
  /** The MCP endpoint's path, or null when it's turned off. Default: "/mcp". */
  mcpPath?: string | null;
};

const code = (text: string) => `\`${text}\``;

/**
 * The API as an llms.txt file (https://llmstxt.org): a short markdown summary that language models read before the
 * longer OpenAPI document. It describes every entity the way describe_entities does, so a newly registered entity
 * appears on its own. Links are paths on this server, so the file never repeats a Host header back.
 */
export const generateLlmsTxt = (
  entities: IEntity[],
  { title = "AdminX API", apiPath = "/api", docsPath = "/api-docs", mcpPath = "/mcp" }: LlmsTxtOptions = {},
): string => {
  const mcp = mcpPath !== null;
  const described = entities.map((entity) => describeEntity(entity, { apiPath, entities }));
  const areConnected = described.some(({ fields }) => fields.some(({ references }) => references));
  const lines: string[] = [
    `# ${title}`,
    "",
    `> A REST API over a Postgres database, generated from entity definitions: ${described.map(({ pluralName }) => pluralName).join(", ")}. Each entity can be listed, aggregated, read, created, updated and deleted${mcp ? ", over REST or as MCP tools," : ""} with the same validation.`,
    "",
    "Paths are relative to this server. Requests and responses are JSON, except for the CSV of exports and imports.",
    "",
    "- Every JSON response is `{ success, message, responseObject, statusCode }`. A 400 or 409 lists the inputs at fault in `responseObject.errors`, each with the request part, the field and a message.",
    `- List: \`GET ${apiPath}/<table>?page=1&pageSize=25&sort=-created_at,name&search=text\` returns \`{ rows, total, page, pageSize }\`. \`pageSize\` is ${LIST_PAGE_SIZE.max} at most, and a leading \`-\` sorts descending.`,
    "- Filter a list or an aggregate by column: `?column=value` matches exactly, and `?column[operator]=value` compares with `ne`, `gt`, `gte`, `lt`, `lte`, `in` (values separated by commas), `contains` (text, ignoring case), `has` (multi-select options) or `null` (`true` or `false`). The tables below list each field's operators.",
    `- Aggregate: \`GET ${apiPath}/<table>/aggregate?groupBy=column,date_column:month&sum=column&avg=column&min=column&max=column&sort=-count\` returns \`{ groups: [{ group, count, sum, avg, min, max }], hasMore }\`. Date columns group by year, quarter, month, week or day; for \`timestamptz\` columns, \`timeZone=Asia/Kathmandu\` sets the time zone of those periods.`,
    ...(areConnected
      ? [
          "- A field that refers to another record holds its id. `include` puts the records themselves into the rows of a list, the groups of an aggregate or a single record, by the names in the tables below: `?include=author,editor`. Lists also sort by those names, and `search` looks in the names of the records.",
        ]
      : []),
    `- Create with \`POST ${apiPath}/<table>\` and a JSON body, change with \`PATCH ${apiPath}/<table>/{id}\` and only the fields to change, and delete with \`DELETE ${apiPath}/<table>/{id}\`.`,
    `- Many rows at once: \`GET ${apiPath}/<table>/export\` takes the list's filters, \`search\` and \`sort\`, and returns every matching row as CSV. \`POST ${apiPath}/<table>/import\` with \`Content-Type: text/csv\` creates a record for each row of a CSV file whose first row names the columns, all of them or none. With \`?existing=update\`, a row changes the record that has its id already.`,
  ];
  if (docsPath !== null || mcp) lines.push("", "## Docs", "");
  if (docsPath !== null) {
    lines.push(
      `- [OpenAPI document](${docsPath}/openapi.json): every endpoint, parameter and schema. Each operation's operationId is <table>_<action>, such as \`users_list\`${mcp ? ", the name of the matching MCP tool. Exports and imports have none" : ""}.`,
      `- [Swagger UI](${docsPath}/): the same document, to try requests in a browser`,
    );
  }
  if (mcp) {
    lines.push(
      `- [MCP endpoint](${mcpPath}): Streamable HTTP, with a tool for each operation below. Call \`describe_entities\` first.`,
    );
  }
  lines.push("", "## Entities");

  for (const { pluralName, description, table, tools, fields } of described) {
    lines.push("", `### ${pluralName}`, "");
    if (description) lines.push(description, "");
    const rest = `${apiPath}/${table}`;
    lines.push(
      `- REST: ${[rest, `${rest}/aggregate`, `${rest}/export`, `${rest}/import`, `${rest}/{id}`].map(code).join(", ")}`,
    );
    if (mcp) lines.push(`- MCP tools: ${tools.map(code).join(", ")}`);
    const entity = entities.find(({ dbConfig }) => dbConfig.tableName === table);
    const onDelete = entity ? describeDeletion(entity, entities) : [];
    if (onDelete.length) lines.push(`- Deleting one: ${onDelete.join(" ")}`);
    lines.push("", "| Field | Label | Type | On create | Filters | Notes |", "| --- | --- | --- | --- | --- | --- |");
    for (const field of fields) {
      const onCreate = field.generated ? "generated" : field.requiredOnCreate ? "required" : "optional";
      const notes = [
        field.primaryKey && "primary key",
        field.unique && !field.primaryKey && "unique",
        field.nullable && "can be null",
        field.default !== undefined && `${code(JSON.stringify(field.default))} by default`,
        field.references &&
          `the id of a record in ${field.references.table}, read with include=${field.references.include}`,
        field.options && `${field.multiple ? "a list of" : "one of"} ${field.options.join(", ")}`,
        ...describeRules(field.rules, code),
        field.helpText,
      ].filter(Boolean);
      const row = [
        code(field.column),
        field.label,
        field.type,
        onCreate,
        (field.operators ?? []).join(", "),
        notes.join("; "),
      ];
      lines.push(`| ${row.map(tableCell).join(" | ")} |`);
    }
  }
  return `${lines.join("\n")}\n`;
};

/**
 * Serves the llms.txt file. Its links include the path AdminX is mounted at, so the file is built once for each
 * mount path, the first time it's asked for there.
 */
export const createLlmsTxtRouter = (
  entities: IEntity[],
  { path, apiPath, docsPath, mcpPath, title }: Required<LlmsTxtOptions> & { path: string },
): Router => {
  const forMount = perMountPath((mount) => {
    const prefix = (value: string | null) => (value === null ? null : `${mount}${value}`);
    return generateLlmsTxt(entities, {
      title,
      apiPath: `${mount}${apiPath}`,
      docsPath: prefix(docsPath),
      mcpPath: prefix(mcpPath),
    });
  });
  const router = Router();
  router.get(path, (req, res) => {
    res.type("text/markdown; charset=utf-8").send(forMount(req.baseUrl));
  });
  return router;
};
