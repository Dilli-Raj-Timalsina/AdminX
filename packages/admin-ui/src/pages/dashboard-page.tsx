import { ArrowRight, BookOpen, Bot, Plus, Table2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { countEntities } from "@/lib/api";
import { useConfig } from "@/lib/config";

/** The number of rows in each table, by table name: undefined while loading, null when the API can't say. */
const useCounts = (tables: string[]) => {
  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const key = tables.join(",");
  useEffect(() => {
    let ignore = false;
    for (const table of key.split(",").filter(Boolean)) {
      countEntities(table).then((total) => {
        if (!ignore) setCounts((current) => ({ ...current, [table]: total ?? null }));
      });
    }
    return () => {
      ignore = true;
    };
  }, [key]);
  return counts;
};

export default function AdminDashboard() {
  const { title, entities, paths } = useConfig();
  const counts = useCounts(entities.map((entity) => entity.dbConfig.tableName));

  return (
    <div className="container mx-auto p-6 space-y-10">
      <div>
        <h1 className="text-3xl font-bold">{title}</h1>
        <p className="text-slate-600 dark:text-slate-400 mt-1">
          {entities.length === 1 ? "1 entity" : `${entities.length} entities`}, each with a REST API
          {paths.docs ? ", API docs" : ""}
          {paths.mcp ? ", MCP tools for AI agents" : ""} and the pages below.
        </p>
      </div>

      {entities.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No entities yet</CardTitle>
            <CardDescription>
              Add an entity definition to the <code>entities</code> array of your adminx.config.ts, or sketch one in the{" "}
              <Link href="/designer" className="underline">
                entity designer
              </Link>
              .
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {entities.map((entity) => {
            const table = entity.dbConfig.tableName;
            const count = counts[table];
            return (
              <Card key={entity.key} className="flex flex-col">
                <CardHeader>
                  <CardTitle className="flex items-baseline justify-between gap-4">
                    <span>{entity.display.pluralName}</span>
                    <span className="text-2xl tabular-nums text-slate-700 dark:text-slate-300" title="Records">
                      {count === undefined ? "…" : count === null ? "—" : count.toLocaleString()}
                    </span>
                  </CardTitle>
                  <CardDescription>
                    {entity.display.description || `${entity.fields.length} fields, in the ${table} table`}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex-1 text-sm text-slate-500 dark:text-slate-400 font-mono">
                  {paths.api}/{table}
                </CardContent>
                <CardFooter className="gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/${table}/list`}>
                      Browse <ArrowRight className="ml-1 h-4 w-4" />
                    </Link>
                  </Button>
                  <Button asChild variant="ghost" size="sm">
                    <Link href={`/${table}/create`}>
                      <Plus className="mr-1 h-4 w-4" /> New {entity.display.singularName.toLowerCase()}
                    </Link>
                  </Button>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {paths.docs && (
          <a href={`${paths.docs}/`} target="_blank" rel="noreferrer" className="block">
            <Card className="h-full transition-shadow hover:shadow-md">
              <CardHeader>
                <BookOpen className="h-6 w-6 text-amber-600 dark:text-amber-400" />
                <CardTitle className="text-lg">API docs</CardTitle>
                <CardDescription>Try every endpoint in Swagger UI, or download the OpenAPI document.</CardDescription>
              </CardHeader>
            </Card>
          </a>
        )}
        {paths.mcp && (
          <Link href="/connect" className="block">
            <Card className="h-full transition-shadow hover:shadow-md">
              <CardHeader>
                <Bot className="h-6 w-6 text-purple-600 dark:text-purple-400" />
                <CardTitle className="text-lg">Connect an AI client</CardTitle>
                <CardDescription>Let Claude or another MCP client read and change this data.</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        )}
        <Link href="/entities" className="block">
          <Card className="h-full transition-shadow hover:shadow-md">
            <CardHeader>
              <Table2 className="h-6 w-6 text-blue-600 dark:text-blue-400" />
              <CardTitle className="text-lg">Entity definitions</CardTitle>
              <CardDescription>See each entity's fields, columns and definition code.</CardDescription>
            </CardHeader>
          </Card>
        </Link>
      </div>
    </div>
  );
}
