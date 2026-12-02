# A Dockerfile that breaks one rule of tests/repo/docker.test.ts, and only that one: a .dockerignore that lets .env through.
FROM node:26-trixie-slim@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb AS base
WORKDIR /app

FROM base AS runtime
USER node
HEALTHCHECK CMD node -e "process.exit(0)"
CMD ["node", "scripts/docker/start.ts"]
