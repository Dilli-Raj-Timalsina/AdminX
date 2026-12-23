import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useConfig } from "@/lib/config";
import { type IEntity, describeRules, fieldRules } from "adminxjs/entities";
import { Copy, Plus } from "lucide-react";
import { toast } from "sonner";
import { Link } from "wouter";

// Functions in a definition (saveOptions.validate, ...) stay on the server, so they are not shown.
const toCode = (entity: IEntity) =>
  `import type { IEntity } from "adminxjs";\n\nexport const ${entity.display.singularName.replace(/\W/g, "")}Entity: IEntity = ${JSON.stringify(entity, null, 2)};\n`;

const fieldFlags = (field: IEntity["fields"][number]) =>
  [
    field.dbConfig.nullable && "nullable",
    field.dbConfig.unique && "unique",
    field.dbConfig.indexed && "indexed",
    field.inputOptions.required && "required",
    field.inputOptions.readOnly && "read-only",
    field.inputOptions.hidden && "hidden",
    ...describeRules(fieldRules(field)),
  ]
    .filter(Boolean)
    .join(", ");

const Detail = ({ label, value, mono }: { label: string; value: string; mono?: boolean }) => (
  <div>
    <p className="text-slate-500">{label}</p>
    <p className={mono ? "font-mono" : undefined}>{value}</p>
  </div>
);

export default function ManageEntitiesPage() {
  const { entities: entityList, paths } = useConfig();
  const copyCode = async (entity: IEntity) => {
    await navigator.clipboard.writeText(toCode(entity));
    toast.success("Entity code copied to clipboard!");
  };

  return (
    <div className="container mx-auto p-6">
      <div className="flex justify-between items-start gap-4 mb-6">
        <div>
          <h1 className="text-3xl font-bold">Entity Definitions</h1>
          <p className="text-slate-600 mt-1 max-w-2xl">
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
        <Tabs defaultValue={entityList[0]?.key} className="w-full">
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
                          <TableCell className="text-slate-600">{fieldFlags(field) || "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <div>
                  <h3 className="font-semibold mb-2">Relations</h3>
                  {entity.relations.length ? (
                    <ul className="text-sm space-y-1">
                      {entity.relations.map((relation) => (
                        <li key={relation.key}>
                          <span className="font-mono">{relation.key}</span>: {relation.type} →{" "}
                          {relation.targetEntityKey}.{relation.targetFieldKey}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-slate-500">None</p>
                  )}
                  <p className="text-xs text-slate-500 mt-2">Relations are not created in the database yet.</p>
                </div>

                <details>
                  <summary className="cursor-pointer font-semibold">Definition code</summary>
                  <pre className="mt-2 bg-slate-100 rounded-md p-4 text-sm overflow-auto whitespace-pre-wrap">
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
