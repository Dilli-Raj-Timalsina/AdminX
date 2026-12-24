import { createInterface } from "node:readline";

import { resolveConfig } from "@/config";
import { createDatabase, reasonOf } from "@/core/database";
import { MigrationError, type Problem, type TableComparison } from "@/migrate/compare";
import { type Migration, applyMigration, changesOf, planMigration } from "@/migrate/migration";
import { type RequestOptions, readRequests } from "@/migrate/requests";
import { toSql } from "@/migrate/statement";
import { loadConfig } from "./load";
import { CliError, bold, cyan, dim, green, red, yellow } from "./output";

export type MigrateOptions = RequestOptions & {
  config?: string;
  /** Apply the changes without asking. */
  yes?: boolean;
  /** Write the SQL instead of running it: returns where it went, or undefined when that's standard output. */
  write?: (sql: string) => string | undefined;
};

type Confirm = (question: string) => Promise<boolean>;

const count = (number: number, thing: string) => `${number} ${thing}${number === 1 ? "" : "s"}`;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const indent = (text: string, by: string) => text.replace(/^(?=.)/gm, by);

/** Asks a yes or no question on the terminal. No is the default, and what Ctrl+C and Ctrl+D mean. */
const askOnTerminal: Confirm = (question) =>
  new Promise((resolve) => {
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    let answer: string | undefined;
    terminal.once("SIGINT", () => terminal.close());
    terminal.once("close", () => {
      if (answer === undefined) process.stdout.write("\n"); // The cursor is still behind the question.
      resolve(/^y(es)?$/i.test((answer ?? "").trim()));
    });
    terminal.question(`${question} ${dim("(y/N)")} `, (text) => {
      answer = text;
      terminal.close();
    });
  });

const SYMBOLS = { add: green("+"), change: yellow("~"), delete: red("-") };

const describeProblem = ({ reason, solutions }: Problem): string[] => [
  `      ${capitalize(reason)}.${solutions.length > 1 ? " Either:" : ""}`,
  ...(solutions.length > 1
    ? solutions.map((solution) => `      - ${solution}`)
    : solutions.map((solution) => `      ${capitalize(solution)}`)),
];

/** A table's changes and notes, for people and agents to read. */
const describeTable = ({ table, changes, notes }: TableComparison): string =>
  [
    bold(table),
    ...changes.flatMap(({ kind, summary, problem }) => [
      `  ${problem ? red("x") : SYMBOLS[kind]} ${capitalize(summary)}`,
      ...(problem ? describeProblem(problem) : []),
    ]),
    ...notes.map((note) => dim(`  Note: ${note}`)),
  ].join("\n");

const describe = (migration: Migration): string =>
  migration.tables
    .filter(({ changes, notes }) => changes.length + notes.length > 0)
    .map(describeTable)
    .join("\n\n");

/** The migration as a file of SQL, with what each part does as a comment. */
const toFile = ({ tables }: Migration): string =>
  tables
    .flatMap(({ table, changes }) =>
      changes.map(({ summary, statements }) => [`-- ${table}: ${summary}`, ...statements.map(toSql), ""].join("\n")),
    )
    .join("\n");

/**
 * Makes the database match the entity definitions: shows what would change, asks, and applies it. Resolves to the
 * exit code: 0 when the tables match, or when their SQL was written.
 */
export const migrate = async (
  cwd: string,
  options: MigrateOptions,
  confirm: Confirm | undefined = process.stdin.isTTY && process.stdout.isTTY ? askOnTerminal : undefined,
): Promise<number> => {
  const { config } = await loadConfig(cwd, options.config);
  const { entities, database, logger } = resolveConfig(config);
  const refuse = (error: unknown): never => {
    throw error instanceof MigrationError ? new CliError(error.message) : error;
  };

  const db = createDatabase(database, logger);
  try {
    const requests = readRequests(entities, options);
    for (;;) {
      const migration = await planMigration(db.query, entities, requests).catch((error: unknown) => {
        if (error instanceof MigrationError) throw error;
        throw new Error(`Could not read the database tables on ${db.description}: ${reasonOf(error)}`, {
          cause: error,
        });
      });
      const changes = changesOf(migration);
      const problems = changes.filter(({ problem }) => problem).length;
      // Standard output is only for the SQL when that's what was asked for.
      const say = options.write || problems ? console.error : console.log;
      const description = describe(migration);
      if (description) say(`\n${description}\n`);

      if (!changes.length) {
        say(`${green("✓")} The tables on ${db.description} match the definitions.`);
        return 0;
      }
      if (problems) {
        say(red(`Nothing was changed on ${db.description}: ${count(problems, "change")} can't be made yet.`));
        return 1;
      }
      if (options.write) {
        const file = options.write(toFile(migration));
        say(`Nothing was changed on ${db.description}.${file ? ` ${green("Wrote")} the SQL to ${file}.` : ""}`);
        return 0;
      }

      if (!db.transaction) {
        throw new CliError(
          "Nothing was changed. This needs a transaction, so the config's `database` has to be a connection string, pool options or a node-postgres Pool. For anything else, --dry-run prints the SQL to run yourself.",
        );
      }

      const statements = changes.flatMap((change) => change.statements);
      say(`${indent(statements.map(toSql).join("\n"), "  ")}\n`);
      if (!options.yes) {
        const question = `Apply ${changes.length === 1 ? "this change" : `these ${changes.length} changes`} to ${cyan(db.description)}?`;
        if (!confirm) {
          say(`Nothing was changed on ${db.description}. Check the changes above, then apply them with --yes.`);
          return 1;
        }
        if (!(await confirm(question))) {
          say("Nothing was changed.");
          return 1;
        }
      }
      if (await applyMigration(db.transaction, migration)) {
        say(`${green("✓")} Made ${count(changes.length, "change")} on ${db.description}.`);
        return 0;
      }
      say(yellow("The database changed in the meantime, so this compares it again."));
    }
  } catch (error) {
    return refuse(error);
  } finally {
    await db.close();
  }
};
