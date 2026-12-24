import { statSync } from "node:fs";
import { resolve } from "node:path";

import { type AdminxConfig, type ResolvedConfig, resolveConfig } from "@/config";
import { type EntityProblem, type IEntity, findEntityProblems, resolveEntity } from "@/entities";
import type { EntityDefinition } from "@/entities";
import { type FoundDefinition, displayPath, findDefinitions } from "@/load-entities";

/** Something the agent, or the person it works for, can put right. The message says how. */
export class BuilderError extends Error {}

/** A project as the builder sees it: its definitions as they were found, valid or not, and where new ones go. */
export type Project = {
  /** The config file, as an absolute path. */
  configFile: string;
  /** Where the config says to look for JSON definitions, so where new ones go. */
  folder?: string;
  /** Where AdminX serves each part. */
  paths: ResolvedConfig["paths"];
  /** Whether AdminX creates the missing tables when it starts. */
  syncTables: boolean;
  found: FoundDefinition[];
};

const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

/** Reads the project of a config that was loaded from `configFile`. Mistakes in the definitions don't stop it. */
export const readProject = (config: AdminxConfig, configFile: string): Project => {
  const folders = config.entities.filter((source) => typeof source === "string").map((source) => resolve(source));
  const { paths, syncTables } = resolveConfig({ ...config, entities: [] });
  return {
    configFile,
    folder: folders.find(isFolder),
    paths,
    syncTables,
    found: findDefinitions(config.entities),
  };
};

/** The definition's key as it's written, if it has one. */
export const keyOf = (definition: unknown): string | undefined => {
  const key = typeof definition === "object" && definition !== null && "key" in definition ? definition.key : undefined;
  return typeof key === "string" && key ? key : undefined;
};

/** What to call a definition in messages: its file, or its key when it's in the project's code. */
export const nameOf = ({ definition, file }: FoundDefinition): string =>
  file ? displayPath(file) : `Entity "${keyOf(definition) ?? "?"}" in the project's code`;

/**
 * The problems in these definitions, one a line, with those of files that can't be read first. They're all of the
 * project's, unless `partial` says that some may be missing.
 */
export const problemLines = (
  found: readonly FoundDefinition[],
  names = found.map(nameOf),
  partial = found.some(({ unreadable }) => unreadable !== undefined),
): string[] => {
  const readable = found.flatMap((definition, index) => (definition.unreadable ? [] : [index]));
  const problems: EntityProblem[] = findEntityProblems(
    readable.map((index) => found[index].definition),
    readable.map((index) => names[index]),
    { partial },
  );
  return [
    ...found.flatMap(({ unreadable }, index) => (unreadable ? [`${names[index]}: ${unreadable}`] : [])),
    ...problems.map(({ where, message }) => `${where}: ${message}`),
  ];
};

/** The complete entity, or undefined when the definition has mistakes of its own. It may refer to any entity. */
export const resolveIfValid = (definition: unknown): IEntity | undefined =>
  findEntityProblems([definition], undefined, { partial: true }).length
    ? undefined
    : resolveEntity(definition as EntityDefinition);
