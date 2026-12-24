import { EditDialog } from "@/components/edit-dialog";
import { Button } from "@/components/ui/button";
import { type EntityField, takesTime } from "@/lib/entity-form";
import { recordHref } from "@/lib/utils";
import type { ColumnDef } from "@tanstack/react-table";
import { type IEntity, isSortable } from "adminxjs/entities";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Link } from "wouter";

type RowActions = {
  /** Called after a row was saved in the edit dialog, so the page can refetch. */
  onUpdated: () => void;
  /** Called when the user asks to delete a row; the page owns the confirmation dialog. */
  onDelete: (row: Record<string, any>) => void;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const dateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A date in the reader's locale. A date-only value is a calendar day, so it's read and shown in UTC. */
const formatDate = (field: EntityField, value: string) => {
  const dateOnly = !takesTime(field) && DATE_ONLY.test(value);
  const date = new Date(dateOnly ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return value;
  return dateOnly ? dateFormat.format(date) : dateTimeFormat.format(date);
};

/** An option's label, or the stored value if no option has it. */
const optionLabel = (field: EntityField, value: unknown) =>
  field.inputOptions.selectOptions?.find((option) => option.value === value)?.label ?? String(value);

/** A field's value as text, as the list and the record page show it: options by label, dates in the reader's locale. */
export const formatValue = (field: EntityField, value: unknown) => {
  if (value === null || value === undefined) return "";
  const { type } = field.inputOptions;
  if (type === "multi-select" && Array.isArray(value)) {
    return value.map((choice) => optionLabel(field, choice)).join(", ");
  }
  if (type === "select") return optionLabel(field, value);
  if (type === "date" && typeof value === "string") return formatDate(field, value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

export function generateColumns(entity: IEntity, { onUpdated, onDelete }: RowActions): ColumnDef<any>[] {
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
      return <div className="text-left">{formatValue(field, row.original[field.dbConfig.columnName])}</div>;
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
          <Button asChild variant="outline">
            <Link href={recordHref(entity.dbConfig.tableName, row.original.id)}>View</Link>
          </Button>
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
