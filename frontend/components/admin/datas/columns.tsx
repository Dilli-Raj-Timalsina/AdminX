"use client";
import { ColumnDef } from "@tanstack/react-table";
import { ArrowUpDown } from "lucide-react";
import { IEntity } from "@adminx/entities";
import { Button } from "@/components/ui/button";
import { EditDialog } from "@/components/edit-dialog";

type RowActions = {
  /** Called after a row was saved in the edit dialog, so the page can refetch. */
  onUpdated: () => void;
  /** Called when the user asks to delete a row; the page owns the confirmation dialog. */
  onDelete: (row: Record<string, any>) => void;
};

const formatValue = (value: unknown) => {
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return value as string | number | null | undefined;
};

export function generateColumns(
  entity: IEntity,
  { onUpdated, onDelete }: RowActions
): ColumnDef<any>[] {
  const columns: ColumnDef<any>[] = entity.fields.map((field) => ({
    accessorKey: field.dbConfig.columnName,
    header: ({ column }) => {
      return (
        <div
          className="text-left text-base font-medium text-gray-800 hover:text-gray-500 flex flex-row items-center justify-start "
          onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
        >
          <span className="whitespace-nowrap">{field.inputOptions.label}</span>
          <ArrowUpDown className="ml-2 h-4 w-4 cursor-pointer hover:text-blue-700" />
        </div>
      );
    },
    cell: ({ row }) => {
      const value = row.original[field.dbConfig.columnName];
      const format = field.displayOptions?.format;
      return (
        <div className="text-left">
          {formatValue(format ? format(value) : value)}
        </div>
      );
    },
  }));

  columns.push({
    id: "actions",
    enableHiding: false,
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
          <EditDialog
            entity={entity}
            initialData={row.original}
            onSaved={onUpdated}
          />
          <Button
            variant="destructive"
            size="sm"
            onClick={() => onDelete(row.original)}
          >
            Delete
          </Button>
        </div>
      );
    },
  });

  return columns;
}
