import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

const { version } = JSON.parse(readFileSync("./package.json", "utf8"));

const shared = {
  target: "node22",
  platform: "node",
  shims: true,
  define: { __ADMINX_VERSION__: JSON.stringify(version) },
} as const;

export default defineConfig([
  // ES modules. The CLI shares chunks with the library, so a config it loads gets the same modules.
  {
    ...shared,
    entry: { index: "src/index.ts", entities: "src/entities/index.ts", cli: "src/cli/index.ts" },
    format: ["esm"],
    splitting: true,
    dts: { entry: { index: "src/index.ts", entities: "src/entities/index.ts" } },
  },
  // CommonJS, for apps that require() AdminX.
  {
    ...shared,
    entry: { index: "src/index.ts", entities: "src/entities/index.ts" },
    format: ["cjs"],
    dts: { entry: { index: "src/index.ts", entities: "src/entities/index.ts" } },
  },
]);
