import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import { swaggerUiDir } from "@/assets";
import { resolveConfig } from "@/config";
import { generateSql } from "@/core/table-definition";
import { findEntityWarnings } from "@/entities";
import { SWAGGER_UI_FILES, docsPageHtml, swaggerInitializer } from "@/openapi/docs-ui";
import { generateOpenApiDocument } from "@/openapi/document";
import { generateReference } from "@/openapi/reference";
import { startServer } from "@/server";
import { VERSION } from "@/version";
import { dev } from "./dev";
import { init } from "./init";
import { formatListenError } from "./listen-error";
import { isDefinitionError, loadConfig, loadEnv } from "./load";
import { mcp } from "./mcp";
import { migrate } from "./migrate";
import { CliError, bold, cyan, dim, green, red, runCommand, yellow } from "./output";
import { pull } from "./pull";

const HELP = `${bold("adminx")} ${dim(VERSION)}: a REST API, API docs, an admin panel and MCP tools from your entity definitions

${bold("Usage")}
  adminx <command> [options]

${bold("Commands")}
  init                 Add adminx.config.ts and an example entity to this project
  pull [table...]      Write a definition for each table that the database has already, or for these
  dev                  Run the server, and restart it when files change
  start                Run the server
  migrate              Change the database's tables to match the entity definitions, after you confirm
  generate openapi     Write the OpenAPI document ${dim("(default: openapi.json)")}
  generate docs        Write static API docs: Swagger UI, openapi.json and a Markdown reference ${dim("(default: api-docs/)")}
  generate sql         Print the SQL that creates the tables ${dim("(or write it with --out)")}
  check                Check the entity definitions and list what will be served
  mcp                  Run an MCP server on stdio that lets an AI agent add and change entities

${bold("Options")}
  -c, --config <file>  The config file ${dim("(default: adminx.config.ts, .mts, .cts, .js, .mjs or .cjs)")}
  -p, --port <port>    Port to listen on ${dim("(dev, start; default: PORT or 8080)")}
  -H, --host <host>    Host to listen on ${dim("(dev, start; default: HOST or localhost)")}
  -o, --out <path>     Where to write ${dim("(generate; migrate writes its SQL there instead of running it)")}
      --env-file <file>  Load environment variables from this file ${dim("(default: .env, if there is one)")}
      --force          Replace existing files ${dim("(init)")}
      --js             Write JavaScript instead of TypeScript ${dim("(init; pull when there's no config yet)")}
      --dry-run        Print the SQL instead of running it ${dim("(migrate)")}, or the definitions instead of writing them ${dim("(pull)")}
      --rename <table.old=new>     Rename a column, and keep its values ${dim("(migrate)")}
      --fill <table.column=value>  Give the rows without a value this one ${dim("(migrate)")}
      --drop <table.column>        Delete a column and its values ${dim("(migrate)")}
      --yes            Don't ask you first ${dim("(migrate; mcp when it writes entities)")}
  -h, --help           Show this help
  -v, --version        Show the version

Docs: https://github.com/Dilli-Raj-Timalsina/AdminX#readme`;

const options = {
  config: { type: "string", short: "c" },
  port: { type: "string", short: "p" },
  host: { type: "string", short: "H" },
  out: { type: "string", short: "o" },
  "env-file": { type: "string" },
  force: { type: "boolean" },
  js: { type: "boolean" },
  "dry-run": { type: "boolean" },
  rename: { type: "string", multiple: true },
  fill: { type: "string", multiple: true },
  drop: { type: "string", multiple: true },
  yes: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof options; allowPositionals: true }>>["values"];

const port = (value: string | undefined) => {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 65535)
    throw new CliError(`--port must be a port number, not ${value}`);
  return number;
};

/** A path to show: relative to the project when it's inside it, absolute otherwise. */
const display = (cwd: string, path: string) => {
  const shown = relative(cwd, path);
  return !shown || shown.startsWith("..") || isAbsolute(shown) ? path : shown;
};

const writeOutput = (cwd: string, out: string, content: string) => {
  const path = resolve(cwd, out);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return display(cwd, path);
};

/** Ends the process once everything it printed is out. A pool or a timer in the config would keep it running. */
const exit = (code: number) => {
  process.stdout.write("", () => process.exit(code));
};

