import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, isAbsolute, join, relative, resolve } from "node:path";

import type { EntityDefinition, IEntity } from "@/entities";
import { EntityDefinitionError, type EntityProblem } from "@/entities/check";
import { resolveEntities } from "@/entities/define";

/**
 * An entity to serve: a definition, or the path of a JSON file that holds one, or of a folder whose JSON files each
 * hold one. Paths are relative to the working directory, or in `adminx.config.ts`, to its folder when the CLI loads it.
 */
export type EntitySource = EntityDefinition | IEntity | string;

/** A path for messages: relative to the working directory when it's inside it. */
export const displayPath = (path: string) => {
  const shown = relative(process.cwd(), path);
  return !shown || shown.startsWith("..") || isAbsolute(shown) ? path : shown;
};

/** The JSON files a path stands for: itself, or the ones directly in the folder, by name. */
const jsonFiles = (path: string): string[] => {
  const found = statSync(path, { throwIfNoEntry: false });
  // With the whole path, which shows what a relative one was relative to.
  if (!found) throw new Error(`there's no file or folder at ${path}`);
  if (found.isDirectory()) {
    return readdirSync(path)
      .filter((name) => extname(name) === ".json" && !name.startsWith("."))
      .sort()
      .map((name) => join(path, name));
  }
  if (extname(path) !== ".json") {
    throw new Error("isn't a JSON file or a folder. Import a definition in TypeScript or JavaScript, and list that.");
  }
  return [path];
};

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    const reason = (error as Error).message.replace(/\s+/g, " ").replace(/ is not valid JSON$/, "");
    throw new Error(`isn't valid JSON: ${reason}`);
  }
};

const readDefinition = (file: string): unknown => {
  // Some editors on Windows start the file with a byte order mark, which JSON.parse refuses.
  const definition = parseJson(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  if (Array.isArray(definition)) throw new Error("holds a list. Put each entity in a file of its own, as an object.");
  return definition;
};

/** A definition as it was found: not checked yet, and without its defaults. */
export type FoundDefinition = {
  definition?: unknown;
  /** The JSON file it's in, as an absolute path. A definition from code has none. */
  file?: string;
  /** Why the file or folder can't be read. */
  unreadable?: string;
};

/** Every definition these sources stand for, in order. Files that can't be read say why, instead of throwing. */
export const findDefinitions = (sources: readonly EntitySource[]): FoundDefinition[] => {
  const attempt = <T>(file: string, read: (path: string) => T[]): Array<T | FoundDefinition> => {
    try {
      return read(file);
    } catch (error) {
      return [{ file, unreadable: (error as Error).message }];
    }
  };
  return sources.flatMap((source) => {
    if (typeof source !== "string") return [{ definition: source }];
    return attempt(resolve(source), jsonFiles).flatMap((file) =>
      typeof file === "string" ? attempt(file, () => [{ file, definition: readDefinition(file) }]) : [file],
    );
  });
};

/**
 * The entities to serve, complete and checked: reads the JSON files, checks every definition and fills in the defaults.
 * Throws an `EntityDefinitionError` that lists every problem, each with the file or the entity it's in.
 */
export const loadEntities = (sources: readonly EntitySource[]): IEntity[] => {
  const found = findDefinitions(sources);
  const unreadable = found.flatMap(({ unreadable: message, file = "" }, entity): EntityProblem[] =>
    message ? [{ message, where: displayPath(file), entity, path: [] }] : [],
  );
  if (unreadable.length) throw new EntityDefinitionError(unreadable);
  return resolveEntities(
    found.map(({ definition }) => definition),
    found.map(({ file }) => file && displayPath(file)),
  );
};
