import type { IEntity } from "adminxjs/entities";
import { useState } from "react";
import { toast } from "sonner";

import { FormBuilder } from "@/components/admin/form/form-builder";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { editEntity } from "@/lib/api";
import { type Row, idOf } from "@/lib/records";

type EditDialogProps = {
  entity: IEntity;
  initialData: Row;
  /** Called after a successful save. */
  onSaved?: () => void;
};

export function EditDialog({ entity, initialData, onSaved }: EditDialogProps) {
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const handleSubmit = async (changes: Record<string, unknown>) => {
    const res = await editEntity(idOf(entity, initialData), entity.dbConfig.tableName, changes);
    if (res.error) {
      toast.error(res.error, {
        position: "bottom-right",
        duration: 5000,
        className: "text-red-500 dark:text-red-400",
      });
      return res;
    }
    toast.success("Record updated successfully", {
      position: "bottom-right",
      duration: 3000,
      className: "text-blue-500 dark:text-blue-400",
    });
    setIsDialogOpen(false);
    onSaved?.();
    return res;
  };

  const handleUnchanged = () => {
    toast.info("Nothing changed", { position: "bottom-right", duration: 3000 });
    setIsDialogOpen(false);
  };

  return (
    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">Edit</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit {entity.display.singularName}</DialogTitle>
          <DialogDescription>Update the fields below, then save your changes.</DialogDescription>
        </DialogHeader>
        {/* The dialog's content mounts each time it opens, so the form starts from the row's current values. */}
        <FormBuilder
          entity={entity}
          mode="edit"
          initialData={initialData}
          onSubmit={handleSubmit}
          onUnchanged={handleUnchanged}
          submitLabel="Save changes"
        />
      </DialogContent>
    </Dialog>
  );
}