const start = async (cwd: string, values: Values) => {
  const loaded = await loadConfig(cwd, values.config);
  const listenPort = port(values.port);
  let running: Awaited<ReturnType<typeof startServer>>;
  try {
    running = await startServer(loaded.config, { port: listenPort, host: values.host });
  } catch (error) {
    const message = formatListenError(error, {
      port: listenPort ?? loaded.config.server?.port ?? Number(process.env.PORT || 8080),
      host: values.host ?? loaded.config.server?.host ?? process.env.HOST ?? "localhost",
    });
    if (message) throw new CliError(message);
    throw error;
  }
  const { url, handler } = running;
  const { paths, entities } = handler;
  const tables = entities.map((entity) => entity.dbConfig.tableName);
  const shown = tables.length > 3 ? `${tables.slice(0, 3).join(", ")}, …` : tables.join(", ");
  const rows = [
    ["Admin panel", paths.admin && `${url}${paths.admin}`],
    ["REST API", `${url}${paths.api}/<table>  ${dim(`(${shown})`)}`],
    ["API docs", paths.docs && `${url}${paths.docs}`],
    ["MCP", paths.mcp && `${url}${paths.mcp}`],
    ["llms.txt", paths.llmsTxt && `${url}${paths.llmsTxt}`],
    ["Health", paths.health && `${url}${paths.health}`],
  ].filter((row): row is [string, string] => Boolean(row[1]));
  console.log(
    `\n  ${bold("AdminX")} ${dim(VERSION)} ${green("ready")} on ${cyan(url)} ${dim(`(${relative(cwd, loaded.path)})`)}\n`,
  );
  for (const [label, link] of rows) console.log(`  ${label.padEnd(12)} ${link}`);
  if (paths.mcp) console.log(dim(`\n  Connect Claude Code: claude mcp add --transport http adminx ${url}${paths.mcp}`));
  console.log("");

  const stop = async () => {
    await running.close();
    process.exit(0);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
};

const generate = async (cwd: string, what: string | undefined, values: Values) => {
  const { config } = await loadConfig(cwd, values.config);
  const resolved = resolveConfig(config);
  const { entities } = resolved;
  const docsInfo = {
    title: resolved.docs.title,
    version: resolved.docs.version,
    description: resolved.docs.description,
  };
  const openapi = () =>
    generateOpenApiDocument(entities, {
      apiPath: resolved.paths.api,
      healthPath: resolved.paths.health ?? false,
      ...docsInfo,
    });

  switch (what) {
    case "openapi": {
      const content = `${JSON.stringify(openapi(), null, 2)}\n`;
      if (values.out === "-") return process.stdout.write(content);
      console.log(`${green("Wrote")} ${writeOutput(cwd, values.out ?? "openapi.json", content)}`);
      return;
    }
    case "sql": {
      const sql = generateSql(entities);
      if (!values.out || values.out === "-") return process.stdout.write(sql);
      console.log(`${green("Wrote")} ${writeOutput(cwd, values.out, sql)}`);
      return;
    }
    case "docs": {
      const out = resolve(cwd, values.out ?? "api-docs");
      const document = openapi();
      const assets = swaggerUiDir();
      if (!assets) throw new CliError("Swagger UI's files are missing from this AdminX install. Reinstall adminxjs.");
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "index.html"), docsPageHtml(resolved.docs.title));
      writeFileSync(join(out, "swagger-initializer.js"), swaggerInitializer(document));
      writeFileSync(join(out, "openapi.json"), `${JSON.stringify(document, null, 2)}\n`);
      for (const file of [...SWAGGER_UI_FILES, "LICENSE", "NOTICE"]) {
        if (existsSync(join(assets, file)))
          copyFileSync(
            join(assets, file),
            join(out, file === "LICENSE" ? "SWAGGER-UI-LICENSE" : file === "NOTICE" ? "SWAGGER-UI-NOTICE" : file),
          );
      }
      const reference = generateReference(entities, {
        title: resolved.docs.title,
        description: resolved.docs.description,
        apiPath: resolved.paths.api,
        mcpPath: resolved.paths.mcp,
      });
      writeFileSync(join(out, "README.md"), reference);
      const dir = display(cwd, out);
      console.log(`${green("Wrote")} API docs to ${dir}/`);
      console.log(`  ${dir}/index.html   Swagger UI, which also works opened from disk`);
      console.log(`  ${dir}/openapi.json OpenAPI 3.0 document, for client generators`);
      console.log(`  ${dir}/README.md    Markdown reference of every endpoint and field`);
      return;
    }
    default:
      throw new CliError(
        "Generate what? Use `adminx generate openapi`, `adminx generate docs` or `adminx generate sql`.",
      );
  }
};

