import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { IEntity } from "@adminx/entities";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { editEntity } from "@/server/entity/edit-entity";

type EditDialogProps = {
  entity: IEntity;
  initialData: Record<string, any>;
  /** Called after a successful save. */
  onSaved?: () => void;
};

export function EditDialog({ entity, initialData, onSaved }: EditDialogProps) {
  const [formData, setFormData] = useState(initialData);
  const [isLoading, setIsLoading] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const handleOpenChange = (open: boolean) => {
    // Start from the row's current values every time the dialog opens.
    if (open) setFormData(initialData);
    setIsDialogOpen(open);
  };

  const handleChange = (key: string, value: any) => {
    setFormData((prevData) => ({
      ...prevData,
      [key]: value,
    }));
  };

  const handleSubmit = async () => {
    setIsLoading(true);
    // Only editable fields are sent; the id and other read-only columns can't be changed.
    const changes = Object.fromEntries(
      entity.fields
        .filter((field) => !field.inputOptions.readOnly)
        .map((field) => [field.dbConfig.columnName, formData[field.dbConfig.columnName]])
    );
    const res = await editEntity(initialData.id, entity.dbConfig.tableName, changes);
    setIsLoading(false);

    if (res.error) {
      toast.error(res.error, {
        position: "bottom-right",
        duration: 5000,
        className: "text-red-500",
      });
      return;
    }
    toast.success("Record updated successfully", {
      position: "bottom-right",
      duration: 3000,
      className: "text-blue-500",
    });
    setIsDialogOpen(false);
    onSaved?.();
  };

  return (
    <Dialog open={isDialogOpen} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline">Edit</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Edit {entity.display.singularName}</DialogTitle>
          <DialogDescription>
            Update the fields below, then save your changes.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          {entity.fields.map((field) => {
            const fieldValue = formData[field.dbConfig.columnName] ?? "";

            return (
              <div
                key={field.dbConfig.columnName}
                className="grid grid-cols-4 w-full items-center gap-4"
              >
                <Label
                  htmlFor={field.dbConfig.columnName}
                  className="text-right"
                >
                  {field.inputOptions.label}
                </Label>
                {field.inputOptions.type === "checkbox" ? (
                  <Checkbox
                    id={field.dbConfig.columnName}
                    checked={!!fieldValue}
                    onCheckedChange={(checked) => {
                      handleChange(field.dbConfig.columnName, checked === true);
                    }}
                    disabled={field.inputOptions.readOnly}
                  />
                ) : field.inputOptions.type === "select" ? (
                  <Select
                    value={fieldValue}
                    onValueChange={(value) => {
                      handleChange(field.dbConfig.columnName, value);
                    }}
                    disabled={field.inputOptions.readOnly}
                  >
                    <SelectTrigger className="col-span-3">
                      <SelectValue
                        placeholder={field.inputOptions.placeholder}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {field.inputOptions.selectOptions?.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={field.dbConfig.columnName}
                    value={fieldValue}
                    onChange={(e) =>
                      handleChange(field.dbConfig.columnName, e.target.value)
                    }
                    placeholder={field.inputOptions.placeholder}
                    disabled={field.inputOptions.readOnly}
                    className="col-span-3"
                  />
                )}
              </div>
            );
          })}
        </div>
        <DialogFooter>
          <Button type="button" onClick={handleSubmit} isLoading={isLoading}>
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
