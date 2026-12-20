"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DataTable } from "@/components/admin/datas/data-table";
import { generateColumns } from "@/components/admin/datas/columns";
import DeleteConfirmationDialog from "@/components/delete-confirmation-dialog";
import { toast } from "sonner";
import { getAllEntities } from "@/server/entity/get-all-entity";
import { deleteEntity } from "@/server/entity/delete-entity";
import { entityList } from "@/lib/store/entity-list";

export default function ListPage({
  params: { entity: entityName },
}: {
  params: { entity: string };
}) {
  const entity = entityList.find((e) => e.dbConfig.tableName === entityName);
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  // The row waiting for delete confirmation; one dialog for the whole table.
  const [pendingDelete, setPendingDelete] = useState<Record<string, any> | null>(null);
  // Kept after the dialog closes so the title doesn't change during its closing animation.
  const [deleteLabel, setDeleteLabel] = useState("this item");

  const requestDelete = useCallback((row: Record<string, any>) => {
    setDeleteLabel(row.name || row.title || "this item");
    setPendingDelete(row);
  }, []);

  const fetchData = useCallback(async () => {
    const res = await getAllEntities(entityName);
    if (res.error) {
      toast.error(res.error, {
        position: "bottom-right",
        duration: 5000,
      });
    }
    setData(Array.isArray(res.data?.responseObject) ? res.data.responseObject : []);
    setLoading(false);
  }, [entityName]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const res = await deleteEntity(pendingDelete.id, entityName);
    if (res.error) {
      toast.error(res.error, {
        position: "bottom-right",
        duration: 5000,
      });
      return;
    }
    toast.success("Record deleted successfully", {
      position: "bottom-right",
      duration: 3000,
      className: "text-blue-500",
    });
    fetchData();
  };

  const columns = useMemo(
    () =>
      entity
        ? generateColumns(entity, { onUpdated: fetchData, onDelete: requestDelete })
        : [],
    [entity, fetchData, requestDelete]
  );

  if (!entity) {
    return <div className="p-10 text-slate-600">Unknown entity “{entityName}”.</div>;
  }

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[300px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500 mx-auto mb-4"></div>
          <p className="text-slate-600">Loading data...</p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <DataTable columns={columns} data={data} />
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
