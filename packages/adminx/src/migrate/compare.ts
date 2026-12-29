import { isIdentifier, quoteExisting, quoteIdent } from "@/core/sql";
import {
  type ColumnSpec,
  type IndexSpec,
  type Target,
  addForeignKey,
  columnSpecs,
  columnSql,
  constraintName,
  createIndex,
  createTable,
  foreignKeyName,
  inCreationOrder,
  indexName,
  indexSpecs,
  keepForeignKeys,
  otherIndexName,
} from "@/core/table-definition";
import type { IEntity, OnDelete } from "@/entities";
import { TEXT_TYPES } from "@/entities/columns";
import { closest } from "@/entities/shape";
import { getPrimaryKeyField, storedDefault, withArticle } from "@/entities/utils";
import {
  type LiveType,
  canReferTo,
  conversion,
  describeType,
  failOn,
  holds,
  isComparable,
  parseType,
} from "./column-types";
import { isConstant, isSameDefault, readDefault } from "./defaults";
import type { LiveColumn, LiveForeignKey, LiveIndex, LiveTable } from "./live-tables";
import { type Statement, toSql } from "./statement";

/** Something the person has to put right before anything can change. The message says what. */
export class MigrationError extends Error {}

/** Why a change can't be made yet, and what would let it. */
export type Problem = { reason: string; solutions: string[] };

export type Change = {
  kind: "add" | "change" | "delete";
  /** What it does, as an instruction: "add the column phone (VARCHAR(255))". */
  summary: string;
  statements: Statement[];
  /** Whether AdminX makes it by itself at startup: it adds something, and needs no other change first. */
  automatic?: boolean;
  /** What to do at startup instead, when Postgres refuses it. */
  otherwise?: Change[];
  /** Whether it needs the other changes of every table, so that it comes after them. */
  afterAll?: boolean;
  /** What to ask the database before it can be made. */
  checks?: Check[];
  /** Why it can't be made. */
  problem?: Problem;
};

/** Finds out whether the rows stand in a change's way, with a query for one row of counts. */
export type Check = Statement & {
  problem: (counts: Record<string, number>) => Problem | undefined;
  /**
   * What to do about a value that Postgres can't read as the new type, which makes the query fail. Left out when
   * another check finds the same value.
   */
  whenUnreadable?: string[];
};

/** What it takes to make a table match its definition. */
export type TableComparison = {
  table: string;
  changes: Change[];
  /** What stays different, and why. */
  notes: string[];
};

/** A value for the rows that have none in a column. */
export type Fill = { value: unknown; shown: string };

/** What only the person can decide about a table. Each is by column name. */
export type TableRequests = {
  /** The new name of a column, by the one it has. */
  rename: ReadonlyMap<string, string>;
  fill: ReadonlyMap<string, Fill>;
  /** Columns to delete, with their values. */
  drop: ReadonlySet<string>;
};

const NO_REQUESTS: TableRequests = { rename: new Map(), fill: new Map(), drop: new Set() };

/** The changes of these tables, in the order to make them in. */
export const inOrder = (tables: readonly TableComparison[]): Array<{ table: string; change: Change }> => {
  const all = tables.flatMap(({ table, changes }) => changes.map((change) => ({ table, change })));
  return [...all.filter(({ change }) => !change.afterAll), ...all.filter(({ change }) => change.afterAll)];
};

/** A column as it will be after the changes so far. */
type DraftColumn = LiveColumn & {
  /** The name it has in the database now, or undefined for one that's added. */
  was?: string;
  /** Whether a change gives it another type. */
  altered?: boolean;
  /**
   * What the rows will have in it, as an expression on the table as it is now. `bind` makes a value a parameter of the
   * query. Left out when they'll have nothing in it, or each something else.
   */
  value?: (bind: (value: unknown) => string) => string;
  /** The change that gives it other values. */
  changedBy?: Change;
  /** The change that adds it. */
  addedBy?: Change;
};

/** What the tables have to know about each other. */
type Project = {
  entities: readonly IEntity[];
  live: ReadonlyMap<string, LiveTable>;
  requests: ReadonlyMap<string, TableRequests>;
  /** The tables compared so far, by name. */
  drafts: Map<string, Draft>;
};

/** The table as it will be after the changes so far. Each step compares it, and adds the changes that are missing. */
type Draft = {
  project: Project;
  entity: IEntity;
  table: string;
  /** Whether it's yet to be created. */
  isNew: boolean;
  /** What has its name in the database when that isn't a table, such as "a view". That stays as it is. */
  other?: string;
  requests: TableRequests;
  specs: Map<string, ColumnSpec>;
  columns: Map<string, DraftColumn>;
  indexes: LiveIndex[];
  foreignKeys: LiveForeignKey[];
  /** Names in the schema that an index can't take. */
  taken: Set<string>;
  usedFills: Set<string>;
  changes: Change[];
  notes: string[];
};

