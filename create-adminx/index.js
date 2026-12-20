#!/usr/bin/env node
// create-adminx: creates a project that uses AdminX (the adminxjs package) in a new folder, and installs it.
// No runtime dependencies, so `npm create adminx` starts fast.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const pkg = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const TEMPLATE_DIR = fileURLToPath(new URL("./template", import.meta.url));
const DEFAULT_DIR = "my-adminx-app";
const IS_WINDOWS = process.platform === "win32";

const HELP = `create-adminx ${pkg.version}

Create an AdminX project: Postgres tables, a validated REST API, OpenAPI docs,
an admin panel and MCP tools from one entity definition.

Usage
  npm create adminx@latest [directory]
  pnpm create adminx [directory]
  yarn create adminx [directory]
  bun create adminx [directory]

Options
  --no-install   Don't install the dependencies
  --no-git       Don't initialize a git repository
  -y, --yes      Use defaults instead of asking (directory: ${DEFAULT_DIR})
  -v, --version  Print the version
  -h, --help     Print this help
`;

const color = (code) => (text) =>
  process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${text}\x1b[0m` : text;
const bold = color(1);
const dim = color(2);
const green = color(32);
const red = color(31);

/** Turns a folder name into a valid package.json name: lowercase, URL-safe. */
export function toPackageName(input) {
  const name = input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9._~-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[._-]+/, "")
    .replace(/-+$/, "");
  return name || "adminx-app";
}

/** Docker Compose project names allow lowercase letters, digits, dashes and underscores. */
export function toComposeName(packageName) {
  return packageName.replace(/[^a-z0-9_-]/g, "-").replace(/^[^a-z0-9]+/, "") || "adminx-app";
}

/** The package manager that ran create-adminx, from the user agent it sets, such as "pnpm/10.0.0 npm/? node/v24". */
export function detectPackageManager(userAgent = process.env.npm_config_user_agent ?? "") {
  const name = userAgent.split("/")[0];
  return ["pnpm", "yarn", "bun"].includes(name) ? name : "npm";
}

/** How to run a package.json script with that package manager: `npm run dev`, but `pnpm dev`. */
export function runScript(packageManager) {
  return packageManager === "npm" || packageManager === "bun" ? `${packageManager} run` : packageManager;
}

function isEmptyDir(dir) {
  if (!fs.existsSync(dir)) return true;
  return fs.readdirSync(dir).every((entry) => entry === ".git" || entry === ".DS_Store");
}

// On Windows, npm, pnpm and yarn are .cmd shims that need a shell. git is a real executable,
// and a shell would split its quoted arguments (the commit message), so it runs without one.
function exec(command, args, options = {}) {
  return spawnSync(command, args, { stdio: "ignore", shell: IS_WINDOWS && command !== "git", ...options });
}

function commandWorks(command) {
  return exec(command, ["--version"]).status === 0;
}

function renameGitignores(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== ".git") renameGitignores(full);
    } else if (entry.name === "_gitignore") {
      fs.renameSync(full, path.join(dir, ".gitignore"));
    }
  }
}

function editFile(file, edit) {
  if (!fs.existsSync(file)) return;
  fs.writeFileSync(file, edit(fs.readFileSync(file, "utf8")));
}

async function askForDirectory() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${bold("Project folder")} ${dim(`(${DEFAULT_DIR})`)}: `);
    return answer.trim() || DEFAULT_DIR;
  } finally {
    rl.close();
  }
}

