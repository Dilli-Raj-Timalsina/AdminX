import type { z } from "zod";

const quote = (value: unknown) => (typeof value === "string" ? `'${value}'` : String(value));

/**
 * Error map passed to each `safeParse`, so messages read as instructions to clients and agents
 * ("Required", the allowed values and the one received) and no global Zod state changes.
 * Returning `undefined` keeps Zod's own message.
 */
export const errorMap = (issue: z.core.$ZodRawIssue): string | undefined => {
  if (issue.code === "invalid_type" && issue.input === undefined) return "Required";
  if (issue.code === "invalid_value" && issue.values.length > 0) {
    const expected = issue.values.map(quote).join(" | ");
    return issue.input === undefined
      ? `Invalid enum value. Expected ${expected}`
      : `Invalid enum value. Expected ${expected}, received ${quote(issue.input)}`;
  }
  if (issue.code === "unrecognized_keys") {
    return `Unrecognized key(s) in object: ${issue.keys.map(quote).join(", ")}`;
  }
  return undefined;
};