/** A name for people to read. One with unusual characters is quoted, with line breaks and quotes escaped. */
const shown = (name: string) => (isIdentifier(name) ? name : JSON.stringify(name));
/** An option of `adminx migrate` that people can copy to a shell. */
const option = (name: "rename" | "drop", value: string) =>
  `--${name} ${/^[\w.=]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`}`;
const list = (names: readonly string[]) => names.map(shown).join(", ");
const rows = (count: number) => (count === 1 ? "1 row" : `${count.toLocaleString("en-US")} rows`);
const values = (count: number) => (count === 1 ? "1 of its values" : `${count.toLocaleString("en-US")} of its values`);
const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((name, index) => name === b[index]);

const alter = ({ table }: Draft, action: string): Statement => ({ sql: `ALTER TABLE ${quoteIdent(table)} ${action};` });
const alterColumn = (draft: Draft, column: string, action: string) =>
  alter(draft, `ALTER COLUMN ${quoteExisting(column)} ${action}`);

/** The names an index can have when AdminX made it, the usual one first. */
const madeNames = (table: string, { columns, unique, constraint, primary }: LiveIndex): string[] => {
  if (primary) return [];
  if (constraint) return columns.length === 1 ? [constraintName(table, columns[0], "key")] : [];
  return [indexName(unique, table, columns), otherIndexName(unique, table, columns)];
};
const isOurs = (table: string, index: LiveIndex) => madeNames(table, index).includes(index.name);

/** The definition's indexes, each once: a field's `indexed` and `dbConfig.indexes` can ask for the same one. */
const wantedIndexes = (entity: IEntity): IndexSpec[] => {
  const specs = indexSpecs(entity);
  const isSame = (a: IndexSpec, b: IndexSpec) => a.unique === b.unique && same(a.columns, b.columns);
  return specs.filter((index) => specs.find((other) => isSame(other, index)) === index);
};

/** The index under a name that nothing else in the schema has. */
const nameIndex = (table: string, index: IndexSpec, taken: Set<string>): IndexSpec => {
  const { unique, columns } = index;
  const name = taken.has(index.name) ? otherIndexName(unique, table, columns) : index.name;
  taken.add(name);
  return { ...index, name };
};

// ---------------------------------------------------------------------------------------------------------------------
// What the person asked for: columns to rename and to delete. A deployment can ask for the same each time it runs, so
// what's done already is only noted.

const renameColumns = (draft: Draft) => {
  const { table, columns, indexes, taken } = draft;
  for (const [from, to] of draft.requests.rename) {
    const refuse = (why: string) => new MigrationError(`--rename ${table}.${from}=${to}: ${why}`);
    const column = columns.get(from);
    if (!column) {
      if (columns.has(to)) {
        draft.notes.push(`There's no column ${shown(from)} to rename. The table has ${to} already.`);
        continue;
      }
      const names = [...columns.keys()];
      const meant = closest(from, names);
      const instead = meant ? `Did you mean ${shown(meant)}?` : `It has ${list(names)}.`;
      throw refuse(`the table has no column ${shown(from)}. ${instead}`);
    }
    if (draft.specs.has(from)) throw refuse(`the definition still has ${from}. Rename the field there first.`);
    if (columns.has(to)) throw refuse(`the table has both columns. Delete the one that's empty yourself first.`);

    const statements = [alter(draft, `RENAME COLUMN ${quoteExisting(from)} TO ${quoteIdent(to)}`)];
    columns.delete(from);
    columns.set(to, { ...column, name: to });
    for (const index of indexes) {
      if (!index.columns.includes(from)) continue;
      const isMade = isOurs(table, index);
      index.columns = index.columns.map((name) => (name === from ? to : name));
      const [name] = madeNames(table, index);
      if (!isMade || taken.has(name)) continue;
      // It renames the constraint too, when the index belongs to one.
      statements.push({ sql: `ALTER INDEX ${quoteExisting(index.name)} RENAME TO ${quoteIdent(name)};` });
      taken.delete(index.name);
      taken.add(name);
      index.name = name;
    }
    for (const key of draft.foreignKeys) {
      const isMade = same(key.columns, [from]) && key.name === constraintName(table, from, "fkey");
      key.columns = key.columns.map((name) => (name === from ? to : name));
      const name = constraintName(table, to, "fkey");
      if (!isMade || draft.foreignKeys.some((other) => other.name === name)) continue;
      statements.push(alter(draft, `RENAME CONSTRAINT ${quoteExisting(key.name)} TO ${quoteIdent(name)}`));
      key.name = name;
    }
    draft.changes.push({ kind: "change", summary: `rename the column ${shown(from)} to ${to}`, statements });
  }
};

const holdsAll = (live: LiveType, { field }: ColumnSpec) =>
  holds(live, field.dbConfig.type, field.saveOptions?.maxLength);

const needsAnotherType = (column: LiveColumn, spec: ColumnSpec) => {
  const live = parseType(column.type);
  return live !== undefined && !holdsAll(live, spec);
};

const dropColumns = (draft: Draft) => {
  const { table, columns, specs, notes } = draft;
  for (const name of draft.requests.drop) {
    const column = columns.get(name);
    const spec = specs.get(name);
    if (spec?.primaryKey) throw new MigrationError(`--drop ${table}.${name}: AdminX needs the primary key.`);
    if (!column) {
      notes.push(`There's no column ${shown(name)} to delete.`);
      continue;
    }
    // A column whose type changes can start over instead: it's deleted here, and added again as the definition has it.
    if (spec && !needsAnotherType(column, spec)) {
      notes.push(`${name} isn't deleted, because the definition has it. Remove the field first.`);
      continue;
    }

    columns.delete(name);
    draft.indexes = draft.indexes.filter((index) => !index.columns.includes(name));
    draft.foreignKeys = draft.foreignKeys.filter((key) => !key.columns.includes(name));
    draft.changes.push({
      kind: "delete",
      summary: `delete the column ${shown(name)} and its values`,
      statements: [alter(draft, `DROP COLUMN ${quoteExisting(name)}`)],
    });
  }
};

// ---------------------------------------------------------------------------------------------------------------------
// The columns.

const takeFill = (draft: Draft, column: string): Fill | undefined => {
  const fill = draft.requests.fill.get(column);
  if (fill) draft.usedFills.add(column);
  return fill;
};

/** The definition's default, for the rows that have no value. */
const defaultFill = ({ field, default: sql }: ColumnSpec): Fill | undefined =>
  sql === undefined ? undefined : { value: storedDefault(field), shown: sql };

const NOW = "now()";

const fillRows = ({ table }: Draft, column: string, fill: typeof NOW | Fill): Statement => {
  const name = quoteIdent(column);
  const update = (to: string) => `UPDATE ${quoteIdent(table)} SET ${name} = ${to} WHERE ${name} IS NULL;`;
  return fill === NOW ? { sql: update(NOW) } : { sql: update("$1"), values: [fill.value] };
};

/** What the rows have in a column once those without a value got this one. */
const filledWith =
  (fill: typeof NOW | Fill, { type }: ColumnSpec, value?: DraftColumn["value"]): DraftColumn["value"] =>
  (bind) => {
    const given = `${fill === NOW ? NOW : bind(fill.value)}::${type}`;
    return value ? `COALESCE(${value(bind)}, ${given})` : given;
  };

