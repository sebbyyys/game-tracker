# syntax=docker/dockerfile:1.7
# Game Tracker: multi-stage build → small runtime image running as a non-root user.

ARG NODE_VERSION=26
FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install -g --allow-scripts=pnpm pnpm@12.26.0 && pnpm --version
WORKDIR /src

# 1. Dependencies (cached unless a manifest or the lockfile changes)
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/demo/package.json apps/demo/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile

# 2. Build the web UI and bundle the server, then assemble production node_modules
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm --filter @gt/web build && pnpm --filter @gt/server build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @gt/server deploy --prod --legacy /out
# The runtime image is Alpine (musl), so fail the build if any native addon sneaks in (they were built for glibc).
# Third-party source maps are dead weight; the app's own maps (main.js.map, cli.js.map) live in dist and are kept.
RUN ! find /out/node_modules \( -name '*.node' -o -name '*.so' -o -name '*.so.*' \) | grep . \
    && find /out/node_modules -name '*.map' -type f -delete

# 3. Runtime
FROM node:${NODE_VERSION}-alpine AS runtime
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    APP_VERSION=${APP_VERSION} \
    PORT=8080 \
    DATA_DIR=/data \
    TZ=Europe/London
WORKDIR /app
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /src/apps/server/dist ./
RUN mkdir -p /data/backups && chown -R node:node /data
USER node
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD ["node", "healthcheck.mjs"]
CMD ["node", "--enable-source-maps", "main.js"]
