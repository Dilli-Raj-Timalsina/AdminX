import type { IncomingMessage } from "node:http";

type QueryValue = string | string[] | QueryObject;
export type QueryObject = { [key: string]: QueryValue };

/** `price[gte]` → ["price", "gte"]. A key with no brackets, or any other shape, is taken as it is. */
const BRACKETED = /^([^[\]]+)\[([^[\]]+)\]$/;

/** Keys that would reach an object's prototype if they were assigned to it. */
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const add = (target: QueryObject, key: string, value: string) => {
  const current = target[key];
  if (current === undefined) target[key] = value;
  else if (Array.isArray(current)) current.push(value);
  else if (typeof current === "string") target[key] = [current, value];
  // A key that is already an operator object, as in `price[gte]=1&price=2`, keeps its operators.
};

/**
 * The request's query string as list and aggregate filters read it: `price[gte]=10&role=admin` becomes
 * `{ price: { gte: "10" }, role: "admin" }`, and a repeated key becomes an array. AdminX parses the query itself,
 * so filters work the same whatever query parser the app it's mounted in has set, in Express 4 or 5.
 */
export const parseQuery = (req: Pick<IncomingMessage, "url">): QueryObject => {
  const query: QueryObject = Object.create(null);
  const search = req.url?.includes("?") ? req.url.slice(req.url.indexOf("?") + 1) : "";
  for (const [key, value] of new URLSearchParams(search)) {
    const bracketed = BRACKETED.exec(key);
    if (!bracketed) {
      if (!UNSAFE_KEYS.has(key)) add(query, key, value);
      continue;
    }
    const [, name, operator] = bracketed;
    if (UNSAFE_KEYS.has(name) || UNSAFE_KEYS.has(operator)) continue;
    let operators = query[name];
    if (typeof operators === "string" || Array.isArray(operators)) continue; // `price=1&price[gte]=2`: keep the first
    if (operators === undefined) {
      operators = Object.create(null) as QueryObject;
      query[name] = operators;
    }
    add(operators, operator, value);
  }
  return query;
};
