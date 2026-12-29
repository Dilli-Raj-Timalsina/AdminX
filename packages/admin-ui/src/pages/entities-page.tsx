import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useConfig } from "@/lib/config";
import {
  type IEntity,
  type OnDelete,
  describeDeletion,
  describeRules,
  fieldRules,
  referencesOf,
  referrersOf,
} from "adminxjs/entities";
import { Copy, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";

// Functions in a definition (saveOptions.validate, ...) stay on the server, so they are not shown.
const toCode = (entity: IEntity) =>
  `import type { IEntity } from "adminxjs";\n\nexport const ${entity.display.singularName.replace(/\W/g, "")}Entity: IEntity = ${JSON.stringify(entity, null, 2)};\n`;

const fieldFlags = (field: IEntity["fields"][number]) =>
  [
    field.dbConfig.nullable && "nullable",
    field.dbConfig.default !== undefined && `${JSON.stringify(field.dbConfig.default)} by default`,
    field.dbConfig.unique && "unique",
    field.dbConfig.indexed && "indexed",
    field.dbConfig.references && `refers to ${field.dbConfig.references}`,
    field.inputOptions.required && "required",
    field.inputOptions.readOnly && "read-only",
    field.inputOptions.hidden && "hidden",
    ...describeRules(fieldRules(field)),
  ]
    .filter(Boolean)
    .join(", ");

const Detail = ({ label, value, mono }: { label: string; value: string; mono?: boolean }) => (
  <div>
    <p className="text-slate-500 dark:text-slate-400">{label}</p>
    <p className={mono ? "font-mono" : undefined}>{value}</p>
  </div>
);

/** What deleting the record that a field refers to does, where `plural` are the records with the field. */
const onDeleteText = (onDelete: OnDelete, plural: string) =>
  ({
    restrict: `One can't be deleted while ${plural} refer to it.`,
    cascade: `Deleting one deletes its ${plural} too.`,
    "set-null": "Deleting one empties this field.",
  })[onDelete];

/** What an entity's fields refer to, and which fields of others refer to it. */
function Relations({
  entity,
  entities,
  onOpen,
}: { entity: IEntity; entities: readonly IEntity[]; onOpen: (key: string) => void }) {
  const references = referencesOf(entity, entities);
  const referrers = referrersOf(entity, entities);
  const link = (other: IEntity) => (
    <button
      type="button"
      className="text-blue-700 dark:text-blue-400 hover:underline"
      onClick={() => onOpen(other.key)}
    >
      {other.display.pluralName}
    </button>
  );
  return (
    <div className="space-y-2 text-sm">
      <h3 className="text-base font-semibold">Relations</h3>
      {!references.length && !referrers.length && <p className="text-slate-500 dark:text-slate-400">None</p>}
      <ul className="space-y-1">
        {references.map(({ field, target }) => (
          <li key={field.key}>
            <span className="font-mono">{field.dbConfig.columnName}</span> refers to {link(target)}.{" "}
            {onDeleteText(field.dbConfig.onDelete ?? "restrict", entity.display.pluralName.toLowerCase())}
          </li>
        ))}
        {referrers.map(({ entity: other, field }) => (
          <li key={`${other.key}.${field.key}`}>
            {link(other)} refer to it in <span className="font-mono">{field.dbConfig.columnName}</span>.
          </li>
        ))}
      </ul>
      {referrers.length > 0 && (
        <p className="text-slate-500 dark:text-slate-400">
          Deleting one: {describeDeletion(entity, entities).join(" ")}
        </p>
      )}
    </div>
  );
}

export default function ManageEntitiesPage() {
  const { entities: entityList, paths } = useConfig();
  const [openKey, setOpenKey] = useState(entityList[0]?.key);
  const copyCode = async (entity: IEntity) => {
    await navigator.clipboard.writeText(toCode(entity));
    toast.success("Entity code copied to clipboard!");
  };

  return (
    <div className="container mx-auto p-6">
      <div className="flex justify-between items-start gap-4 mb-6">
        <div>
          <h1 className="text-3xl font-bold">Entity Definitions</h1>
          <p className="text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            The entities this API and admin panel are generated from. They are defined in the TypeScript and JSON files
            that your adminx.config.ts lists; editing them here is not supported yet.
          </p>
        </div>
        <Button asChild>
          <Link href="/designer">
            <Plus className="mr-2 h-4 w-4" /> Create New Entity
          </Link>
        </Button>
      </div>

      <Card className="w-full">
        <Tabs value={openKey} onValueChange={setOpenKey} className="w-full">
          <CardHeader>
            <div className="flex justify-between items-center gap-4">
              <CardTitle>Entities</CardTitle>
              <TabsList>
                {entityList.map((entity) => (
                  <TabsTrigger key={entity.key} value={entity.key}>
                    {entity.display.singularName}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            <CardDescription>Fields, relations and the definition code for each entity</CardDescription>
          </CardHeader>

          {entityList.map((entity) => (
            <TabsContent key={entity.key} value={entity.key}>
              <CardContent className="space-y-6">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                  <Detail label="Key" value={entity.key} mono />
                  <Detail label="Table" value={entity.dbConfig.tableName} mono />
                  <Detail label="API" value={`${paths.api}/${entity.dbConfig.tableName}`} mono />
                  <Detail label="Description" value={entity.display.description || "—"} />
                </div>

                <div>
                  <h3 className="font-semibold mb-2">Fields</h3>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Label</TableHead>
                        <TableHead>Column</TableHead>
                        <TableHead>DB type</TableHead>
                        <TableHead>Input</TableHead>
                        <TableHead>Options</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {entity.fields.map((field) => (
                        <TableRow key={field.key}>
                          <TableCell>{field.inputOptions.label}</TableCell>
                          <TableCell className="font-mono">{field.dbConfig.columnName}</TableCell>
                          <TableCell className="font-mono">{field.dbConfig.type}</TableCell>
                          <TableCell>{field.inputOptions.type}</TableCell>
                          <TableCell className="text-slate-600 dark:text-slate-400">
                            {fieldFlags(field) || "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <Relations entity={entity} entities={entityList} onOpen={setOpenKey} />

                <details>
                  <summary className="cursor-pointer font-semibold">Definition code</summary>
                  <pre className="mt-2 bg-slate-100 dark:bg-slate-900 rounded-md p-4 text-sm overflow-auto whitespace-pre-wrap">
                    {toCode(entity)}
                  </pre>
                </details>
              </CardContent>
              <CardFooter className="flex justify-end">
                <Button variant="secondary" onClick={() => copyCode(entity)}>
                  <Copy className="h-4 w-4 mr-2" /> Copy Code
                </Button>
              </CardFooter>
            </TabsContent>
          ))}
        </Tabs>
      </Card>
    </div>
  );
}
