export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Postgres truncates longer names. */
export const MAX_IDENTIFIER_LENGTH = 63;

/** Whether a name has only letters, digits and underscores, and starts with a letter or underscore. Not its length. */
export const isIdentifier = (name: string): boolean => IDENTIFIER.test(name);

/**
 * Quote a table, column or index name for use in SQL text.
 * Only plain identifiers are accepted, so a name can never break out of its quotes.
 * Values must still be passed as query parameters ($1, $2, ...), never through this.
 */
export const quoteIdent = (name: string): string => {
  if (typeof name !== "string" || !IDENTIFIER.test(name) || name.length > MAX_IDENTIFIER_LENGTH) {
    throw new Error(`Invalid SQL identifier: ${JSON.stringify(name)}`);
  }
  return `"${name}"`;
};

/**
 * Quote a name that was read from the database, such as a column that no definition has. Postgres allows any
 * characters in one. Names from definitions go through `quoteIdent`, and names from requests never reach SQL text.
 */
export const quoteExisting = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/**
 * Escape LIKE/ILIKE wildcards (% and _) and the escape character itself, so user text matches literally.
 * Use with `ESCAPE '\'`, and still pass the result as a query parameter.
 */
export const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (char) => `\\${char}`);
