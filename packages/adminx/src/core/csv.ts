// CSV as RFC 4180 describes it, and as spreadsheets write it. Nothing here knows about entities.

/** A cell as it was read: its text, or null when there's nothing in it. A pair of quotes (`""`) is empty text instead. */
export type Cell = string | null;

/** A line of cells, with its number as a spreadsheet shows it, counting from 1. A cell with line breaks is in one row. */
export type CsvRow = { row: number; cells: Cell[] };

/** A file that can't be read as CSV, and the row where that shows. */
export class CsvError extends Error {
  constructor(
    readonly row: number,
    message: string,
  ) {
    super(message);
  }
}

/** What separates cells. Spreadsheets write semicolons where the comma is the decimal sign, and tabs when they copy. */
const SEPARATORS = [",", ";", "\t"];

/** The separator that the first line has the most of. */
const separatorOf = (text: string): string => {
  const [firstLine] = text.split(/[\r\n]/, 1);
  const count = (separator: string) => firstLine.split(separator).length;
  return SEPARATORS.reduce((best, separator) => (count(separator) > count(best) ? separator : best));
};

/** The rows of a CSV file. Rows without a value are left out, and still count. */
export const parseCsv = (file: string): CsvRow[] => {
  // It comes from a request, where a list or an object could take the place of text, and give a length of its own.
  if (typeof file !== "string") throw new TypeError("A CSV file has to be text");
  const text = file;
  const separator = separatorOf(text);
  const endOfCell = new RegExp(`[${separator}\r\n]`, "g");
  const rows: CsvRow[] = [];
  let at = 0;

  const readQuoted = (row: number): string => {
    let value = "";
    for (let from = at + 1; ; ) {
      const quote = text.indexOf('"', from);
      if (quote < 0) throw new CsvError(row, "A cell starts with a quote and has no closing one");
      value += text.slice(from, quote);
      at = quote + 1;
      if (text[at] !== '"') return value;
      value += '"'; // Two quotes stand for one.
      from = at + 1;
    }
  };

  const readCell = (row: number): Cell => {
    if (text[at] === '"') {
      const value = readQuoted(row);
      if (at < text.length && ![separator, "\r", "\n"].includes(text[at])) {
        throw new CsvError(row, 'A cell has text after its closing quote. Write a quote inside a cell as ""');
      }
      return value;
    }
    endOfCell.lastIndex = at;
    const end = endOfCell.exec(text)?.index ?? text.length;
    const value = text.slice(at, end);
    at = end;
    return value || null;
  };

  for (let row = 1; at < text.length; row++) {
    const cells = [readCell(row)];
    while (text[at] === separator) {
      at++;
      cells.push(readCell(row));
    }
    at += text.startsWith("\r\n", at) ? 2 : 1;
    if (cells.some((cell) => cell !== null)) rows.push({ row, cells });
  }
  return rows;
};

const quote = (text: string) => (text === "" || /[",;\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** One line of a CSV file, with its line break. */
export const csvLine = (cells: readonly Cell[]): string =>
  `${cells.map((cell) => (cell === null ? "" : quote(cell))).join(",")}\r\n`;

/** Text that a spreadsheet would run as a formula. A number or a phone number that starts with + or - is harmless. */
const isFormula = (text: string) => /^[=@\t\r]/.test(text) || (/^[+-]/.test(text) && !/^[+-][\d\s().-]*$/.test(text));

/**
 * Text that anyone may have entered, made safe to open in a spreadsheet: an apostrophe in front keeps it from running
 * as a formula (https://owasp.org/www-community/attacks/CSV_Injection). `fromSpreadsheet` takes it away again, so text
 * comes back as it was, also when it had an apostrophe there itself.
 */
export const toSpreadsheet = (text: string): string => (isFormula(text.replace(/^'+/, "")) ? `'${text}` : text);

export const fromSpreadsheet = (text: string): string =>
  text.startsWith("'") && isFormula(text.replace(/^'+/, "")) ? text.slice(1) : text;
