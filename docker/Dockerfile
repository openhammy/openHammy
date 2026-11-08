# syntax=docker/dockerfile:1

# openHammy: one image that holds the server and the built web app. The server serves /api and the
# web app on port 8080 and keeps everything in /data.
#
# Build it from the repository root (docker/compose.yaml does this for you):
#   docker build -f docker/Dockerfile -t openhammy .
# For amd64 and arm64 at once (a Raspberry Pi, a NAS, a Mac, a PC):
#   docker buildx build --platform linux/amd64,linux/arm64 -f docker/Dockerfile -t openhammy .

# Node 24 is the long-term-support line the project is built and tested on (.nvmrc). Alpine keeps the
# image small, and better-sqlite3 ships a ready-made binary for Alpine on both amd64 and arm64, so
# nothing is compiled when the image is built.
#
# The base image is pinned to a digest in the `node-base` stage below, with the tag kept for
# reading; Dependabot (.github/dependabot.yml) moves both. It sits in a plain FROM line because
# Dependabot does not read build arguments. --build-arg NODE_IMAGE=<image> still picks another
# base when one is needed.
ARG NODE_IMAGE=node-base

FROM node:24-alpine@sha256:a34ab6d7f6f4813f4d0c5469d74685604b962fbdbf5793a7bc7b4998ecb867c8 AS node-base


# ---- build: install everything, build the web app and bundle the server ----
FROM ${NODE_IMAGE} AS build
WORKDIR /src

# The manifests first: this layer, and the slow install after it, only change when a dependency does.
COPY package.json package-lock.json ./
COPY apps/e2e/package.json apps/e2e/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/catalog/package.json packages/catalog/
COPY packages/domain/package.json packages/domain/
COPY packages/ride/package.json packages/ride/
# --ignore-scripts: no dependency runs code when it is installed. better-sqlite3 would otherwise try to
# compile itself with node-gyp, which this image has no compiler for and does not need, because it
# ships a ready-made binary; esbuild finds its own binary the same way.
RUN npm ci --ignore-scripts --no-audit --no-fund

COPY . .
# Type-checks, then builds apps/web/dist and bundles apps/server/dist/openhammy.mjs.
RUN npm run build


# ---- dependencies: only what the server needs at run time ----
# The server bundle holds all of its own code. The one thing it cannot hold is better-sqlite3, a
# native module, so it is installed here from the lock file (same versions as in development), and
# then everything else is cut away: its SQLite source and the binaries for other systems (this image
# is Alpine Linux, so the `linuxmusl` ones are the only ones used) and the packages the bundle
# already contains.
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/e2e/package.json apps/e2e/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/catalog/package.json packages/catalog/
COPY packages/domain/package.json packages/domain/
COPY packages/ride/package.json packages/ride/
RUN npm ci --omit=dev --ignore-scripts --workspace @openhammy/server --no-audit --no-fund \
 && find node_modules -mindepth 1 -maxdepth 1 ! -name better-sqlite3 -exec rm -rf {} + \
 && rm -rf node_modules/better-sqlite3/deps node_modules/better-sqlite3/src \
 && rm -f node_modules/better-sqlite3/prebuilds/darwin-* node_modules/better-sqlite3/prebuilds/win32-* node_modules/better-sqlite3/prebuilds/linux-*


# ---- run ----
FROM ${NODE_IMAGE} AS runtime

# Filled in by the build (docker/compose.yaml for a local build, the release workflow for a release).
ARG VERSION=dev
ARG REVISION=unknown
ARG CREATED=unknown
LABEL org.opencontainers.image.title="openHammy" \
      org.opencontainers.image.description="A self-hosted copy of Hammy, the indoor cycling app, for one household." \
      org.opencontainers.image.licenses="AGPL-3.0-or-later" \
      org.opencontainers.image.source="https://github.com/openhammy/openHammy" \
      org.opencontainers.image.url="https://github.com/openhammy/openHammy" \
      org.opencontainers.image.documentation="https://github.com/openhammy/openHammy/blob/main/docs/install.md" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.created="${CREATED}"

# HOST=0.0.0.0 because the container's port is published by Docker, which reaches the server through
# the container's own network address, not through its loopback. Nothing is exposed by this alone:
# compose publishes the port on the host's 127.0.0.1 only.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    OPENHAMMY_DATA_DIR=/data \
    OPENHAMMY_WEB_DIR=/app/web

WORKDIR /app
COPY --from=dependencies /src/node_modules ./node_modules
COPY --from=build /src/apps/server/dist/openhammy.mjs ./openhammy.mjs
COPY --from=build /src/apps/web/dist ./web

# The `openhammy` command, so `docker compose exec openhammy openhammy reset-password` works.
# /data is made here, owned by the unprivileged `node` user (uid 1000) the image already has, so a
# volume that starts out empty is writable.
RUN ln -s /app/openhammy.mjs /usr/local/bin/openhammy \
 && mkdir /data \
 && chown node:node /data

# Everything is run as `node`, never as root.
USER node
VOLUME /data
EXPOSE 8080

# The server answers /api/health once the data folder is open and the database responds. The check
# is written in Node because that is the one tool this image is sure to have.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# Starts the server. `openhammy reset-password` and `openhammy --version` are other commands.
CMD ["node", "/app/openhammy.mjs"]
