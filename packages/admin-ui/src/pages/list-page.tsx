import { generateColumns } from "@/components/admin/datas/columns";
import { DataTable, type SearchBox } from "@/components/admin/datas/data-table";
import { FilterBar, readFilters, writeFilters } from "@/components/admin/datas/filters";
import DeleteConfirmationDialog from "@/components/delete-confirmation-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { type Filters, type ListParams, getAllEntities } from "@/lib/api";
import { deleteEntity } from "@/lib/api";
import { useEntity } from "@/lib/config";
import type { OnChangeFn, PaginationState, SortingState } from "@tanstack/react-table";
import { type IEntity, isSearchable } from "adminxjs/entities";
import { Plus, SearchX } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Link, useParams } from "wouter";

const DEFAULT_PAGE_SIZE = 25;
/** How long typing must pause before the search runs. */
const SEARCH_DELAY_MS = 300;

type Row = Record<string, any>;
/** A page of rows, the request it answers, and the search it ran. */
type Result = { request: string; rows: Row[]; total: number; search: string; filtered: boolean };

/** How many placeholder rows show while the first page loads. */
const SKELETON_ROWS = 5;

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

  // Read from the URL, so a filtered list survives a reload and can be shared.
  const [filters, setFilters] = useState<Filters>(() => readFilters(entity, window.location.search));
  const changeFilters = (next: Filters) => {
    setFilters(next);
    writeFilters(next);
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  };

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
      ...(Object.keys(filters).length > 0 && { filters }),
    }),
    [pagination, sorting, search, filters],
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
      setResult({
        request,
        rows,
        total,
        search: params.search ?? "",
        filtered: Object.keys(params.filters ?? {}).length > 0,
      });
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

  const { pluralName, singularName, description } = entity.display;
  const createHref = `/${entityName}/create`;
  const clearSearch = () => {
    setSearchText("");
    setSearch("");
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  };

  const header = (
    <div className="flex items-start justify-between gap-4 px-10 pt-6">
      <div>
        <h1 className="text-2xl font-bold">{pluralName}</h1>
        {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
      </div>
      <Button asChild size="sm">
        <Link href={createHref}>
          <Plus className="mr-1 h-4 w-4" /> New {singularName.toLowerCase()}
        </Link>
      </Button>
    </div>
  );

  if (result === null) {
    return (
      <div>
        {header}
        <div className="mx-10 my-6 space-y-3" aria-busy="true">
          <output className="sr-only">Loading {pluralName.toLowerCase()}…</output>
          <Skeleton className="h-9 w-72" />
          {Array.from({ length: SKELETON_ROWS }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders that never reorder
            <Skeleton key={index} className="h-10 w-full" />
          ))}
        </div>
      </div>
    );
  }

  // Nothing at all, or nothing that matches: say which, and offer the way forward.
  const empty: ReactNode = result.filtered ? (
    <EmptyState
      icon={<SearchX className="h-8 w-8 text-slate-400" aria-hidden />}
      title={`No ${pluralName.toLowerCase()} match these filters`}
      action={
        <Button variant="outline" size="sm" onClick={() => changeFilters({})}>
          Clear filters
        </Button>
      }
    />
  ) : result.search ? (
    <EmptyState
      icon={<SearchX className="h-8 w-8 text-slate-400" aria-hidden />}
      title={`No ${pluralName.toLowerCase()} match “${result.search}”`}
      action={
        <Button variant="outline" size="sm" onClick={clearSearch}>
          Clear search
        </Button>
      }
    />
  ) : (
    <EmptyState
      title={`No ${pluralName.toLowerCase()} yet`}
      text={`Create the first ${singularName.toLowerCase()}, or add records through the API or an AI agent.`}
      action={
        <Button asChild size="sm">
          <Link href={createHref}>
            <Plus className="mr-1 h-4 w-4" /> New {singularName.toLowerCase()}
          </Link>
        </Button>
      }
    />
  );

  return (
    <div>
      {header}
      <FilterBar entity={entity} filters={filters} onChange={changeFilters} />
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
        empty={empty}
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

function EmptyState({
  icon,
  title,
  text,
  action,
}: { icon?: ReactNode; title: string; text?: string; action: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center">
      {icon}
      <p className="text-base font-medium text-slate-900">{title}</p>
      {text && <p className="max-w-sm text-sm text-slate-600">{text}</p>}
      <div className="mt-2">{action}</div>
    </div>
  );
}
