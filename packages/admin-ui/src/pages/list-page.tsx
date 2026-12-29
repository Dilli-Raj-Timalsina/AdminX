import { generateColumns } from "@/components/admin/datas/columns";
import { DataTable, type SearchBox } from "@/components/admin/datas/data-table";
import { FilterBar } from "@/components/admin/datas/filters";
import DeleteConfirmationDialog from "@/components/delete-confirmation-dialog";
import { ImportDialog } from "@/components/import-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useListState } from "@/hooks/use-list-state";
import { type Filters, type ListParams, deleteEntity, exportUrl, getAllEntities } from "@/lib/api";
import { useConfig, useEntity } from "@/lib/config";
import { type ListState, sortParam } from "@/lib/list-state";
import { type Row, idOf, includeAllOf, nameOf } from "@/lib/records";
import type { OnChangeFn, PaginationState, SortingState, Updater } from "@tanstack/react-table";
import { type IEntity, describeDeletion, searchesOf } from "adminxjs/entities";
import { Download, Plus, SearchX } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Link, useParams } from "wouter";

/** How long typing must pause before the search runs. */
const SEARCH_DELAY_MS = 300;

/** What TanStack Table asks for: a new value, or a function that makes it from the current one. */
const update = <T,>(updater: Updater<T>, current: T): T =>
  typeof updater === "function" ? (updater as (current: T) => T)(current) : updater;

const firstPage = ({ pagination }: ListState) => ({ ...pagination, pageIndex: 0 });

/** A page of rows, the request it answers, and the search it ran. */
type Result = { request: string; rows: Row[]; total: number; search: string; filtered: boolean };

/** How many placeholder rows show while the first page loads. */
const SKELETON_ROWS = 5;

export default function ListPage() {
  const { table: entityName = "" } = useParams<{ table: string }>();
  const entity = useEntity(entityName);

  if (!entity) {
    return <div className="p-10 text-slate-600 dark:text-slate-400">Unknown entity “{entityName}”.</div>;
  }
  // Keyed, so that nothing on the page is left from another entity, such as its rows.
  return <EntityList key={entityName} entity={entity} />;
}

