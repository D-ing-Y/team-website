# Use the bundled installer by default. An already-built Chromium system image
# of the same platform and Playwright version can supply the browser offline.
ARG CHROMIUM_BASE=browser-install
FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/geo-server/package.json ./apps/geo-server/

FROM base AS dependencies
ARG NPM_CONFIG_REGISTRY
RUN npm ci --workspace=apps/geo-server --no-audit --no-fund

FROM dependencies AS build
COPY tsconfig.base.json ./
COPY packages/contracts/types.ts ./packages/contracts/
COPY packages/shared/config.ts packages/shared/http.ts ./packages/shared/
COPY packages/shared/quark ./packages/shared/quark
COPY packages/shared/web ./packages/shared/web
COPY apps/geo-server/tsconfig*.json ./apps/geo-server/
COPY apps/geo-server/backend ./apps/geo-server/backend
RUN npm run build --workspace=apps/geo-server

FROM base AS runtime
ARG NPM_CONFIG_REGISTRY
ENV NODE_ENV=production
# The first npm ci already downloaded the locked production dependencies.
RUN --mount=type=bind,from=dependencies,source=/root/.npm,target=/root/.npm,rw npm ci --workspace=apps/geo-server --offline --omit=dev --no-audit --no-fund

FROM runtime AS browser-install
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright DISPLAY=:99 PROFILE_DIR=/home/node/profile
ARG GEO_DEBIAN_MIRROR=0
RUN if [ "$GEO_DEBIAN_MIRROR" = 1 ]; then sed -i 's|http://deb.debian.org/|http://mirrors.tuna.tsinghua.edu.cn/|g' /etc/apt/sources.list.d/debian.sources; fi \
    && echo 'Acquire::Retries "3";' > /etc/apt/apt.conf.d/80-retries \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates fonts-noto-cjk x11-utils xvfb \
    && ./node_modules/.bin/playwright install-deps chromium \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0700 -o node -g node "$PROFILE_DIR"
ARG GEO_PLAYWRIGHT_MIRROR=0
RUN if [ "$GEO_PLAYWRIGHT_MIRROR" = 1 ]; then export PLAYWRIGHT_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/playwright; fi \
    && ./node_modules/.bin/playwright install --no-shell chromium

FROM ${CHROMIUM_BASE} AS browser
USER root
ARG GEO_DEBIAN_MIRROR=0
RUN if command -v x11vnc >/dev/null; then exit 0; fi; if [ "$GEO_DEBIAN_MIRROR" = 1 ]; then sed -i 's|http://deb.debian.org/|http://mirrors.tuna.tsinghua.edu.cn/|g' /etc/apt/sources.list.d/debian.sources; fi \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get install -y --no-install-recommends x11vnc \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=runtime /app/ ./
RUN node -e "const {existsSync}=require('node:fs'); if(!existsSync(require('playwright').chromium.executablePath())) process.exit(1)"

FROM browser AS checks
RUN install -d -m 1777 /tmp/.X11-unix
COPY --from=build /app/ ./
COPY tsconfig.json ./
COPY packages/shared/testing ./packages/shared/testing
COPY packages/contracts/examples ./packages/contracts/examples
COPY apps/geo-server/test ./apps/geo-server/test
COPY apps/geo-server/openapi*.json ./apps/geo-server/
COPY apps/geo-server/frontend ./apps/geo-server/frontend
COPY apps/geo-worker ./apps/geo-worker
COPY tests/geo ./tests/geo
USER node
WORKDIR /app/apps/geo-server
ENV TEST_HEADED=1 NODE_ENV=test
CMD ["bash", "-ec", "Xvfb $DISPLAY -screen 0 1440x1000x24 -nolisten tcp -noreset & cd /app && npm run typecheck && npm run test:geo"]

