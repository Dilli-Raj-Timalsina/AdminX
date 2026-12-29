# The AdminX server: the REST API, API docs, admin panel and MCP endpoint in one image.
# It serves the playground's entities. Mount your own over /app/adminx.config.ts and /app/entities, as
# docs/deployment.md shows.

FROM node:24-alpine AS build
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# Download the dependencies first, so this layer is reused until the lockfile changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch

COPY . .
RUN pnpm install --offline --frozen-lockfile
# The admin panel, then the library with tsup, which copies the panel into it.
RUN pnpm --filter "@adminx/playground^..." run build
# The app and its production dependencies on their own, without the rest of the workspace.
RUN pnpm --filter @adminx/playground deploy --legacy --prod /app

FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
WORKDIR /app
COPY --from=build /app/package.json /app/adminx.config.ts /app/tsconfig.json ./
COPY --from=build /app/entities ./entities
COPY --from=build /app/node_modules ./node_modules

USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/health-check').then((res) => process.exit(res.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "node_modules/adminxjs/dist/cli.js", "start"]
