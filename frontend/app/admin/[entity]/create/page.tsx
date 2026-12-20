"use client";
import { toast } from "sonner";
import { FormBuilder } from "@/components/admin/form/form-builder";
import { entityList } from "@adminx/entities";
import { createEntity } from "@/server/entity/create-entity";
import { useParams, useRouter } from "next/navigation";

export default function CreatePage() {
  // The URL segment is the entity's table name, as in the sidebar links and the API routes.
  const { entity: tableName } = useParams<{ entity: string }>();
  const entity = entityList.find((e) => e.dbConfig.tableName === tableName);
  const router = useRouter();

  const handleSubmit = async (data: Record<string, unknown>) => {
    const res = await createEntity(tableName, data);
    if (res.error) {
      toast.error(res.error, {
        position: "bottom-right",
        duration: 5000,
        className: "text-red-500",
      });
      return res;
    }
    toast.success("Record created successfully", {
      position: "bottom-right",
      duration: 3000,
      className: "text-blue-500",
    });
    router.push(`/admin/${tableName}/list`);
    return res;
  };

  if (!entity) {
    return <div className="p-10 text-slate-600">Unknown entity “{tableName}”.</div>;
  }

  return (
    <div className="container mx-auto py-10">
      <div className="mb-6">
        <h1 className="text-3xl font-bold">
          Create {entity.display.pluralName}
        </h1>
      </div>
      <div className="rounded-md border p-4 max-w-lg">
        <FormBuilder entity={entity} onSubmit={handleSubmit} />
      </div>
    </div>
  );
}
