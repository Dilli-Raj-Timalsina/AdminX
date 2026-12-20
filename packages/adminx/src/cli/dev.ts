import { type ChildProcess, spawn } from "node:child_process";
import { type FSWatcher, watch } from "node:fs";
import { dirname, join, relative } from "node:path";

import { dim, yellow } from "./output";

/** Changes to these files restart the server. */
const WATCHED = /\.(?:[cm]?[jt]sx?|json)$|(?:^|[\\/])\.env(?:\.[\w.-]+)?$/;
/** Folders whose changes never restart it. */
const IGNORED =
  /(?:^|[\\/])(?:node_modules|\.git|dist|build|coverage|\.next|\.turbo|\.cache|api-docs|adminx-docs)(?:[\\/]|$)/;

const RESTART_DELAY_MS = 150;

/**
 * Run `adminx start` in a child process, and start it again when a source file, the config or .env changes. A child
 * process gets a fresh module cache and database pool each time, so nothing leaks between restarts.
 */
export const dev = (cwd: string, cli: string, args: string[]) => {
  let child: ChildProcess | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopping = false;

  const start = () => {
    // Running from source, execArgv holds tsx's loader; from the package, it's empty.
    child = spawn(process.execPath, [...process.execArgv, cli, "start", ...args], {
      cwd,
      stdio: "inherit",
      env: { ...process.env, NODE_ENV: process.env.NODE_ENV ?? "development" },
    });
    child.once("exit", (code, signal) => {
      child = undefined;
      if (stopping) process.exit(0);
      if (code !== 0 && signal === null) console.log(dim("\nAdminX stopped. Waiting for a file to change…"));
    });
  };

  const stopChild = () =>
    new Promise<void>((resolve) => {
      if (!child) return resolve();
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
    });

  const restart = (file: string) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      console.log(dim(`\n${file} changed. Restarting…`));
      await stopChild();
      start();
    }, RESTART_DELAY_MS);
  };

  // The project's folder, and, when AdminX itself runs from source (developing AdminX), its own source folder.
  const folders = cli.endsWith(".ts") ? [cwd, dirname(dirname(cli))] : [cwd];
  const watchers: FSWatcher[] = [];
  for (const folder of folders) {
    try {
      watchers.push(
        watch(folder, { recursive: true }, (_event, file) => {
          if (file && WATCHED.test(file) && !IGNORED.test(file)) restart(relative(cwd, join(folder, file)));
        }),
      );
    } catch (error) {
      console.log(yellow(`Can't watch ${folder} for changes (${(error as Error).message}). It won't restart AdminX.`));
    }
  }

  const shutdown = async () => {
    stopping = true;
    for (const watcher of watchers) watcher.close();
    clearTimeout(timer);
    await stopChild();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  start();
};
