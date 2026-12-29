import type { IEntity } from "@/entities";
import { TEXT_TYPES } from "@/entities/columns";
import type { EntityField } from "@/entities/utils";
import { type Cell, csvLine, toSpreadsheet } from "./csv";

/** Excel takes a file without it for the computer's own encoding, and garbles everything but English. */
const BYTE_ORDER_MARK = "\uFEFF";

const toCell = ({ dbConfig: { type } }: EntityField, value: unknown): Cell => {
  if (value === null || value === undefined) return null;
  if (type === "jsonb") return JSON.stringify(value);
  return TEXT_TYPES.has(type) ? toSpreadsheet(String(value)) : String(value);
};

/** A CSV file of an entity's rows, piece by piece: the column names, then a line for each row. */
export async function* toCsv(entity: IEntity, batches: AsyncIterable<Array<Record<string, unknown>>>) {
  yield BYTE_ORDER_MARK + csvLine(entity.fields.map((field) => field.dbConfig.columnName));
  for await (const rows of batches) {
    yield rows
      .map((row) => csvLine(entity.fields.map((field) => toCell(field, row[field.dbConfig.columnName]))))
      .join("");
  }
}