const giveValue = (table: string, column: string) => `give them one: --fill ${table}.${column}=<value>`;
const letBeEmpty = "let it be empty: set nullable to true in its dbConfig";
const startOver = (table: string, column: string) =>
  `delete its values and start with an empty column: ${option("drop", `${table}.${column}`)}`;

const addColumn = (draft: Draft, wanted: ColumnSpec) => {
  const { table, indexes } = draft;
  const [spec] = withForeignKeys(draft, [wanted]);
  const { name, required, unique, primaryKey, filledBy, default: value } = spec;
  const change: Change = { kind: "add", summary: `add the column ${name} (${columnSql(spec)})`, statements: [] };
  draft.changes.push(change);

  const otherKey = indexes.find((index) => index.primary);
  if (primaryKey && otherKey) {
    const [column, ...more] = otherKey.columns;
    change.problem = {
      reason: `the table has another primary key, ${list(otherKey.columns)}`,
      solutions: more.length ? [] : [`use that one: set columnName to ${JSON.stringify(column)} in the id's dbConfig`],
    };
    return;
  }

  const fill = takeFill(draft, name);
  if (fill) {
    change.summary += `, with ${fill.shown} in the rows there`;
    change.statements = [
      // Its default comes last, or the rows there would get that.
      alter(draft, `ADD COLUMN ${quoteIdent(name)} ${columnSql({ ...spec, required: false, default: undefined })}`),
      fillRows(draft, name, fill),
      ...(required ? [alterColumn(draft, name, "SET NOT NULL")] : []),
      ...(value !== undefined ? [alterColumn(draft, name, `SET DEFAULT ${value}`)] : []),
    ];
  } else {
    if (filledBy === "DEFAULT now()") change.summary += ", with the current time in the rows there";
    if (value !== undefined) change.summary += ", with its default in the rows there";
    change.statements = [alter(draft, `ADD COLUMN ${quoteIdent(name)} ${columnSql(spec)}`)];
  }

  // A new column has nothing for the rows that are there. That's fine when it may be empty, or Postgres fills it in.
  const needsValues = required && !filledBy && value === undefined && !fill;
  if (needsValues || (fill && unique)) {
    const check: Check = {
      sql: `SELECT count(*) AS count FROM ${quoteIdent(table)}`,
      problem: ({ count }) => {
        const there = count === 1 ? "the row there" : `the ${rows(count)} there`;
        if (count > 0 && primaryKey) {
          return {
            reason: `it's the primary key, and ${there} would have none`,
            solutions: ["let Postgres generate it: make the id a uuid or an integer"],
          };
        }
        if (count > 1 && unique) {
          const steps = "let it be empty for now, with nullable set to true in its dbConfig. Make it required once";
          return {
            reason: `it has to be different in each of ${there}`,
            solutions: [`${steps} each row has its value`],
          };
        }
        if (count > 0 && needsValues) {
          return {
            reason: `it's required, and ${there} ${count === 1 ? "has" : "have"} no value for it`,
            solutions: [giveValue(table, name), letBeEmpty],
          };
        }
        return undefined;
      },
    };
    change.checks = [check];
  }

  const given = fill ?? (filledBy === "DEFAULT now()" ? NOW : defaultFill(spec));
  draft.columns.set(name, {
    name,
    type: "",
    required,
    filled: filledBy !== undefined || value !== undefined,
    stamped: false,
    default: value ?? null,
    value: given && filledWith(given, spec),
    addedBy: change,
  });
  if (unique) indexes.push({ name: "", columns: [name], unique, primary: false, constraint: true, plain: true });
};

const changeType = (draft: Draft, column: DraftColumn, spec: ColumnSpec, from: LiveType) => {
  const { table } = draft;
  const { name, field, required, primaryKey, filledBy } = spec;
  const [was, becomes] = [describeType(column.type), spec.type];
  const summary = `change the type of ${name} from ${was} to ${becomes}`;
  const change: Change = { kind: "change", summary, statements: [] };
  draft.changes.push(change);
  column.altered = true;

  const isText = TEXT_TYPES.has(from.type) && TEXT_TYPES.has(field.dbConfig.type);
  if (primaryKey && !isText) {
    change.problem = {
      reason: "it's the primary key, and other tables may refer to its values",
      solutions: [`keep its type: set type to "${from.type}" in its dbConfig`],
    };
    return;
  }
  // The rows are checked before any change, when the column can still have another name.
  const now = quoteExisting(column.was ?? name);
  const converted = conversion(from.type, field, quoteIdent(name));
  if (!converted) {
    column.value = undefined;
    change.statements = [
      alterColumn(draft, name, `TYPE ${becomes} USING ${failOn(quoteIdent(name), spec.field.dbConfig.type)}`),
    ];
    const check: Check = {
      sql: `SELECT count(${now}) AS count FROM ${quoteIdent(table)}`,
      problem: ({ count }) => {
        if (count === 0) return undefined;
        return {
          reason: `AdminX can't turn ${was} values into ${becomes} ones without losing or guessing something`,
          solutions: ["keep the old field, and add another one for the new values", startOver(table, name)],
        };
      },
    };
    change.checks = [check];
    return;
  }

  const how = converted.using ? ` USING ${converted.using}` : "";
  change.statements = [alterColumn(draft, name, `TYPE ${becomes}${how}`)];
  if (!converted.using) return;

  // Text that's empty becomes no value at all, which a required column refuses until the rows are filled in.
  // matchRequired does that, with the value of --fill, the default, or the current time where AdminX fills that in.
  const fill = required ? (takeFill(draft, name) ?? (column.required ? undefined : defaultFill(spec))) : undefined;
  const getsNow = required && filledBy === "DEFAULT now()" && TEXT_TYPES.has(from.type);
  const isFilledIn = getsNow || fill !== undefined;
  if (isFilledIn && column.required) {
    change.statements.unshift(alterColumn(draft, name, "DROP NOT NULL"));
    column.required = false;
  }
  const { using, refuse } = conversion(from.type, field, now) ?? {};
  column.value = () => `(${using})`;
  column.changedBy = change;
  const becomesEmpty = `${now} IS NOT NULL AND (${using}) IS NULL`;
  const isEmptied = refuse ? `CASE WHEN ${refuse.where} THEN FALSE ELSE ${becomesEmpty} END` : becomesEmpty;
  const check: Check = {
    sql: `SELECT count(*) FILTER (WHERE ${refuse?.where ?? "FALSE"}) AS refused, count(*) FILTER (WHERE ${isEmptied}) AS emptied FROM ${quoteIdent(table)}`,
    problem: ({ refused, emptied }) => {
      if (refused) {
        return {
          reason: `${values(refused)} ${refuse?.because}`,
          solutions: ["correct those values first", startOver(table, name)],
        };
      }
      if (emptied && required && !isFilledIn) {
        const reason = `it's required, and empty in ${rows(emptied)}`;
        return { reason, solutions: [giveValue(table, name), letBeEmpty] };
      }
      return undefined;
    },
    whenUnreadable: ["correct the values like that first", startOver(table, name)],
  };
  change.checks = [check];
};

