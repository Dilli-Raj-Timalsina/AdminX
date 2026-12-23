import { Console } from "node:console";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { BuilderError } from "@/builder/project";
import { createBuilderServer } from "@/builder/server";
import { loadConfig } from "./load";
import { CliError, runCommand } from "./output";

/**
 * Serves the builder over stdio, for the MCP client that started this process. The config is loaded again for each
 * call, so the builder sees the project as it is now, and a config with mistakes doesn't stop the server.
 */
export const mcp = (cwd: string, { config, approve }: { config?: string; approve?: boolean }) => {
  // Standard output carries the protocol, and a config or a package it imports may log there.
  globalThis.console = new Console(process.stderr, process.stderr);
  if (process.stdin.isTTY) {
    console.error(
      `This is an MCP server: an MCP client starts it and talks to it here. To add it to Claude Code, stop this with Ctrl+C and run:\n\n  claude mcp add adminx-builder -- ${runCommand()} mcp\n`,
    );
  }
  // A config may hold a database pool or a timer, which would keep the process running after its client is gone.
  process.stdin.once("close", () => process.exit(0));

  const load = () =>
    loadConfig(cwd, config).catch((error: Error) => {
      throw error instanceof CliError ? new BuilderError(error.message) : error;
    });
  serveStdio(() => createBuilderServer({ load, approve }), {
    onerror: (error) => console.error(`[adminx] ${error.message}`),
  });
};
