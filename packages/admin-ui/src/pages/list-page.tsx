import { generateColumns } from "@/components/admin/datas/columns";
import { DataTable, type SearchBox } from "@/components/admin/datas/data-table";
import DeleteConfirmationDialog from "@/components/delete-confirmation-dialog";
import { Button } from "@/components/ui/button";
import { type ListParams, getAllEntities } from "@/lib/api";
import { deleteEntity } from "@/lib/api";
import { useEntity } from "@/lib/config";
import type { OnChangeFn, PaginationState, SortingState } from "@tanstack/react-table";
import { type IEntity, isSearchable } from "adminxjs/entities";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Link, useParams } from "wouter";

const DEFAULT_PAGE_SIZE = 25;
/** How long typing must pause before the search runs. */
const SEARCH_DELAY_MS = 300;

type Row = Record<string, any>;
/** A page of rows and the request it answers. */
type Result = { request: string; rows: Row[]; total: number };

export default function ListPage() {
  const { table: entityName = "" } = useParams<{ table: string }>();
  const entity = useEntity(entityName);

  if (!entity) {
    return <div className="p-10 text-slate-600">Unknown entity “{entityName}”.</div>;
  }
  // Keyed, so each entity starts on its first page, unsorted and unsearched.
  return <EntityList key={entityName} entity={entity} />;
}

function EntityList({ entity }: { entity: IEntity }) {
  const entityName = entity.dbConfig.tableName;
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const [sorting, setSorting] = useState<SortingState>([]);
  // What's typed in the search box, and the search that runs once typing pauses.
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");

  // The row waiting for delete confirmation; one dialog for the whole table.
  const [pendingDelete, setPendingDelete] = useState<Row | null>(null);
  // Kept after the dialog closes so the title doesn't change during its closing animation.
  const [deleteLabel, setDeleteLabel] = useState("this item");

  const requestDelete = useCallback((row: Row) => {
    setDeleteLabel(row.name || row.title || "this item");
    setPendingDelete(row);
  }, []);

  // Bumped after an edit or delete to load the rows again.
  const [reloadCount, setReloadCount] = useState(0);
  const reload = useCallback(() => setReloadCount((count) => count + 1), []);

  // A new sort shows its first page.
  const handleSortingChange: OnChangeFn<SortingState> = useCallback((updater) => {
    setSorting(updater);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  }, []);

  useEffect(() => {
    const text = searchText.trim();
    if (text === search) return;
    const timer = setTimeout(() => {
      setSearch(text);
      setPagination((current) => ({ ...current, pageIndex: 0 }));
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText, search]);

  const params = useMemo<ListParams>(
    () => ({
      page: pagination.pageIndex + 1,
      pageSize: pagination.pageSize,
      ...(sorting.length > 0 && {
        sort: sorting.map(({ id, desc }) => `${desc ? "-" : ""}${id}`).join(","),
      }),
      ...(search && { search }),
    }),
    [pagination, sorting, search],
  );
  // Identifies the request for the rows to show, so the table can tell when the rows on screen are out of date.
  const request = JSON.stringify([params, reloadCount]);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    // Ignore a response that arrives after a newer request started or the page unmounted.
    let ignore = false;
    getAllEntities(entityName, params).then((res) => {
      if (ignore) return;
      if (res.error) {
        toast.error(res.error, {
          position: "bottom-right",
          duration: 5000,
        });
      }
      const page = res.data?.responseObject;
      const rows: Row[] = Array.isArray(page?.rows) ? page.rows : [];
      const total = typeof page?.total === "number" ? page.total : 0;
      // Past the last page, as after deleting the only row on it: show the last page instead.
      const lastPageIndex = Math.max(Math.ceil(total / params.pageSize) - 1, 0);
      if (rows.length === 0 && lastPageIndex < params.page - 1) {
        setPagination((current) => ({ ...current, pageIndex: lastPageIndex }));
        return;
      }
      setResult({ request, rows, total });
    });
    return () => {
      ignore = true;
    };
  }, [entityName, params, request]);

  /** Deletes the confirmed row. The dialog closes when this resolves to true, and stays open on an error. */
  const handleConfirmDelete = async () => {
    if (!pendingDelete) return false;
    const res = await deleteEntity(pendingDelete.id, entityName);
    if (res.error) {
      toast.error(res.error, {
        position: "bottom-right",
        duration: 5000,
      });
      return false;
    }
    toast.success("Record deleted successfully", {
      position: "bottom-right",
      duration: 3000,
      className: "text-blue-500",
    });
    reload();
    return true;
  };

  const columns = useMemo(
    () => generateColumns(entity, { onUpdated: reload, onDelete: requestDelete }),
    [entity, reload, requestDelete],
  );

  const searchFields = entity.fields.filter(isSearchable);
  const searchBox: SearchBox | undefined = searchFields.length
    ? {
        value: searchText,
        onChange: setSearchText,
        placeholder: `Search ${entity.display.pluralName.toLowerCase()}…`,
        hint: `Finds text in ${searchFields.map((field) => field.inputOptions.label).join(", ")}`,
      }
    : undefined;

  if (result === null) {
    return (
      <div className="flex justify-center items-center min-h-[300px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500 mx-auto mb-4" />
          <p className="text-slate-600">Loading data...</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-4 px-10 pt-6">
        <h1 className="text-2xl font-bold">{entity.display.pluralName}</h1>
        <Button asChild size="sm">
          <Link href={`/${entityName}/create`}>
            <Plus className="mr-1 h-4 w-4" /> New {entity.display.singularName.toLowerCase()}
          </Link>
        </Button>
      </div>
      <DataTable
        columns={columns}
        data={result.rows}
        rowCount={result.total}
        pagination={pagination}
        onPaginationChange={setPagination}
        sorting={sorting}
        onSortingChange={handleSortingChange}
        search={searchBox}
        loading={result.request !== request}
      />
      <DeleteConfirmationDialog
        isOpen={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
        title={`Delete ${deleteLabel}?`}
        description="This action cannot be undone. The item will be permanently deleted from the database."
      />
    </div>
  );
}
