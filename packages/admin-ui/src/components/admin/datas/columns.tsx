import { EditDialog } from "@/components/edit-dialog";
import { Button } from "@/components/ui/button";
import type { EntityField } from "@/lib/entity-form";
import { formatValue } from "@/lib/format-value";
import { type Row, labelOf } from "@/lib/records";
import type { ColumnDef } from "@tanstack/react-table";
import { type IEntity, type Reference, isSortable, referencesOf } from "adminxjs/entities";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

type RowActions = {
  /** Called after a row was saved in the edit dialog, so the page can refetch. */
  onUpdated: () => void;
  /** Called when the user asks to delete a row; the page owns the confirmation dialog. */
  onDelete: (row: Row) => void;
};

/** A cell's text. A column that refers to a record shows its name, or the id when the record wasn't read with the row. */
const cellText = (field: EntityField, row: Row, reference?: Reference) => {
  const record = reference && row[reference.name];
  return record ? labelOf(reference.target, record) : formatValue(field, row[field.dbConfig.columnName]);
};

export function generateColumns(
  entity: IEntity,
  entities: readonly IEntity[],
  { onUpdated, onDelete }: RowActions,
): ColumnDef<any>[] {
  const references = referencesOf(entity, entities);
  const columns: ColumnDef<any>[] = entity.fields.map((field) => ({
    accessorKey: field.dbConfig.columnName,
    // The API sorts, so only offer what it accepts: every column but jsonb.
    enableSorting: isSortable(field),
    header: ({ column }) => {
      const label = <span className="whitespace-nowrap">{field.inputOptions.label}</span>;
      if (!column.getCanSort()) {
        return <div className="text-left text-base font-medium text-gray-800">{label}</div>;
      }
      const sorted = column.getIsSorted();
      const SortIcon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
      return (
        <button
          type="button"
          className="text-left text-base font-medium text-gray-800 hover:text-gray-500 flex flex-row items-center justify-start"
          onClick={column.getToggleSortingHandler()}
          title="Sort by this column. Shift-click to add it to the sort."
        >
          {label}
          <SortIcon className={`ml-2 h-4 w-4 ${sorted ? "text-blue-700" : ""}`} aria-hidden />
        </button>
      );
    },
    cell: ({ row }) => {
      // displayOptions.format is a function, so it stays on the server and isn't applied here.
      const reference = references.find((candidate) => candidate.field === field);
      return <div className="text-left">{cellText(field, row.original, reference)}</div>;
    },
  }));

  columns.push({
    id: "actions",
    enableHiding: false,
    enableSorting: false,
    header: () => {
      return (
        <div className="text-left text-base font-medium text-gray-800 hover:text-gray-500 flex items-center justify-start ">
          Actions
        </div>
      );
    },
    cell: ({ row }) => {
      return (
        <div className="flex flex-row gap-2">
          <EditDialog entity={entity} initialData={row.original} onSaved={onUpdated} />
          <Button variant="destructive" size="sm" onClick={() => onDelete(row.original)}>
            Delete
          </Button>
        </div>
      );
    },
  });

  return columns;
}