/** Postgres doesn't change the type of a default along with its column's, so one that's a plain value goes first. */
const dropDefault = (draft: Draft, column: DraftColumn, { name, field }: ColumnSpec, from: LiveType) => {
  const isText = TEXT_TYPES.has(from.type) && TEXT_TYPES.has(field.dbConfig.type);
  if (isText || readDefault(column.default, from.type) === undefined) return;
  const change = draft.changes[draft.changes.length - 1];
  change.summary += `, without its default ${column.default}`;
  if (change.statements.length) change.statements.unshift(alterColumn(draft, name, "DROP DEFAULT"));
  column.default = null;
  column.filled = false;
};

const matchType = (draft: Draft, column: DraftColumn, spec: ColumnSpec) => {
  const live = parseType(column.type);
  if (!live) {
    draft.notes.push(`${spec.name} is ${column.type}, a type that AdminX doesn't use. It stays as it is.`);
  } else if (!holdsAll(live, spec)) {
    changeType(draft, column, spec, live);
    dropDefault(draft, column, spec, live);
  } else if (live.type !== spec.field.dbConfig.type) {
    const { type } = spec.field.dbConfig;
    const what = holds(live, type) ? `${spec.type} value` : `value of ${spec.field.saveOptions?.maxLength} characters`;
    draft.notes.push(`${spec.name} stays ${describeType(column.type)}, which holds every ${what}.`);
  }
};

/** Takes away what the table asks of a column, or gives it, and the definition doesn't. Other defaults aren't AdminX's. */
const loosen = (draft: Draft, column: DraftColumn, { name, required, filledBy }: ColumnSpec) => {
  if (!filledBy && column.stamped) {
    draft.changes.push({
      kind: "change",
      summary: `stop giving ${name} the current time in new rows`,
      statements: [alterColumn(draft, name, "DROP DEFAULT")],
    });
    column.default = null;
  }
  const isInKey = draft.indexes.some((index) => index.primary && index.columns.includes(name));
  if (!required && column.required && !isInKey) {
    column.required = false;
    draft.changes.push({
      kind: "change",
      summary: `let ${name} be empty`,
      statements: [alterColumn(draft, name, "DROP NOT NULL")],
    });
  }
};

/** AdminX finds a row by its id, so each has to have its own. */
const matchPrimaryKey = (draft: Draft, column: DraftColumn, { name }: ColumnSpec) => {
  const { table, indexes, changes, notes } = draft;
  const key = indexes.find((index) => index.primary);
  if (key && !same(key.columns, [name])) {
    const uses = `AdminX finds a row by its ${name}, so that has to be different in each`;
    notes.push(`The primary key is ${list(key.columns)}, and stays that. ${uses}.`);
  }
  if (key) return;
  const check: Check = {
    sql: `SELECT count(*) - count(DISTINCT ${quoteExisting(column.was ?? name)}) AS count FROM ${quoteIdent(table)}`,
    problem: ({ count }) => {
      if (count === 0) return undefined;
      const have = count === 1 ? "has" : "have";
      return { reason: `${rows(count)} ${have} no ${name}, or that of another row`, solutions: ["correct that first"] };
    },
  };
  changes.push({
    kind: "change",
    summary: `make ${name} the primary key`,
    statements: [alter(draft, `ADD PRIMARY KEY (${quoteIdent(name)})`)],
    checks: [check],
  });
  indexes.push({ name: "", columns: [name], unique: true, primary: true, constraint: true, plain: true });
};

/** The definition's default. One that only the table has stays: something else than AdminX may need it. */
const matchFixedDefault = (draft: Draft, column: DraftColumn, { name, field, default: sql }: ColumnSpec) => {
  const { type, default: value } = field.dbConfig;
  const live = readDefault(column.default, type);
  if (sql === undefined) {
    if (live === undefined) return;
    const drop = alterColumn(draft, name, "DROP DEFAULT").sql;
    draft.notes.push(
      `${name} has the default ${column.default}, which the definition doesn't say. It stays. To remove it: ${drop}`,
    );
    return;
  }
  if (live !== undefined && isSameDefault(type, live, value)) return;
  draft.changes.push({
    kind: "change",
    summary: `give ${name} the default ${sql} in new rows${column.default ? ` instead of ${column.default}` : ""}`,
    statements: [alterColumn(draft, name, `SET DEFAULT ${sql}`)],
  });
};

