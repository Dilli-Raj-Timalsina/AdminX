import { existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

const MAX_WIDTH = 100;

const inOneLine = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(inOneLine).join(", ")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const properties = Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${inOneLine(item)}`);
  return properties.length ? `{ ${properties.join(", ")} }` : "{}";
};

const holdsObjects = (value: unknown): boolean =>
  Array.isArray(value) && value.some((item) => typeof item === "object" && item !== null);

/**
 * JSON that people can review: what fits is on one line, such as `"dbConfig": { "type": "varchar" }`, except for lists
 * of objects, such as the fields, which have one item a line.
 */
export const formatJson = (value: unknown, indent = "", before = 0): string => {
  const line = inOneLine(value);
  if (typeof value !== "object" || value === null || line === "{}" || line === "[]") return line;
  const expands = holdsObjects(value) || Object.values(value).some(holdsObjects);
  if (!expands && indent.length + before + line.length <= MAX_WIDTH) return line;

  const inner = `${indent}  `;
  const items = Array.isArray(value)
    ? value.map((item) => `${inner}${formatJson(item, inner)}`)
    : Object.entries(value).map(([key, item]) => {
        const name = `${JSON.stringify(key)}: `;
        return `${inner}${name}${formatJson(item, inner, name.length)}`;
      });
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  return `${open}\n${items.join(",\n")}\n${indent}${close}`;
};

/** The path from a folder to the JSON Schema in the installed package, for `$schema`, if it's installed. */
export const schemaPathFrom = (folder: string): string | undefined => {
  for (let parent = folder; ; parent = dirname(parent)) {
    const schema = join(parent, "node_modules/adminxjs/entity.schema.json");
    if (existsSync(schema)) return relative(folder, schema).split(sep).join("/");
    if (parent === dirname(parent)) return undefined;
  }
};
