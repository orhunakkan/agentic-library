# A Dockerfile that breaks one rule of tests/repo/docker.test.ts, and only that one: a last stage with no health check.
FROM node:26-trixie-slim@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb AS base
WORKDIR /app

FROM base AS runtime
USER node

CMD ["node", "scripts/docker/start.ts"]
