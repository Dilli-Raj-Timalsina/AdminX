/**
 * Text for a cell of a markdown table. A line break or a pipe would end the cell, and a backslash can escape the
 * character after it and disappear. In a code span a backslash is shown as it is, so only the pipe is escaped there.
 */
export const tableCell = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/(`[^`]*`)|[\\|]/g, (match, span?: string) => (span ? span.replaceAll("|", "\\|") : `\\${match}`));
