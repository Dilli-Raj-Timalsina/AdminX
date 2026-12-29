import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { absoluteUrl, useConfig } from "@/lib/config";

/** A block of text to copy, with a button that copies it. */
function Snippet({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="relative">
      <pre className="bg-slate-900 text-slate-100 rounded-md p-4 pr-12 text-sm whitespace-pre-wrap break-all">
        {text}
      </pre>
      <Button
        variant="ghost"
        size="icon"
        className="absolute top-2 right-2 text-slate-300 hover:text-white hover:bg-slate-700"
        onClick={copy}
        aria-label="Copy"
      >
        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      </Button>
    </div>
  );
}

/** A name for the server in clients' configuration: the title in kebab case. */
const serverName = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "adminx";

export default function ConnectPage() {
  const { title, entities, paths } = useConfig();
  if (!paths.mcp) {
    return (
      <div className="p-10 text-slate-600 dark:text-slate-400">
        The MCP server is turned off in this app's AdminX configuration.
      </div>
    );
  }
  const url = absoluteUrl(paths.mcp);
  const name = serverName(title);
  const tools = entities.flatMap((entity) =>
    ["list", "aggregate", "get", "create", "update", "delete"].map(
      (action) => `${entity.dbConfig.tableName}_${action}`,
    ),
  );

  return (
    <div className="container mx-auto p-6 space-y-6 max-w-3xl">
      <div>
        <h1 className="text-3xl font-bold">Connect an AI client</h1>
        <p className="text-slate-600 dark:text-slate-400 mt-1">
          This app serves an MCP server at <code className="font-mono">{url}</code>. Connect Claude or another MCP
          client to it, and the client can describe, list, create, update and delete the records here.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Claude Code</CardTitle>
          <CardDescription>Run this in your project's folder:</CardDescription>
        </CardHeader>
        <CardContent>
          <Snippet text={`claude mcp add --transport http ${name} ${url}`} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Cursor, VS Code and other clients</CardTitle>
          <CardDescription>
            Add the server to the client's MCP configuration, such as <code>.cursor/mcp.json</code> or{" "}
            <code>.vscode/mcp.json</code> (where the key is <code>servers</code>):
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Snippet text={JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Clients that only start local servers</CardTitle>
          <CardDescription>Bridge to the HTTP endpoint with mcp-remote:</CardDescription>
        </CardHeader>
        <CardContent>
          <Snippet
            text={JSON.stringify(
              { mcpServers: { [name]: { command: "npx", args: ["-y", "mcp-remote", url] } } },
              null,
              2,
            )}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Tools</CardTitle>
          <CardDescription>
            Start with <code>describe_entities</code>, which explains the data model. Every tool goes through the same
            validation as the REST API.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1 font-mono text-sm">
            {["describe_entities", ...tools].map((tool) => (
              <li key={tool}>{tool}</li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <p className="text-sm text-slate-500 dark:text-slate-400">
        The endpoint has no authentication of its own: anyone who can reach it can change the data. Keep it on a private
        network, or put it behind your app's authentication before you deploy.
      </p>
    </div>
  );
}