const check = async (cwd: string, values: Values) => {
  const loaded = await loadConfig(cwd, values.config);
  const resolved = resolveConfig(loaded.config);
  const { paths } = resolved;
  console.log(
    `${green("✓")} ${relative(cwd, loaded.path)}: ${resolved.entities.length === 1 ? "1 entity is" : `${resolved.entities.length} entities are`} valid\n`,
  );
  for (const entity of resolved.entities) {
    const { tableName } = entity.dbConfig;
    console.log(
      `  ${bold(entity.display.pluralName.padEnd(16))} ${`${paths.api}/${tableName}`.padEnd(28)} ${dim(`${entity.fields.length} fields`)}`,
    );
  }
  console.log("");
  for (const [label, path] of [
    ["Admin panel", paths.admin],
    ["API docs", paths.docs],
    ["MCP", paths.mcp],
    ["llms.txt", paths.llmsTxt],
    ["Health", paths.health],
  ] as const) {
    console.log(`  ${label.padEnd(16)} ${path ?? dim("off")}`);
  }
  const warnings = findEntityWarnings(resolved.entities);
  if (warnings.length) {
    console.log("");
    for (const warning of warnings) console.log(`  ${yellow("Warning:")} ${warning}`);
  }
};

const main = async () => {
  const { values, positionals } = parseArgs({ options, allowPositionals: true, strict: true });
  const [command, ...rest] = positionals;
  const cwd = process.cwd();

  if (values.version) return console.log(VERSION);
  if (values.help || !command || command === "help") return console.log(HELP);

  if (command !== "init") loadEnv(cwd, values["env-file"]);

  switch (command) {
    case "init":
      return init(cwd, { force: values.force, js: values.js });
    case "dev": {
      // The child gets the same arguments, minus the command.
      const args = process.argv.slice(2).filter((arg) => arg !== "dev");
      return dev(cwd, process.argv[1], args);
    }
    case "start":
      return start(cwd, values);
    case "pull": {
      const { config, js, "dry-run": dryRun } = values;
      return exit(await pull(cwd, rest, { config, js, dryRun }));
    }
    case "migrate": {
      if (rest.length) {
        throw new CliError(
          `Nothing was changed. This migrates every table, and can't be limited to "${rest.join(" ")}".`,
        );
      }
      const { config, rename, fill, drop, yes } = values;
      const out = values.out ?? (values["dry-run"] ? "-" : undefined);
      const write = (sql: string) => {
        if (out !== "-") return writeOutput(cwd, out as string, sql);
        process.stdout.write(sql);
        return undefined;
      };
      return exit(await migrate(cwd, { config, rename, fill, drop, yes, ...(out && { write }) }));
    }
    case "generate":
      return generate(cwd, rest[0], values);
    case "check":
      return check(cwd, values);
    case "mcp":
      return mcp(cwd, { config: values.config, approve: values.yes });
    default:
      throw new CliError(`Unknown command "${command}". Run \`${runCommand()} --help\` to see the commands.`);
  }
};

main().catch((error: unknown) => {
  if (
    error instanceof CliError ||
    isDefinitionError(error) ||
    (error as { code?: string })?.code?.startsWith("ERR_PARSE_ARGS")
  ) {
    console.error(red((error as Error).message));
  } else if (
    error instanceof Error &&
    /Could not (?:prepare|read) the database tables|AdminX needs a Postgres database/.test(error.message)
  ) {
    console.error(
      `${red(error.message)}\n${dim("Check that Postgres is running and that DATABASE_URL in .env points at it.")}`,
    );
  } else {
    console.error(error);
  }
  process.exit(1);
});
