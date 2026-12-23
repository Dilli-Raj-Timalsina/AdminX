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
const display = (path: string) => {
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

/**
 * The entities to serve, complete and checked: reads the JSON files, checks every definition and fills in the defaults.
 * Throws an `EntityDefinitionError` that lists every problem, each with the file or the entity it's in.
 */
export const loadEntities = (sources: readonly EntitySource[]): IEntity[] => {
  const definitions: unknown[] = [];
  const names: Array<string | undefined> = [];
  const unreadable: EntityProblem[] = [];
  const attempt = <T>(path: string, read: (path: string) => T): T | undefined => {
    try {
      return read(path);
    } catch (error) {
      const { message } = error as Error;
      unreadable.push({ message, where: display(path), entity: definitions.length, path: [] });
      return undefined;
    }
  };

  for (const source of sources) {
    if (typeof source !== "string") {
      definitions.push(source);
      names.push(undefined);
      continue;
    }
    for (const file of attempt(resolve(source), jsonFiles) ?? []) {
      definitions.push(attempt(file, readDefinition));
      names.push(display(file));
    }
  }
  if (unreadable.length) throw new EntityDefinitionError(unreadable);
  return resolveEntities(definitions, names);
};