const matchDefault = (draft: Draft, column: DraftColumn, spec: ColumnSpec) => {
  const { name, primaryKey, filledBy } = spec;
  if (!primaryKey && !filledBy) matchFixedDefault(draft, column, spec);
  if (!filledBy) return;
  // The same time for every row isn't the current one. Other defaults may be, such as `CURRENT_TIMESTAMP`.
  const fixed = !primaryKey && isConstant(column.default) ? column.default : undefined;
  if (column.filled && !fixed) return;
  const isIdentity = filledBy === "GENERATED BY DEFAULT AS IDENTITY";
  const [table, sequence] = [
    quoteIdent(draft.table),
    `pg_get_serial_sequence('${quoteIdent(draft.table)}', '${name}')`,
  ];
  draft.changes.push({
    kind: "change",
    summary: primaryKey
      ? `generate the ${name} of new rows`
      : `give ${name} the current time in new rows${fixed ? ` instead of ${fixed}` : ""}`,
    statements: [
      alterColumn(draft, name, `${isIdentity ? "ADD" : "SET"} ${filledBy}`),
      // It counts on from the rows that are there.
      ...(isIdentity ? [{ sql: `SELECT setval(${sequence}, max(${quoteIdent(name)})) FROM ${table};` }] : []),
    ],
  });
};

const matchRequired = (draft: Draft, column: DraftColumn, spec: ColumnSpec) => {
  const { name, required, primaryKey, filledBy } = spec;
  if (!required || column.required || primaryKey) return;
  const fill = filledBy === "DEFAULT now()" ? NOW : (takeFill(draft, name) ?? defaultFill(spec));
  const shownFill = fill === NOW ? "the current time" : fill?.shown;
  const change: Change = {
    kind: "change",
    summary: `make ${name} required${shownFill ? `, with ${shownFill} in the rows that have none` : ""}`,
    statements: [...(fill ? [fillRows(draft, name, fill)] : []), alterColumn(draft, name, "SET NOT NULL")],
  };
  draft.changes.push(change);
  if (fill) {
    // A type that AdminX doesn't use may not mix with the value's. Postgres finds repeated values there itself.
    column.value = parseType(column.type) && filledWith(fill, spec, column.value);
    column.changedBy = change;
    return;
  }
  const check: Check = {
    sql: `SELECT count(*) AS count FROM ${quoteIdent(draft.table)} WHERE ${quoteExisting(column.was ?? name)} IS NULL`,
    problem: ({ count }) => {
      if (count === 0) return undefined;
      return { reason: `it's empty in ${rows(count)}`, solutions: [giveValue(draft.table, name), letBeEmpty] };
    },
  };
  change.checks = [check];
};

const matchColumns = (draft: Draft) => {
  for (const spec of draft.specs.values()) {
    const column = draft.columns.get(spec.name);
    if (!column) {
      addColumn(draft, spec);
      continue;
    }
    loosen(draft, column, spec); // First: the current time doesn't fit every type, and a new type can empty some rows.
    matchType(draft, column, spec);
    if (spec.primaryKey) matchPrimaryKey(draft, column, spec);
    // How Postgres generates an id depends on its type.
    if (!spec.primaryKey || !column.altered) matchDefault(draft, column, spec);
    matchRequired(draft, column, spec);
  }
};

/**
 * A field that got another name looks like a column that's gone and one that's new. Pairs up the ones that take the
 * same kind of value, those with similar names first, as the old name and the new one.
 */
const findRenames = ({ specs, columns, requests }: Draft, others: readonly DraftColumn[]): Array<[string, string]> => {
  const [left, found] = [[...others], new Map<string, string>()];
  const pairUp = (isAlike: (before: string, now: string) => boolean) => {
    for (const { name, field, filledBy } of specs.values()) {
      const isNew = columns.get(name)?.was === undefined && !requests.drop.has(name);
      if (!isNew || filledBy || found.has(name)) continue;
      const { type } = field.dbConfig;
      const index = left.findIndex((other) => {
        const live = parseType(other.type)?.type;
        const isSameKind = live === type || (live && TEXT_TYPES.has(live) && TEXT_TYPES.has(type));
        return isSameKind && isAlike(other.name, name);
      });
      if (index >= 0) found.set(name, left.splice(index, 1)[0].name);
    }
  };
  pairUp((before, now) => before.includes(now) || now.includes(before) || closest(now, [before]) !== undefined);
  pairUp(() => true);
  return [...found].map(([now, before]) => [before, now]);
};

/** Columns that no field has. They stay, and new rows leave them empty. */
const keepOtherColumns = (draft: Draft) => {
  const { table, specs, indexes, notes } = draft;
  const others = [...draft.columns.values()].filter(({ name }) => !specs.has(name));
  if (!others.length) return;
  for (const { name, required, filled } of others) {
    const isInKey = indexes.some((index) => index.primary && index.columns.includes(name));
    if (!required || filled || isInKey) continue;
    draft.changes.push({
      kind: "change",
      summary: `let ${shown(name)} be empty in new rows, because the definition doesn't have it`,
      statements: [alterColumn(draft, name, "DROP NOT NULL")],
    });
  }

  const names = others.map(({ name }) => name);
  const stay =
    names.length === 1 ? "It stays, with its values. To delete it" : "They stay, with their values. To delete one";
  notes.push(`The definition doesn't have ${list(names)}. ${stay}: ${option("drop", `${table}.${names[0]}`)}`);
  for (const [before, now] of findRenames(draft, others)) {
    const rename = option("rename", `${table}.${before}=${now}`);
    notes.push(`If ${now} is a new name for ${shown(before)}, keep its values: ${rename}`);
  }
};

// ---------------------------------------------------------------------------------------------------------------------
// Unique columns, and indexes.

/** Finds what more than one row will have in these columns, once they're filled in and have their new types. */
const repeatedValues = ({ table, columns }: Draft, names: readonly string[]): Check[] => {
  const bound: unknown[] = [];
  const becomes: string[] = [];
  for (const name of names) {
    const { value } = columns.get(name) ?? {};
    if (!value) return [];
    becomes.push(value((given) => `$${bound.push(given)}`));
  }
  const [each, isFilled] = [becomes.join(", "), becomes.map((value) => `${value} IS NOT NULL`).join(" AND ")];
  const repeated = `FROM ${quoteIdent(table)} WHERE ${isFilled} GROUP BY ${each} HAVING count(*) > 1`;
  const check: Check = {
    sql: `SELECT count(*) AS count FROM (SELECT ${repeated}) AS repeated`,
    values: bound,
    problem: ({ count }) => {
      if (count === 0) return undefined;
      const find = toSql({ sql: `SELECT ${each}, count(*) ${repeated};`, values: bound });
      const what = count === 1 ? "1 value" : `${count.toLocaleString("en-US")} values`;
      return {
        reason: `${what} would be in more than one row`,
        solutions: [`correct those rows first. To find them: ${find}`],
      };
    },
  };
  return [check];
};

