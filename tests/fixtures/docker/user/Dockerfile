# A Dockerfile that breaks one rule of tests/repo/docker.test.ts, and only that one: a last stage that runs as root.
FROM node:26-trixie-slim@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb AS base
WORKDIR /app

FROM base AS runtime
USER root
HEALTHCHECK CMD node -e "process.exit(0)"
CMD ["node", "scripts/docker/start.ts"]
