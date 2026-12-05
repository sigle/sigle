ARG NODE_VERSION=26

# A stage of its own, so Dependabot can update the Litestream version
FROM litestream/litestream:0.5.18 AS litestream

FROM node:${NODE_VERSION}-alpine AS base

WORKDIR /app

ENV NODE_ENV="production"

# --- Tools stage: pnpm and turbo, which only the build stages need ---

FROM base AS tools

# Install pnpm and turbo at the versions pinned in the root package.json
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME/bin:$PATH"
COPY --link ./package.json ./
RUN PNPM_VERSION=$(grep -o '"packageManager": "[^"]*' package.json | cut -d'"' -f4 | cut -d'@' -f2) && \
    npm install -g pnpm@${PNPM_VERSION}
RUN TURBO_VERSION=$(grep -o '"turbo": "[^"]*' package.json | cut -d'"' -f4) && \
    pnpm install turbo@${TURBO_VERSION} --global

# --- Prune stage: keep only the server and the workspace packages it uses ---

FROM tools AS pruner
COPY . .
RUN turbo prune @sigle/server --docker

# --- Build stage ---

FROM tools AS builder

# Install the dependencies first, they change less often than the source
COPY --from=pruner /app/out/json/ .
COPY --from=pruner /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
# The lockfile records the pnpmfile checksum, a frozen install needs it
COPY .pnpmfile.mjs .pnpmfile.mjs
# `prepare` sets up local git hooks and tooling
RUN npm pkg delete scripts.prepare
RUN pnpm install --frozen-lockfile --prod=false --filter @sigle/server...

COPY --from=pruner /app/out/full/ .
RUN turbo run build --filter=@sigle/server...

# The bundle imports sharp, its only dependency left out (see vite.config.ts).
# pnpm links a package's dependencies beside it, so this copies sharp with its
# own: the libvips binaries for this platform and the packages it requires.
RUN cp -RL "$(dirname "$(realpath apps/server/node_modules/sharp)")" /app/runtime-modules

# --- Runner stage ---

FROM base AS runner

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 server

# dist/main.mjs bundles every dependency but sharp
COPY --from=builder /app/runtime-modules ./apps/server/node_modules

# Ships the database to R2 when `LITESTREAM_BUCKET` is set; see `start.sh`.
# The binary is static, so it runs on Alpine.
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
COPY apps/server/litestream.yml /etc/litestream.yml

# The server applies the Drizzle migrations from ./drizzle on startup
COPY --from=builder --chown=server:nodejs /app/apps/server/dist ./apps/server/dist
# The server finds ./drizzle next to its package.json
COPY --from=pruner /app/out/json/apps/server/package.json ./apps/server/package.json
COPY --from=pruner --chown=server:nodejs /app/out/full/apps/server/drizzle ./apps/server/drizzle
# Copied by name: a glob would also pick up local files such as .env.development.local
COPY --chown=server:nodejs apps/server/.env.testnet ./apps/server/.env.testnet
COPY --chown=server:nodejs --chmod=0755 apps/server/start.sh ./apps/server/start.sh

# The SQLite database lives on the volume mounted at /data. Railway mounts
# volumes as root, so the service sets RAILWAY_RUN_UID=0.
RUN mkdir /data && chown server:nodejs /data
ENV DATABASE_PATH=/data/sigle.db

WORKDIR /app/apps/server

# Node reuses the code it compiled here instead of compiling the bundle again
# on every start. Importing the bundle loads it without starting the server.
# The cache is kept per user, so it is made for root, which runs the server
# on Railway, and for `server`, the image's default user.
ENV NODE_COMPILE_CACHE=/app/.node-compile-cache
ARG WARM_COMPILE_CACHE="import { flushCompileCache } from 'node:module'; await import('./dist/main.mjs'); flushCompileCache(); process.exit(0)"
RUN node --input-type=module -e "$WARM_COMPILE_CACHE" && \
    chown server:nodejs "$NODE_COMPILE_CACHE"

USER server
RUN node --input-type=module -e "$WARM_COMPILE_CACHE"

# Configuration is read from the environment, see src/config.ts. The committed
# .env.<railway environment> file adds the non-secret values; variables already
# set on Railway take precedence over it.
EXPOSE 3001
CMD ["./start.sh"]