const uniqueColumns = ({ specs }: Draft) => [...specs.values()].filter(({ unique }) => unique).map(({ name }) => name);

/** Allows rows to repeat what the definition doesn't want to be unique any more. */
const dropUnique = (draft: Draft, wanted: IndexSpec[]) => {
  const { entity, table, specs } = draft;
  // A column without a field is empty in new rows, and a row can repeat the others as long as one of them is empty.
  // It isn't when its default can be the same in two rows, as the time is in those of one import.
  const isRepeated = ({ default: sql, stamped }: DraftColumn) => stamped || isConstant(sql);
  const isLimited = (name: string) => {
    const column = draft.columns.get(name);
    return specs.has(name) || (column !== undefined && isRepeated(column));
  };
  // AdminX finds a row by its id, also when the table has another primary key.
  const needed = [...uniqueColumns(draft), getPrimaryKeyField(entity).dbConfig.columnName];
  const isWanted = ({ columns }: LiveIndex) =>
    needed.some((name) => same([name], columns)) ||
    wanted.some((index) => index.unique && same(index.columns, columns));

  for (const index of draft.indexes) {
    const { name, columns, unique, primary, constraint, plain } = index;
    const isLimiting = unique && !primary && columns.length > 0 && columns.every(isLimited);
    if (!isLimiting || isWanted(index)) continue;
    if (!isOurs(table, index)) {
      const what = `${shown(name)} keeps ${list(columns)} unique, which the definition doesn't ask for`;
      if (plain) draft.notes.push(`${what}. It stays, because AdminX didn't make it.`);
      continue;
    }
    draft.indexes = draft.indexes.filter((other) => other !== index);
    draft.changes.push({
      kind: "change",
      summary: `let ${columns.length === 1 ? columns[0] : `the same ${columns.join(" and ")}`} be in more than one row`,
      statements: [
        constraint
          ? alter(draft, `DROP CONSTRAINT ${quoteExisting(name)}`)
          : { sql: `DROP INDEX ${quoteExisting(name)};` },
      ],
    });
  }
};

const matchUnique = (draft: Draft) => {
  // What's unique already can refuse what its columns are filled with, or become.
  for (const { columns, unique, plain } of draft.indexes) {
    const change = columns.flatMap((name) => draft.columns.get(name)?.changedBy ?? []).at(-1);
    if (unique && plain && change) change.checks = [...(change.checks ?? []), ...repeatedValues(draft, columns)];
  }

  for (const name of uniqueColumns(draft)) {
    if (draft.indexes.some((index) => index.unique && index.plain && same(index.columns, [name]))) continue;
    draft.changes.push({
      kind: "change",
      summary: `make ${name} unique`,
      statements: [alter(draft, `ADD UNIQUE (${quoteIdent(name)})`)],
      checks: repeatedValues(draft, [name]),
    });
    draft.indexes.push({ name: "", columns: [name], unique: true, primary: false, constraint: true, plain: true });
  }
};

const matchIndexes = (draft: Draft, wanted: IndexSpec[]) => {
  const { table, specs, taken } = draft;
  for (const index of wanted) {
    const serves = (other: LiveIndex) =>
      other.plain && same(other.columns, index.columns) && (other.unique || !index.unique);
    if (draft.indexes.some(serves)) continue;
    const named = nameIndex(table, index, taken);
    const isReady = index.columns.every((name) => {
      const column = draft.columns.get(name);
      return column?.was !== undefined && !column.altered;
    });
    draft.changes.push({
      kind: "add",
      summary: `add the ${index.unique ? "unique index" : "index"} ${named.name}`,
      statements: [{ sql: createIndex(table, named) }],
      automatic: isReady,
      ...(index.unique && { checks: repeatedValues(draft, index.columns) }),
    });
    draft.indexes.push({ ...named, primary: false, constraint: false, plain: true });
  }

  for (const index of draft.indexes) {
    const { name, columns, unique, plain } = index;
    if (unique || !plain || !isOurs(table, index) || !columns.every((column) => specs.has(column))) continue;
    if (wanted.some((other) => same(other.columns, columns))) continue;
    draft.notes.push(
      `The definition doesn't ask for the index ${name}. It stays. To delete it: DROP INDEX ${quoteIdent(name)};`,
    );
  }
};

// ---------------------------------------------------------------------------------------------------------------------
// Foreign keys. The table that one refers to has to be there, with its id. So those that can't be made along with their
// own table or column come after all other changes.

const KINDS: Readonly<Record<string, string>> = {
  v: "a view",
  m: "a materialized view",
  f: "a foreign table",
  i: "an index",
  S: "a sequence",
};

/** What something is when it isn't a table: "a view". */
const otherKind = ({ kind }: LiveTable): string | undefined =>
  kind === "r" || kind === "p" ? undefined : (KINDS[kind] ?? "not a table");

/** Whether Postgres makes sure that no two rows have the same value in this column, which a foreign key to it needs. */
const isUnique = (indexes: readonly LiveIndex[], column: string) =>
  indexes.some(({ unique, plain, columns }) => unique && plain && same(columns, [column]));

/** Whether a column can refer to its target from the start, before the changes that come later. */
const canReferNow = ({ project }: Draft, { field, target }: ColumnSpec): boolean => {
  if (!target) return false;
  const { table, column } = target;
  if (project.drafts.get(table)?.isNew) return true; // It was created before this table, or it's this one.
  const live = project.live.get(table);
  if (!live || otherKind(live) || project.requests.get(table)?.rename.size) return false;
  const type = parseType(live.columns.find(({ name }) => name === column)?.type ?? "")?.type;
  return isUnique(live.indexes, column) && (!type || canReferTo(field.dbConfig.type, type));
};

