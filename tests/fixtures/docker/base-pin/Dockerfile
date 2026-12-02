# A Dockerfile that breaks one rule of tests/repo/docker.test.ts, and only that one: a base image pinned by tag only.
FROM node:26-trixie-slim AS base
WORKDIR /app

FROM base AS runtime
USER node
HEALTHCHECK CMD node -e "process.exit(0)"
CMD ["node", "scripts/docker/start.ts"]
