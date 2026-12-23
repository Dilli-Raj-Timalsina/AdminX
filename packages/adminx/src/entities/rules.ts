import { z } from "zod";

import type { IDbColumnType, IEntityField } from "./types";

type Field = IEntityField<IDbColumnType>;
type SaveOptions = NonNullable<Field["saveOptions"]>;

/** The rules in `saveOptions` that are data rather than functions, so JSON definitions have them too. */
const RULES = ["min", "max", "minLength", "maxLength", "pattern", "patternMessage", "format"] as const;
export type FieldRules = Pick<SaveOptions, (typeof RULES)[number]>;

/** The field's rules, or undefined when it has none. */
export const fieldRules = (field: Field): FieldRules | undefined => {
  const rules = RULES.flatMap((rule) => {
    const value = field.saveOptions?.[rule];
    return value === undefined ? [] : [[rule, value]];
  });
  return rules.length ? Object.fromEntries(rules) : undefined;
};

/** With the u flag, as JSON Schema validators read the patterns in the API docs and the MCP tool schemas. */
export const compilePattern = (pattern: string): RegExp => new RegExp(pattern, "u");

/** The formats a text field can have, with the words for them. */
export const FORMATS = {
  email: { schema: () => z.email(), what: "an email address", example: "ada@example.com" },
  // Only web addresses: a javascript: or data: URL is a valid URL too, and unsafe in a link.
  url: { schema: () => z.url({ protocol: /^https?$/ }), what: "a web address", example: "https://example.com" },
} as const;

const hasFormat = (format: keyof typeof FORMATS, value: string): boolean => {
  const result = FORMATS[format].schema().safeParse(value);
  // Zod accepts a URL with spaces around it, and returns it without them.
  return result.success && result.data === value;
};

/** Characters as people and Postgres count them: an emoji is one, although JavaScript stores it as two. */
const countCharacters = (text: string): number => [...text].length;
const characters = (count: number): string => `${count} character${count === 1 ? "" : "s"}`;

/**
 * The rules a value breaks, as messages for whoever sent it. An empty list means the value is fine. The API and the
 * admin panel's forms both check with this, so they refuse the same values with the same words.
 */
export const brokenRules = (field: Field, value: unknown): string[] => {
  const { min, max, minLength, maxLength, pattern, patternMessage, format } = fieldRules(field) ?? {};
  const { label } = field.inputOptions;
  const messages: string[] = [];
  if (typeof value === "number") {
    if (min !== undefined && value < min) messages.push(`${label} must be at least ${min}`);
    if (max !== undefined && value > max) messages.push(`${label} must be at most ${max}`);
  }
  if (typeof value === "string") {
    const length = countCharacters(value);
    if (minLength !== undefined && length < minLength) {
      messages.push(`${label} must be at least ${characters(minLength)} long`);
    }
    if (maxLength !== undefined && length > maxLength) {
      messages.push(`${label} must be at most ${characters(maxLength)} long`);
    }
    if (format && !hasFormat(format, value)) {
      messages.push(`${label} must be ${FORMATS[format].what}, such as ${FORMATS[format].example}`);
    }
    if (pattern !== undefined && !compilePattern(pattern).test(value)) {
      messages.push(patternMessage ?? `${label} must match the pattern ${pattern}`);
    }
  }
  return messages;
};

/** The rules in a few words each, such as "at least 0" and "an email address". `code` marks a pattern up as code. */
export const describeRules = (rules: FieldRules = {}, code = (pattern: string) => pattern): string[] => {
  const { min, max, minLength, maxLength, pattern, patternMessage, format } = rules;
  return [
    min !== undefined && `at least ${min}`,
    max !== undefined && `at most ${max}`,
    minLength !== undefined && `at least ${characters(minLength)}`,
    maxLength !== undefined && `at most ${characters(maxLength)}`,
    format && FORMATS[format].what,
    pattern !== undefined && `matches ${code(pattern)}${patternMessage ? ` (${patternMessage})` : ""}`,
  ].filter((rule): rule is string => Boolean(rule));
};
