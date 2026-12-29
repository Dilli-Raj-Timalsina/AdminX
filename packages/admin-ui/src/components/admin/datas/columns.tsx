import { RecordLink } from "@/components/admin/datas/record-link";
import { EditDialog } from "@/components/edit-dialog";
import { Button } from "@/components/ui/button";
import { formatValue } from "@/lib/format-value";
import { type Row, idOf } from "@/lib/records";
import { recordHref } from "@/lib/utils";
import { type IEntity, isSortable, referencesOf } from "adminxjs/entities";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { forwardRef } from "react";
import { Link } from "wouter";
import { useSearch } from "wouter/use-browser-location";
import type { EntityColumn } from "./table-features";

type RowActions = {
  /** Called after a row was saved in the edit dialog, so the page can refetch. */
  onUpdated: () => void;
  /** Called when the user asks to delete a row; the page owns the confirmation dialog. */
  onDelete: (row: Row) => void;
};

/** Opens a record's page, and tells it which page, search, sort and filters its link back to the list returns to. */
const ViewLink = forwardRef<HTMLAnchorElement, { href: string }>(({ href, ...props }, ref) => {
  const list = useSearch();
  return (
    <Link ref={ref} href={href} state={{ list }} {...props}>
      View
    </Link>
  );
});
ViewLink.displayName = "ViewLink";

export function generateColumns(
  entity: IEntity,
  entities: readonly IEntity[],
  { onUpdated, onDelete }: RowActions,
): EntityColumn[] {
  const references = referencesOf(entity, entities);
  const columns: EntityColumn[] = entity.fields.map((field) => ({
    accessorKey: field.dbConfig.columnName,
    // The API sorts, so only offer what it accepts: every column but jsonb.
    enableSorting: isSortable(field),
    header: ({ column }) => {
      const label = <span className="whitespace-nowrap">{field.inputOptions.label}</span>;
      if (!column.getCanSort()) {
        return <div className="text-left text-base font-medium text-gray-800 dark:text-slate-100">{label}</div>;
      }
      const sorted = column.getIsSorted();
      const SortIcon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
      return (
        <button
          type="button"
          className="text-left text-base font-medium text-gray-800 dark:text-slate-100 hover:text-gray-500 dark:hover:text-slate-400 flex flex-row items-center justify-start"
          onClick={column.getToggleSortingHandler()}
          title="Sort by this column. Shift-click to add it to the sort."
        >
          {label}
          <SortIcon className={`ml-2 h-4 w-4 ${sorted ? "text-blue-700 dark:text-blue-400" : ""}`} aria-hidden />
        </button>
      );
    },
    cell: ({ row }) => {
      // displayOptions.format is a function, so it stays on the server and isn't applied here.
      const reference = references.find((candidate) => candidate.field === field);
      const record = reference && row.original[reference.name];
      return (
        <div className="text-left">
          {record ? (
            <RecordLink entity={reference.target} row={record} />
          ) : (
            formatValue(field, row.original[field.dbConfig.columnName])
          )}
        </div>
      );
    },
  }));

  columns.push({
    id: "actions",
    enableHiding: false,
    enableSorting: false,
    header: () => {
      return (
        <div className="text-left text-base font-medium text-gray-800 dark:text-slate-100 hover:text-gray-500 dark:hover:text-slate-400 flex items-center justify-start ">
          Actions
        </div>
      );
    },
    cell: ({ row }) => {
      return (
        <div className="flex flex-row gap-2">
          <Button asChild variant="outline">
            <ViewLink href={recordHref(entity.dbConfig.tableName, idOf(entity, row.original))} />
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
