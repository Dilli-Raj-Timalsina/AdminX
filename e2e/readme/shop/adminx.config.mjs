import { defineConfig } from "adminxjs";

/** The shop in the README's screenshots. `pnpm --filter @adminx/e2e screenshots` runs it and takes them. */
export default defineConfig({
  entities: ["./entities"],
  admin: { title: "Shop admin" },
  docs: { title: "Shop API" },
});
