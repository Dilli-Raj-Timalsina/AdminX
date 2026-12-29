import { type IEntity, describeDeletion, referencesOf, titleFieldsOf, titleOf } from "adminxjs/entities";
import { ArrowLeft } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Link, useLocation, useParams } from "wouter";
import { useHistoryState } from "wouter/use-browser-location";

import { RecordLink } from "@/components/admin/datas/record-link";
import DeleteConfirmationDialog from "@/components/delete-confirmation-dialog";
import { EditDialog } from "@/components/edit-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { deleteEntity, getEntity } from "@/lib/api";
import { useConfig, useEntity } from "@/lib/config";
import type { EntityField } from "@/lib/entity-form";
import { formatValue } from "@/lib/format-value";
import { type Row, includeAllOf, nameOf } from "@/lib/records";
import { recordId } from "@/lib/utils";

type Result = { row: Row } | { missing: true } | { error: string };

export default function RecordPage() {
  const { table = "", id: param = "" } = useParams<{ table: string; id: string }>();
  const id = recordId(param);
  const entity = useEntity(table);

  if (!entity) {
    return <div className="p-10 text-slate-600 dark:text-slate-400">Unknown entity “{table}”.</div>;
  }
  // Keyed, so each record starts by loading rather than showing the one before it.
  return <EntityRecord key={`${table}/${id}`} entity={entity} id={id} />;
}

function EntityRecord({ entity, id }: { entity: IEntity; id: string }) {
  const { tableName } = entity.dbConfig;
  const { singularName, pluralName } = entity.display;
  // The list as it was when its View link opened this page. A link from elsewhere, or a new tab, has none.
  const { list } = useHistoryState<{ list?: unknown } | null>() ?? {};
  const listHref = `/${tableName}/list${typeof list === "string" ? list : ""}`;
  const { entities } = useConfig();
  const include = includeAllOf(entity, entities);
  const [, navigate] = useLocation();

  const [result, setResult] = useState<Result | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // Bumped to load the record again, after an edit or a failed request.
  const [reloadCount, setReloadCount] = useState(0);
  const reload = useCallback(() => setReloadCount((count) => count + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadCount asks for the record again
  useEffect(() => {
    // Ignore a response that arrives after a newer request started or the page unmounted.
    let ignore = false;
    getEntity(id, tableName, include).then((res) => {
      if (ignore) return;
      const row = res.data?.responseObject;
      if (row) setResult({ row });
      // 400: the id in the URL can't be one of this entity's, such as "abc" for a uuid.
      else if (res.status === 404 || res.status === 400) setResult({ missing: true });
      else setResult({ error: res.error ?? "The API sent no record" });
    });
    return () => {
      ignore = true;
    };
  }, [id, tableName, include, reloadCount]);

  /** Deletes the record. The dialog stays open when this resolves to false. */
  const handleConfirmDelete = async () => {
    const res = await deleteEntity(id, tableName);
    if (res.error) {
      toast.error(res.error, { position: "bottom-right", duration: 5000 });
      return false;
    }
    toast.success("Record deleted successfully", {
      position: "bottom-right",
      duration: 3000,
      className: "text-blue-500 dark:text-blue-400",
    });
    // Replaced, so the back button doesn't lead to a record that's gone.
    navigate(listHref, { replace: true });
    return true;
  };

  const row = result && "row" in result ? result.row : undefined;
  const name = row && titleFieldsOf(entity).length ? titleOf(entity, row) : undefined;

  let content: ReactNode;
  if (result === null) {
    content = (
      <div className="space-y-3" aria-busy="true">
        <output className="sr-only">Loading {singularName.toLowerCase()}…</output>
        {entity.fields.map((field) => (
          <Skeleton key={field.dbConfig.columnName} className="h-8 w-full" />
        ))}
      </div>
    );
  } else if ("missing" in result) {
    content = (
      <Message
        title={`${singularName} not found`}
        text={`No ${singularName.toLowerCase()} has the id “${id}”. It may have been deleted.`}
        action={
          <Button asChild variant="outline" size="sm">
            <Link href={listHref}>See all {pluralName.toLowerCase()}</Link>
          </Button>
        }
      />
    );
  } else if ("error" in result) {
    content = (
      <Message
        title={`Couldn't load this ${singularName.toLowerCase()}`}
        text={result.error}
        action={
          <Button variant="outline" size="sm" onClick={reload}>
            Try again
          </Button>
        }
      />
    );
  } else {
    const references = referencesOf(entity, entities);
    content = (
      <dl className="divide-y rounded-md border">
        {entity.fields.map((field) => {
          const reference = references.find((candidate) => candidate.field === field);
          const record = reference && result.row[reference.name];
          return (
            <div key={field.dbConfig.columnName} className="grid gap-1 px-4 py-3 md:grid-cols-[12rem_1fr] md:gap-4">
              <dt className="text-sm font-medium text-slate-600 dark:text-slate-400">{field.inputOptions.label}</dt>
              <dd className="min-w-0 break-words text-sm">
                {record ? (
                  <RecordLink entity={reference.target} row={record} />
                ) : (
                  <Value field={field} value={result.row[field.dbConfig.columnName]} />
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    );
  }

  return (
    <div className="mx-10 my-6 max-w-4xl">
      <Link
        href={listHref}
        className="inline-flex items-center text-sm text-slate-600 dark:text-slate-400 hover:underline"
      >
        <ArrowLeft className="mr-1 h-4 w-4" aria-hidden /> {pluralName}
      </Link>
      <div className="mb-6 mt-2 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold">{name || singularName}</h1>
          {name && <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{singularName}</p>}
        </div>
        {row && (
          <div className="flex gap-2">
            <EditDialog entity={entity} initialData={row} onSaved={reload} />
            <Button variant="destructive" onClick={() => setConfirmingDelete(true)}>
              Delete
            </Button>
          </div>
        )}
      </div>
      {content}
      <DeleteConfirmationDialog
        isOpen={confirmingDelete}
        onClose={() => setConfirmingDelete(false)}
        onConfirm={handleConfirmDelete}
        title={`Delete ${row ? nameOf(entity, row) : "this item"}?`}
        description={["This can't be undone.", ...describeDeletion(entity, entities)].join(" ")}
      />
    </div>
  );
}

/** A value as the list shows it, but whole: text keeps its line breaks, and JSON is indented. */
function Value({ field, value }: { field: EntityField; value: unknown }) {
  if (value === null || value === undefined || value === "") {
    return (
      <span className="text-slate-400">
        <span aria-hidden>—</span>
        <span className="sr-only">Empty</span>
      </span>
    );
  }
  if (field.inputOptions.type === "json") {
    return (
      <pre className="overflow-x-auto rounded bg-slate-50 dark:bg-slate-900 p-3 font-mono text-xs">
        {JSON.stringify(value, null, 2)}
      </pre>
    );
  }
  return <span className="whitespace-pre-wrap break-words">{formatValue(field, value)}</span>;
}

function Message({ title, text, action }: { title: string; text: string; action: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border py-10 text-center">
      <p className="text-base font-medium text-slate-900 dark:text-slate-100">{title}</p>
      <p className="max-w-md break-words px-4 text-sm text-slate-600 dark:text-slate-400">{text}</p>
      <div className="mt-2">{action}</div>
    </div>
  );
}