/** New columns, with the foreign keys that can be made along with them. */
const withForeignKeys = (draft: Draft, columns: readonly ColumnSpec[]): ColumnSpec[] => {
  const made = keepForeignKeys(columns, (column) => canReferNow(draft, column));
  for (const { name, target } of made) {
    if (!target) continue;
    const { table, column, onDelete } = target;
    draft.foreignKeys.push({ name: "", columns: [name], table, targets: [column], onDelete: LIVE_ON_DELETE[onDelete] });
  }
  return made;
};

const LIVE_ON_DELETE: Record<OnDelete, string> = { restrict: "a", cascade: "c", "set-null": "n" };

/** What a foreign key does when the row it refers to is deleted, in the words of the definition. */
const onDeleteOf = ({ onDelete }: LiveForeignKey): string => {
  if (onDelete === "r") return "restrict"; // It differs from "a" only within a statement.
  const [name = "set-default"] = Object.entries(LIVE_ON_DELETE).find(([, live]) => live === onDelete) ?? [];
  return name;
};

const isTo = ({ columns, table, targets }: LiveForeignKey, column: string, target: Target) =>
  same(columns, [column]) && table === target.table && same(targets, [target.column]);

/**
 * Drops the foreign keys that the definition leaves no room for, before their columns change: it says that the column
 * refers to something else, or gives it a type that the ids there can't have.
 */
const dropForeignKeys = (draft: Draft) => {
  for (const spec of draft.specs.values()) {
    const { name, field, target } = spec;
    const column = draft.columns.get(name);
    if (!column || (target && draft.foreignKeys.some((key) => isTo(key, name, target)))) continue;
    // The ids have the type that the column has now.
    const idType = parseType(column.type)?.type;
    const hasOtherValues = needsAnotherType(column, spec) && idType && !canReferTo(field.dbConfig.type, idType);
    for (const key of draft.foreignKeys) {
      if (hasOtherValues ? !key.columns.includes(name) : !target || !same(key.columns, [name])) continue;
      draft.foreignKeys = draft.foreignKeys.filter((other) => other !== key);
      draft.changes.push({
        kind: "change",
        summary: `stop ${list(key.columns)} from referring to ${shown(key.table)}`,
        statements: [alter(draft, `DROP CONSTRAINT ${quoteExisting(key.name)}`)],
      });
    }
  }
};

/** Finds the values that a column will have, and no row of the other table has as its id. */
const strayValues = (draft: Draft, { name, field, required }: ColumnSpec, target: Target): Check[] => {
  const { table, columns, project } = draft;
  const column = columns.get(name);
  if (!column?.value) return [];
  const id = project.drafts.get(target.table)?.columns.get(target.column);
  const hasOwnType = column.was !== undefined && !column.altered;
  const type = hasOwnType ? parseType(column.type)?.type : field.dbConfig.type;
  const idType = parseType(id?.type ?? "")?.type;
  // One of the two has to change its type first, and that change says what's in the way.
  if (type && idType && !isComparable(type, idType)) return [];

  const bound: unknown[] = [];
  // In a table of its own, its name can't be taken for that of a column of the other table.
  const given = `(SELECT ${column.value((value) => `$${bound.push(value)}`)} AS value FROM ${quoteIdent(table)}) AS given`;
  const isStray = (value: string) =>
    id?.was === undefined
      ? `${value} IS NOT NULL` // The rows get their ids only now, or there are none.
      : `${value} IS NOT NULL AND NOT EXISTS (SELECT FROM ${quoteIdent(target.table)} AS record WHERE record.${quoteExisting(id.was)} = ${value})`;
  const check: Check = {
    sql: `SELECT count(*) AS count FROM ${given} WHERE ${isStray("given.value")}`,
    values: bound,
    problem: ({ count }) => {
      if (count === 0) return undefined;
      const find = `SELECT value, count(*) FROM ${given} WHERE ${isStray("given.value")} GROUP BY value;`;
      const solutions = [`correct those rows first. To find them: ${toSql({ sql: find, values: bound })}`];
      if (!required && hasOwnType && !column.changedBy) {
        const now = quoteExisting(column.was ?? name);
        const where = isStray(`stray.${now}`);
        solutions.push(
          `empty it in those rows first: UPDATE ${quoteIdent(table)} AS stray SET ${now} = NULL WHERE ${where};`,
        );
      }
      const reason = `${rows(count)} ${count === 1 ? "has" : "have"} ${withArticle(name)} that no row of ${target.table} has`;
      return { reason, solutions };
    },
  };
  return [check];
};

/** Makes a column that's there refer to another table. */
const referTo = (draft: Draft, spec: ColumnSpec, target: Target): Change => {
  const { name } = spec;
  const { table, column, onDelete } = target;
  const other = draft.project.drafts.get(table);
  // Servers that start at the same time all add it. With the same name, only one of them can.
  const constraint = draft.isNew ? quoteIdent(foreignKeyName(draft.entity, name)) : undefined;
  const change: Change = {
    kind: "change",
    summary: `make ${name} refer to ${table}${onDelete === "restrict" ? "" : ` (onDelete: ${onDelete})`}`,
    statements: [alter(draft, addForeignKey(name, target, constraint))],
    checks: strayValues(draft, spec, target),
    afterAll: true,
  };
  if (other && !other.isNew && !isUnique(other.indexes, column)) {
    const makeUnique = `ALTER TABLE ${quoteIdent(table)} ADD UNIQUE (${quoteIdent(column)});`;
    change.problem = {
      reason: `the ${column} of ${table} isn't unique in the database, so a row can't be found by it`,
      solutions: [`make it unique first: ${makeUnique}`],
    };
  }
  return change;
};

