import type { IEntity } from "adminxjs/entities";
import { Upload } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { type ImportProblem, importEntities } from "@/lib/api";
import type { EntityField } from "@/lib/entity-form";

type ImportDialogProps = {
  entity: IEntity;
  /** Called after an import, to load the rows again. */
  onImported: () => void;
};

/** The API lists this many problems at most. */
const MAX_PROBLEMS = 100;

/** Whether each row of a file needs a value for a field, which nothing else fills in and which can't be empty. */
const isNeeded = ({ key, dbConfig: { type, nullable, autoTimestamp, default: value } }: EntityField) =>
  !nullable &&
  value === undefined &&
  !autoTimestamp &&
  !(key === "id" && ["uuid", "integer", "smallint"].includes(type));

const columnsOf = (entity: IEntity, isWanted: (field: EntityField) => boolean) =>
  entity.fields.filter(isWanted).map(({ dbConfig }) => dbConfig.columnName);

const summaryOf = ({ created = 0, updated = 0 }: { created?: number; updated?: number }, entity: IEntity) => {
  const { singularName, pluralName } = entity.display;
  const count = (number: number) => `${number} ${(number === 1 ? singularName : pluralName).toLowerCase()}`;
  if (!updated) return `Imported ${count(created)}`;
  return created ? `Created ${created} and updated ${count(updated)}` : `Updated ${count(updated)}`;
};

export function ImportDialog({ entity, onImported }: ImportDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Upload aria-hidden /> Import CSV
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import {entity.display.pluralName.toLowerCase()}</DialogTitle>
          <DialogDescription>
            Each row of the file becomes a record. If anything in it is wrong, nothing is imported.
          </DialogDescription>
        </DialogHeader>
        {/* The dialog's content mounts each time it opens, so the form starts empty. */}
        <ImportForm
          entity={entity}
          onImported={() => {
            setIsOpen(false);
            onImported();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function ImportForm({ entity, onImported }: ImportDialogProps) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [update, setUpdate] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [failure, setFailure] = useState<{ message: string; problems: ImportProblem[] } | null>(null);

  const needed = columnsOf(entity, isNeeded);
  const optional = columnsOf(entity, (field) => !isNeeded(field) && !field.dbConfig.autoTimestamp);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || isImporting) return;
    setIsImporting(true);
    setFailure(null);
    const { data, error, problems } = await importEntities(entity.dbConfig.tableName, file, { update });
    setIsImporting(false);
    if (error !== undefined) return setFailure({ message: error, problems });
    toast.success(summaryOf(data?.responseObject ?? {}, entity), {
      position: "bottom-right",
      duration: 3000,
      className: "text-blue-500 dark:text-blue-400",
    });
    onImported();
  };

  return (
    <form onSubmit={handleSubmit} className="grid min-w-0 gap-4">
      <div className="grid gap-2">
        <Label htmlFor={`${id}-file`}>CSV file</Label>
        <Input
          id={`${id}-file`}
          type="file"
          accept=".csv,text/csv"
          aria-describedby={`${id}-columns`}
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setFailure(null);
          }}
        />
        <p id={`${id}-columns`} className="break-words text-sm text-slate-600 dark:text-slate-400">
          Its first row names the columns.
          {needed.length > 0 && ` Needed: ${needed.join(", ")}.`}
          {optional.length > 0 && ` Optional: ${optional.join(", ")}.`}
        </p>
      </div>
      <div className="flex items-start gap-2">
        <Checkbox
          id={`${id}-update`}
          className="mt-0.5"
          checked={update}
          onCheckedChange={(checked) => setUpdate(checked === true)}
        />
        <Label htmlFor={`${id}-update`} className="font-normal leading-5">
          Update the records whose id is in the file, instead of refusing them
        </Label>
      </div>
      {failure && (
        <div
          role="alert"
          className="min-w-0 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 p-3 text-sm text-red-900 dark:text-red-200"
        >
          {failure.problems.length > 0 ? <Problems problems={failure.problems} /> : <p>{failure.message}</p>}
        </div>
      )}
      <DialogFooter>
        <Button type="submit" size="sm" disabled={!file || isImporting}>
          {isImporting ? "Importing…" : "Import"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Problems({ problems }: { problems: ImportProblem[] }) {
  return (
    <>
      <p className="font-medium">Nothing was imported. Correct this in the file first:</p>
      <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto">
        {problems.map(({ row, column, message }) => (
          <li key={`${row} ${column} ${message}`} className="break-words">
            {row !== undefined && <span className="font-medium">Row {row}: </span>}
            {column !== undefined && <span className="font-mono text-xs">{column} </span>}
            {message}
          </li>
        ))}
      </ul>
      {problems.length >= MAX_PROBLEMS && <p className="mt-2">These are the first {MAX_PROBLEMS} problems.</p>}
    </>
  );
}
