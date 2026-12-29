import { FormBuilder } from "@/components/admin/form/form-builder";
import { useUnsavedChanges } from "@/components/unsaved-changes";
import { createEntity } from "@/lib/api";
import { useEntity } from "@/lib/config";
import { useState } from "react";
import { toast } from "sonner";
import { useLocation, useParams } from "wouter";

export default function CreatePage() {
  // The URL segment is the entity's table name, as in the sidebar links and the API routes.
  const { table: tableName = "" } = useParams<{ table: string }>();
  const entity = useEntity(tableName);
  const [, navigate] = useLocation();
  // Bumped to start with an empty form, when the page stays after its changes are discarded.
  const [formCount, setFormCount] = useState(0);
  const changes = useUnsavedChanges(() => setFormCount((count) => count + 1));

  const handleSubmit = async (data: Record<string, unknown>) => {
    const res = await createEntity(tableName, data);
    if (res.error) {
      toast.error(res.error, {
        position: "bottom-right",
        duration: 5000,
        className: "text-red-500 dark:text-red-400",
      });
      return res;
    }
    toast.success("Record created successfully", {
      position: "bottom-right",
      duration: 3000,
      className: "text-blue-500 dark:text-blue-400",
    });
    changes.forget();
    navigate(`/${tableName}/list`);
    return res;
  };

  if (!entity) {
    return <div className="p-10 text-slate-600 dark:text-slate-400">Unknown entity “{tableName}”.</div>;
  }

  return (
    <div className="container mx-auto py-10">
      <div className="mb-6">
        <h1 className="text-3xl font-bold">Create {entity.display.pluralName}</h1>
      </div>
      <div className="rounded-md border p-4 max-w-lg">
        {/* The page stays when it changes from one entity to another. The form doesn't, or it would keep its values. */}
        {changes.guarded(
          <FormBuilder
            key={`${tableName} ${formCount}`}
            entity={entity}
            onSubmit={handleSubmit}
            onDirtyChange={changes.setIsDirty}
          />,
        )}
      </div>
    </div>
  );
}