const matchForeignKeys = (draft: Draft) => {
  if (draft.other) return;
  const { project, specs, columns, changes, notes } = draft;
  for (const spec of specs.values()) {
    const { name, target } = spec;
    if (!target) continue;
    const other = project.drafts.get(target.table);
    if (other?.other) {
      notes.push(`Postgres doesn't check ${name}, because ${target.table} is ${other.other}.`);
      continue;
    }
    const key = draft.foreignKeys.find((candidate) => isTo(candidate, name, target));
    if (!key) {
      const change = referTo(draft, spec, target);
      const isAutomatic = draft.isNew && other?.isNew;
      changes.push(isAutomatic ? { ...change, automatic: true, otherwise: [change] } : change);
      continue;
    }
    if (onDeleteOf(key) !== target.onDelete) {
      const constraint = quoteExisting(key.name);
      changes.push({
        kind: "change",
        summary: `change onDelete of ${name} from ${onDeleteOf(key)} to ${target.onDelete}`,
        statements: [alter(draft, `DROP CONSTRAINT ${constraint}, ${addForeignKey(name, target, constraint)}`)],
        afterAll: true,
      });
    }
    // It can refuse what the column is filled with, or becomes.
    const column = columns.get(name);
    const change = column?.changedBy ?? column?.addedBy;
    if (change) change.checks = [...(change.checks ?? []), ...strayValues(draft, spec, target)];
  }

  for (const key of draft.foreignKeys) {
    const { table, targets } = key;
    const spec = key.columns.length === 1 ? specs.get(key.columns[0]) : undefined;
    if (!spec || (spec.target && isTo(key, spec.name, spec.target))) continue;
    const entity = project.entities.find(({ dbConfig }) => dbConfig.tableName === table);
    const isToId = entity && same(targets, [getPrimaryKeyField(entity).dbConfig.columnName]);
    const use = isToId ? ` For AdminX to use it, set references to "${entity.key}" in its dbConfig.` : "";
    const drop = alter(draft, `DROP CONSTRAINT ${quoteExisting(key.name)}`).sql;
    notes.push(
      `${spec.name} refers to ${shown(table)}, which the definition doesn't say. It stays.${use} To stop it: ${drop}`,
    );
  }
};

// ---------------------------------------------------------------------------------------------------------------------

/** Every name to look up in the database to compare these entities. */
export const namesOf = (entities: readonly IEntity[]): string[] => [
  ...new Set(
    entities.flatMap((entity) => {
      const { tableName } = entity.dbConfig;
      const unique = columnSpecs(entity).filter((column) => column.unique);
      return [
        tableName,
        ...indexSpecs(entity).map(({ name }) => name),
        ...unique.map(({ name }) => constraintName(tableName, name, "key")),
      ];
    }),
  ),
];

const createNewTable = (draft: Draft, wanted: IndexSpec[]) => {
  const { table, specs, taken } = draft;
  const indexes = wanted.map((index) => createIndex(table, nameIndex(table, index, taken)));
  const create = (columns: readonly ColumnSpec[]): Change => ({
    kind: "add",
    summary: `create the table, with ${columns.length === 1 ? "1 column" : `${columns.length} columns`}`,
    statements: [createTable(table, columns), ...indexes].map((sql) => ({ sql })),
    automatic: true,
  });
  const columns = withForeignKeys(draft, [...specs.values()]);
  const references = columns.flatMap((spec) => (spec.target ? [referTo(draft, spec, spec.target)] : []));
  draft.changes.push({
    ...create(columns),
    // Another table can belong to someone who doesn't let this one refer to it.
    ...(references.length && { otherwise: [create(keepForeignKeys(columns, () => false)), ...references] }),
  });
};

/** Compares a table with its definition, all but its foreign keys to tables that aren't ready for them. */
const compareTable = (entity: IEntity, project: Project, taken: Set<string>): Draft => {
  const table = entity.dbConfig.tableName;
  const live = project.live.get(table);
  const requests = project.requests.get(table) ?? NO_REQUESTS;
  const renamed = (name: string, column: string) => project.requests.get(name)?.rename.get(column) ?? column;
  const draft: Draft = {
    project,
    entity,
    table,
    isNew: !live,
    other: live && otherKind(live),
    requests,
    specs: new Map(columnSpecs(entity, project.entities).map((spec) => [spec.name, spec])),
    columns: new Map(
      live?.columns.map((column) => {
        const { name } = column;
        return [name, { ...column, was: name, value: () => quoteExisting(name) }];
      }),
    ),
    indexes: live?.indexes.map((index) => ({ ...index })) ?? [],
    // They follow when the columns that they refer to get another name.
    foreignKeys:
      live?.foreignKeys.map((key) => ({ ...key, targets: key.targets.map((column) => renamed(key.table, column)) })) ??
      [],
    taken,
    usedFills: new Set(),
    changes: [],
    notes: [],
  };
  project.drafts.set(table, draft);
  if (draft.other) {
    draft.notes.push(`${table} is ${draft.other} in the database. It stays as it is.`);
    return draft;
  }
  const wanted = wantedIndexes(entity);
  if (draft.isNew) {
    createNewTable(draft, wanted);
    return draft;
  }

  renameColumns(draft);
  dropColumns(draft);
  dropUnique(draft, wanted);
  dropForeignKeys(draft);
  matchColumns(draft);
  matchUnique(draft);
  matchIndexes(draft, wanted);
  keepOtherColumns(draft);

  for (const column of requests.fill.keys()) {
    if (draft.usedFills.has(column)) continue;
    draft.notes.push(`${column} isn't filled in, because it's neither new nor about to become required.`);
  }
  return draft;
};

/**
 * What makes the tables match their definitions, table by table, each after the ones it refers to. It only compares:
 * nothing runs, and `checks` say what to ask the database before a change can be made. `inOrder` puts the changes in
 * the order to make them in.
 */
export const compareTables = (
  entities: readonly IEntity[],
  live: readonly LiveTable[],
  requests: ReadonlyMap<string, TableRequests> = new Map(),
): TableComparison[] => {
  const project: Project = {
    entities,
    live: new Map(live.map((table) => [table.name, table])),
    requests,
    drafts: new Map(),
  };
  const taken = new Set(project.live.keys());
  const drafts = inCreationOrder(entities).map((entity) => compareTable(entity, project, taken));
  drafts.forEach(matchForeignKeys);
  return drafts.map(({ table, changes, notes }) => ({ table, changes, notes }));
};
