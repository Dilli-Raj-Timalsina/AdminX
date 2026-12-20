import { styleText } from "node:util";

type Style = Parameters<typeof styleText>[0];

const style = (format: Style, text: string) => (process.stdout.isTTY ? styleText(format, text) : text);

export const bold = (text: string) => style("bold", text);
export const dim = (text: string) => style("dim", text);
export const cyan = (text: string) => style("cyan", text);
export const green = (text: string) => style("green", text);
export const red = (text: string) => style("red", text);
export const yellow = (text: string) => style("yellow", text);

/** A failure the user can fix: printed without a stack trace. */
export class CliError extends Error {}

/** How to run a package binary with the package manager that ran this one, such as "npx adminx" or "pnpm adminx". */
export const runCommand = (bin = "adminx") => {
  const agent = process.env.npm_config_user_agent ?? "";
  if (agent.startsWith("pnpm")) return `pnpm ${bin}`;
  if (agent.startsWith("yarn")) return `yarn ${bin}`;
  if (agent.startsWith("bun")) return `bunx ${bin}`;
  return `npx ${bin}`;
};
