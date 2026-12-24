import { defineConfig } from "adminxjs";

import { BookEntity } from "./entities/book-entity";
import { InsightEntity } from "./entities/insight-entity";
import { PostEntity } from "./entities/post-entity";
import { UserEntity } from "./entities/user-entity";

/**
 * The app `pnpm dev` runs: AdminX as a project would use it, with the example entities. The database comes from
 * DATABASE_URL in .env (copy .env.example).
 */
export default defineConfig({
  // "./entities" serves the JSON definitions in that folder, such as reviews.json.
  entities: [UserEntity, PostEntity, InsightEntity, BookEntity, "./entities"],
  admin: { title: "AdminX Playground" },
  docs: { title: "AdminX Playground API" },
  server: {
    // The admin panel's dev server (pnpm dev) proxies to this one, so it needs no CORS. Add origins here for other
    // apps that call the API from a browser.
    cors: [],
  },
});