FROM browser AS worker
COPY --chmod=755 apps/geo-server/deploy/start-worker.sh ./start-worker.sh
COPY --from=build /app/apps/geo-server/dist/packages/contracts ./packages/contracts
COPY --from=build /app/apps/geo-server/dist/packages/shared/web ./packages/shared/web
COPY --from=build /app/apps/geo-server/dist/packages/shared/config.js /app/apps/geo-server/dist/packages/shared/http.js ./packages/shared/
COPY --from=build /app/apps/geo-server/dist/apps/geo-server/backend/browser.js /app/apps/geo-server/dist/apps/geo-server/backend/display.js \
    /app/apps/geo-server/dist/apps/geo-server/backend/runs.js /app/apps/geo-server/dist/apps/geo-server/backend/worker*.js ./apps/geo-server/backend/
USER node
EXPOSE 3100
CMD ["./start-worker.sh"]

# Managed deployments use the remote collector. Keep Playwright and local browser adapters out.
FROM base AS server
ENV NODE_ENV=production
RUN --mount=type=bind,from=dependencies,source=/root/.npm,target=/root/.npm,rw \
    npm pkg delete dependencies.playwright --workspace=apps/geo-server \
    && npm ci --workspace=apps/geo-server --offline --omit=dev --no-audit --no-fund
RUN install -d -m 0700 -o node -g node /home/node/vault
COPY apps/geo-server/frontend/images ./frontend/images
COPY --from=build /app/apps/geo-server/dist/packages/contracts ./packages/contracts
COPY --from=build /app/apps/geo-server/dist/packages/shared/config.js ./packages/shared/
COPY --from=build /app/apps/geo-server/dist/apps/geo-server/backend/official ./apps/geo-server/backend/official
COPY --from=build /app/apps/geo-server/dist/apps/geo-server/backend/main.js /app/apps/geo-server/dist/apps/geo-server/backend/runs.js \
    /app/apps/geo-server/dist/apps/geo-server/backend/site*.js /app/apps/geo-server/dist/apps/geo-server/backend/vault.js \
    /app/apps/geo-server/dist/apps/geo-server/backend/worker-client.js ./apps/geo-server/backend/
USER node
EXPOSE 3000
CMD ["node", "apps/geo-server/backend/main.js"]

FROM server AS api
COPY --from=build /app/apps/geo-server/dist/packages/shared/http.js ./packages/shared/
COPY --from=build /app/apps/geo-server/dist/apps/geo-server/backend/api.js /app/apps/geo-server/dist/apps/geo-server/backend/openapi.js ./apps/geo-server/backend/
COPY apps/geo-server/frontend/*.html apps/geo-server/frontend/*.svg apps/geo-server/frontend/*.css apps/geo-server/frontend/*.js ./frontend/

FROM server AS managed-api
ENV GEO_MANAGED=true
COPY --from=build /app/apps/geo-server/dist/apps/geo-server/backend/managed.js /app/apps/geo-server/dist/apps/geo-server/backend/device.js \
    /app/apps/geo-server/dist/apps/geo-server/backend/customers.js \
    /app/apps/geo-server/dist/apps/geo-server/backend/ledger.js /app/apps/geo-server/dist/apps/geo-server/backend/collectors.js /app/apps/geo-server/dist/apps/geo-server/backend/takeover.js ./apps/geo-server/backend/
COPY --from=build /app/apps/geo-server/dist/ops ./dist/ops
COPY apps/geo-server/frontend/ops ./frontend/ops

FROM server AS quark
COPY --from=build /app/apps/geo-server/dist/packages/shared/http.js ./packages/shared/
COPY --from=build /app/apps/geo-server/dist/packages/shared/quark ./packages/shared/quark
EXPOSE 3100
CMD ["node", "packages/shared/quark/main.js"]

FROM base AS migration
ENV NODE_ENV=production
RUN --mount=type=bind,from=dependencies,source=/root/.npm,target=/root/.npm,rw \
    node -e "const file='./apps/geo-server/package.json',p=require(file);p.dependencies={pg:p.dependencies.pg};require('fs').writeFileSync(file,JSON.stringify(p))" \
    && npm ci --workspace=apps/geo-server --offline --omit=dev --no-audit --no-fund
COPY apps/geo-server/database ./database
USER node
CMD ["node", "database/migrate.mjs"]