export async function main(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        "no-install": { type: "boolean" },
        "no-git": { type: "boolean" },
        yes: { type: "boolean", short: "y" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    console.error(red(error.message));
    console.error("Run create-adminx --help for the options.");
    return 1;
  }
  const { values, positionals } = parsed;

  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (values.version) {
    console.log(pkg.version);
    return 0;
  }
  if (positionals.length > 1) {
    console.error(red(`Expected one directory, got ${positionals.length}: ${positionals.join(" ")}`));
    return 1;
  }
  if (!fs.existsSync(TEMPLATE_DIR)) {
    console.error(red("The template is missing from this package. Reinstall create-adminx and try again."));
    return 1;
  }

  const interactive = process.stdin.isTTY && process.stdout.isTTY && !values.yes;
  const dirArg = positionals[0] ?? (interactive ? await askForDirectory() : DEFAULT_DIR);
  const targetDir = path.resolve(dirArg);
  const relativeDir = path.relative(process.cwd(), targetDir) || ".";

  if (!isEmptyDir(targetDir)) {
    console.error(red(`${relativeDir} already exists and isn't empty. Pick a new folder name.`));
    return 1;
  }

  const projectName = toPackageName(path.basename(targetDir));
  const packageManager = detectPackageManager();
  const run = runScript(packageManager);
  console.log(`\nCreating ${bold(projectName)} in ${relativeDir === "." ? "this folder" : relativeDir}...`);

  // Copy the template and restore the files npm can't publish under their real names.
  fs.mkdirSync(targetDir, { recursive: true });
  fs.cpSync(TEMPLATE_DIR, targetDir, { recursive: true });
  renameGitignores(targetDir);

  editFile(path.join(targetDir, "package.json"), (text) => {
    const json = JSON.parse(text);
    json.name = projectName;
    return `${JSON.stringify(json, null, 2)}\n`;
  });
  for (const file of ["README.md", "AGENTS.md"]) {
    editFile(path.join(targetDir, file), (text) =>
      text.replaceAll("{{projectName}}", projectName).replaceAll("{{run}}", run),
    );
  }
  // A compose project name per app, so two AdminX apps don't share one database container.
  editFile(path.join(targetDir, "docker-compose.yml"), (text) =>
    text.replace(/^name: .*$/m, `name: ${toComposeName(projectName)}`),
  );

  const envExample = path.join(targetDir, ".env.example");
  const env = path.join(targetDir, ".env");
  if (fs.existsSync(envExample) && !fs.existsSync(env)) fs.copyFileSync(envExample, env);

  let gitReady = false;
  if (!values["no-git"] && commandWorks("git")) {
    // Inside an existing repository (a monorepo, say), leave git alone.
    if (exec("git", ["rev-parse", "--is-inside-work-tree"], { cwd: targetDir }).status !== 0) {
      gitReady = exec("git", ["init", "-q"], { cwd: targetDir }).status === 0;
    }
  }

  let installed = false;
  if (!values["no-install"]) {
    if (commandWorks(packageManager)) {
      console.log(`\nInstalling dependencies with ${packageManager}...\n`);
      installed = exec(packageManager, ["install"], { cwd: targetDir, stdio: "inherit" }).status === 0;
      if (!installed) {
        console.error(red(`\n${packageManager} install failed. Fix the error above, then run ${packageManager} install again.`));
      }
    } else {
      console.log(`\n${bold(`${packageManager} isn't installed.`)} Install the dependencies with another package manager.`);
    }
  }

  if (gitReady) {
    // Skipped quietly if git has no user.name/user.email yet.
    if (exec("git", ["add", "-A"], { cwd: targetDir }).status === 0) {
      exec("git", ["commit", "-q", "--no-verify", "-m", "Initial commit from create-adminx"], { cwd: targetDir });
    }
  }

  const cd = relativeDir === "." ? [] : [`cd ${relativeDir.includes(" ") ? `"${relativeDir}"` : relativeDir}`];
  const steps = [
    ...cd,
    ...(installed ? [] : [`${packageManager} install`]),
    `${run} db:up   ${dim("# Postgres 17 on localhost:5433 (needs Docker)")}`,
    `${run} dev     ${dim("# the admin panel on http://localhost:8080/admin")}`,
  ];
  console.log(`\n${green("Done.")} Next steps:\n\n${steps.map((step) => `  ${step}`).join("\n")}`);
  console.log(
    `\nDefine your models in ${bold("entities/")} and list them in ${bold("adminx.config.ts")}. The README has the rest.\n`,
  );
  return 0;
}

const invokedDirectly = (() => {
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(red(error?.stack ?? String(error)));
      process.exitCode = 1;
    },
  );
}