function EntityList({ entity }: { entity: IEntity }) {
  const entityName = entity.dbConfig.tableName;
  const { entities, paths } = useConfig();
  const [{ pagination, sorting, search, filters }, change] = useListState(entity, entities);
  // What's typed in the search box. The search runs once typing pauses.
  const [searchText, setSearchText] = useState(search);
  // The box follows a search that comes from somewhere else, such as the Back button.
  const [lastSearch, setLastSearch] = useState(search);
  if (search !== lastSearch) {
    setLastSearch(search);
    if (searchText.trim() !== search) setSearchText(search);
  }

  const changeFilters = (next: Filters) => change((current) => ({ filters: next, pagination: firstPage(current) }));

  // The row waiting for delete confirmation; one dialog for the whole table.
  const [pendingDelete, setPendingDelete] = useState<Row | null>(null);
  // Kept after the dialog closes so the title doesn't change during its closing animation.
  const [deleteLabel, setDeleteLabel] = useState("this item");

  const requestDelete = useCallback(
    (row: Row) => {
      setDeleteLabel(nameOf(entity, row));
      setPendingDelete(row);
    },
    [entity],
  );

  // Bumped after an edit or delete to load the rows again.
  const [reloadCount, setReloadCount] = useState(0);
  const reload = useCallback(() => setReloadCount((count) => count + 1), []);

  const handlePaginationChange: OnChangeFn<PaginationState> = useCallback(
    (updater) => change((current) => ({ pagination: update(updater, current.pagination) })),
    [change],
  );
  // A new sort shows its first page.
  const handleSortingChange: OnChangeFn<SortingState> = useCallback(
    (updater) => change((current) => ({ sorting: update(updater, current.sorting), pagination: firstPage(current) })),
    [change],
  );

  useEffect(() => {
    const text = searchText.trim();
    if (text === search) return;
    const timer = setTimeout(
      () => change((current) => ({ search: text, pagination: firstPage(current) })),
      SEARCH_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [searchText, search, change]);

  const params = useMemo<ListParams>(() => {
    const include = includeAllOf(entity, entities);
    return {
      page: pagination.pageIndex + 1,
      pageSize: pagination.pageSize,
      ...(sorting.length > 0 && { sort: sortParam(entity, entities, sorting) }),
      ...(search && { search }),
      ...(include && { include }),
      ...(Object.keys(filters).length > 0 && { filters }),
    };
  }, [entity, entities, pagination, sorting, search, filters]);
  // Identifies the request for the rows to show, so the table can tell when the rows on screen are out of date.
  const request = JSON.stringify([params, reloadCount]);
  const [result, setResult] = useState<Result | null>(null);
  const [loadError, setLoadError] = useState<{ request: string; message: string } | null>(null);

  useEffect(() => {
    // Ignore a response that arrives after a newer request started or the page unmounted.
    let ignore = false;
    getAllEntities(entityName, params).then((res) => {
      if (ignore) return;
      const page = res.data?.responseObject;
      if (res.error || !Array.isArray(page?.rows) || typeof page?.total !== "number") {
        setLoadError({ request, message: res.error ?? "The API sent an unexpected response" });
        return;
      }
      setLoadError(null);
      const rows: Row[] = page.rows;
      const total: number = page.total;
      // Past the last page, as after deleting the only row on it: show the last page instead.
      const lastPageIndex = Math.max(Math.ceil(total / params.pageSize) - 1, 0);
      if (rows.length === 0 && lastPageIndex < params.page - 1) {
        change((current) => ({ pagination: { ...current.pagination, pageIndex: lastPageIndex } }));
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
  }, [entityName, params, request, change]);

  /** Deletes the confirmed row. The dialog closes when this resolves to true, and stays open on an error. */
  const handleConfirmDelete = async () => {
    if (!pendingDelete) return false;
    const res = await deleteEntity(idOf(entity, pendingDelete), entityName);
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
      className: "text-blue-500 dark:text-blue-400",
    });
    reload();
    return true;
  };

  const columns = useMemo(
    () => generateColumns(entity, entities, { onUpdated: reload, onDelete: requestDelete }),
    [entity, entities, reload, requestDelete],
  );

  const searches = searchesOf(entity, entities);
  const searchBox: SearchBox | undefined = searches.length
    ? {
        value: searchText,
        onChange: setSearchText,
        placeholder: `Search ${entity.display.pluralName.toLowerCase()}…`,
        hint: `Finds text in ${searches.map(({ field }) => field.inputOptions.label).join(", ")}`,
      }
    : undefined;

  const { pluralName, singularName, description } = entity.display;
  const createHref = `/${entityName}/create`;
  const clearSearch = () => {
    setSearchText("");
    change((current) => ({ search: "", pagination: firstPage(current) }));
  };

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-4 px-10 pt-6">
      <div>
        <h1 className="text-2xl font-bold">{pluralName}</h1>
        {description && <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{description}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <ImportDialog entity={entity} onImported={reload} />
        <Button asChild variant="outline" size="sm">
          {/* The rows on every page of the list as it is, with its filters, search and order. */}
          <a href={exportUrl(paths.api, entityName, params)} download={`${entityName}.csv`}>
            <Download aria-hidden /> Export CSV
          </a>
        </Button>
        <Button asChild size="sm">
          <Link href={createHref}>
            <Plus className="mr-1 h-4 w-4" /> New {singularName.toLowerCase()}
          </Link>
        </Button>
      </div>
    </div>
  );

  const currentError = loadError?.request === request ? loadError.message : null;

  if (result === null) {
    return (
      <div>
        {header}
        {currentError ? (
          <div role="alert" className="mx-10 my-6 flex flex-col items-center gap-2 rounded-md border py-10 text-center">
            <p className="text-base font-medium text-slate-900 dark:text-slate-100">
              Couldn't load {pluralName.toLowerCase()}
            </p>
            <p className="max-w-md break-words px-4 text-sm text-slate-600 dark:text-slate-400">{currentError}</p>
            <div className="mt-2">
              <Button variant="outline" size="sm" onClick={reload}>
                Try again
              </Button>
            </div>
          </div>
        ) : (
          <div className="mx-10 my-6 space-y-3" aria-busy="true">
            <output className="sr-only">Loading {pluralName.toLowerCase()}…</output>
            <Skeleton className="h-9 w-72" />
            {Array.from({ length: SKELETON_ROWS }, (_, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders that never reorder
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        )}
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
      text={`Create the first ${singularName.toLowerCase()}, import a CSV file, or add records through the API or an AI agent.`}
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
      {currentError && (
        <div
          role="alert"
          className="mx-10 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-900 dark:text-red-200"
        >
          <div className="min-w-0">
            <p className="font-medium">Couldn't load {pluralName.toLowerCase()}</p>
            <p className="break-words text-red-700 dark:text-red-300">{currentError}</p>
          </div>
          <Button variant="outline" size="sm" onClick={reload}>
            Try again
          </Button>
        </div>
      )}
      <DataTable
        columns={columns}
        data={result.rows}
        rowCount={result.total}
        pagination={pagination}
        onPaginationChange={handlePaginationChange}
        sorting={sorting}
        onSortingChange={handleSortingChange}
        search={searchBox}
        loading={result.request !== request && currentError === null}
        empty={empty}
      />
      <DeleteConfirmationDialog
        isOpen={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
        title={`Delete ${deleteLabel}?`}
        description={["This can't be undone.", ...describeDeletion(entity, entities)].join(" ")}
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
      <p className="text-base font-medium text-slate-900 dark:text-slate-100">{title}</p>
      {text && <p className="max-w-sm text-sm text-slate-600 dark:text-slate-400">{text}</p>}
      <div className="mt-2">{action}</div>
    </div>
  );
}
