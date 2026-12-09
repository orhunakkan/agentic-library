# Folio's production image: docker build -t folio:local .
# selfhost/compose.yaml runs it beside Postgres, and README.md, "Running with Docker", explains the settings.
# tests/repo/docker.test.ts checks the pins, the user, the health check and the command.
#
# Debian slim, not Alpine: @resvg/resvg-js ships glibc binaries, and this is the smallest glibc image Node publishes.
# The digest is the multi-arch index, so the same line builds amd64 and arm64.
FROM node:26-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS base
WORKDIR /app

# pnpm at the version package.json's packageManager names, so the image and a contributor install alike.
FROM base AS pnpm
COPY package.json ./
RUN npm install -g --ignore-scripts "pnpm@$(node -p "require('./package.json').packageManager.replace(/^pnpm@/, '').split('+')[0]")"

# The manifests come first, so the dependency layers are rebuilt only when they change.
FROM pnpm AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store pnpm install --frozen-lockfile --store-dir /pnpm-store
COPY . .
# The source /third-party-licenses.txt names. CI passes the repository's URL.
ARG SOURCE_URL
# The build fetches the Python wheels Folio serves from Pyodide's CDN, each checked against the lock's SHA-256, and
# keeps them in a cache between builds. A cached wheel is checked again before it is used.
RUN --mount=type=cache,id=run-code-packages,target=/app/.cache/run-code SOURCE_URL="$SOURCE_URL" pnpm build

# dist/server/server.js and the scripts import their packages from node_modules at run time.
FROM pnpm AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store pnpm install --prod --frozen-lockfile --store-dir /pnpm-store

FROM base AS runtime
ARG SOURCE_URL
LABEL org.opencontainers.image.source="$SOURCE_URL" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.description="Folio, a self-hosted library for reading, listening and asking about books"
# SOURCE_URL also gives the footers their "Source code" link, to the code this image was built from. Unset, no link.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    VOICES_DIR=/data/voices \
    SOURCE_URL=$SOURCE_URL
# Node runs scripts/**/*.ts straight from source, and they import src/ and db/ by relative path. The app's files stay
# owned by root, so the server can't change them.
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY scripts ./scripts
COPY src ./src
COPY db ./db
# Owned by node, so the named volumes compose mounts here start with that owner.
RUN mkdir -p /data/voices /data/audiobooks && chown node:node /data/voices /data/audiobooks
USER node
EXPOSE 3000
# No curl in the image: Node's own fetch asks /healthz on PORT, which answers ok when Postgres does. Checks run every 2
# seconds while it starts, for the first migrations.
HEALTHCHECK --interval=30s --timeout=5s --start-period=2m --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "scripts/docker/start.ts"]
