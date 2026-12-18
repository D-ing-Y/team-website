# Use the bundled installer by default. An already-built Chromium system image
# of the same platform and Playwright version can supply the browser offline.
ARG CHROMIUM_BASE=browser-install
FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS dependencies
ARG NPM_CONFIG_REGISTRY
RUN npm ci --no-audit --no-fund

FROM dependencies AS build
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build

FROM base AS runtime
ARG NPM_CONFIG_REGISTRY
ENV NODE_ENV=production
# The first npm ci already downloaded the locked production dependencies.
RUN --mount=type=bind,from=dependencies,source=/root/.npm,target=/root/.npm,rw npm ci --offline --omit=dev --no-audit --no-fund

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
ARG GEO_DEBIAN_MIRROR=0
RUN if [ "$GEO_DEBIAN_MIRROR" = 1 ]; then sed -i 's|http://deb.debian.org/|http://mirrors.tuna.tsinghua.edu.cn/|g' /etc/apt/sources.list.d/debian.sources; fi \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get install -y --no-install-recommends x11vnc \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=runtime /app/ ./
RUN node -e "const {existsSync}=require('node:fs'); if(!existsSync(require('playwright').chromium.executablePath())) process.exit(1)"

FROM browser AS checks
RUN install -d -m 1777 /tmp/.X11-unix
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY --from=build /app/dist/ops ./dist/ops
COPY test ./test
COPY quark/page.js ./quark/
COPY tsconfig*.json openapi.json openapi.v2.json ./
COPY public ./public
USER node
ENV TEST_HEADED=1
CMD ["bash", "-ec", "Xvfb $DISPLAY -screen 0 1440x1000x24 -nolisten tcp -noreset & npm run typecheck && npm test"]

FROM browser AS worker
COPY --chmod=755 deploy/start-worker.sh ./start-worker.sh
COPY --from=build /app/dist/web ./dist/web
COPY --from=build /app/dist/browser.js /app/dist/config.js /app/dist/display.js /app/dist/http.js \
    /app/dist/runs.js /app/dist/types.js /app/dist/worker.js /app/dist/worker-http.js ./dist/
USER node
EXPOSE 3100
CMD ["./start-worker.sh"]

# Use the same lock and offline cache. Only browser workers need Playwright.
FROM base AS server
ENV NODE_ENV=production
RUN --mount=type=bind,from=dependencies,source=/root/.npm,target=/root/.npm,rw \
    npm pkg delete dependencies.playwright && npm ci --offline --omit=dev --no-audit --no-fund
RUN install -d -m 0700 -o node -g node /home/node/vault
COPY public/images ./public/images
COPY --from=build /app/dist/official ./dist/official
COPY --from=build /app/dist/config.js /app/dist/main.js /app/dist/runs.js /app/dist/site*.js \
    /app/dist/types.js /app/dist/vault.js /app/dist/worker-client.js ./dist/
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]

# Keep the standalone test UI and its workspace routes out of the managed site.
FROM server AS api
COPY --from=build /app/dist/api.js /app/dist/http.js /app/dist/openapi.js ./dist/
COPY public/*.html public/*.svg public/*.css public/*.js ./public/

FROM server AS managed-api
ENV GEO_MANAGED=true
COPY --from=build /app/dist/managed.js /app/dist/device.js /app/dist/ledger.js /app/dist/takeover.js ./dist/
COPY --from=build /app/dist/ops ./dist/ops
COPY public/ops ./public/ops

# The local Quark extension runs on the Mac. No Chromium, X server or published port.
FROM server AS quark
COPY --from=build /app/dist/http.js ./dist/
COPY --from=build /app/dist/quark ./dist/quark
EXPOSE 3100
CMD ["node", "dist/quark/main.js"]

FROM base AS migration
ENV NODE_ENV=production
RUN --mount=type=bind,from=dependencies,source=/root/.npm,target=/root/.npm,rw \
    node -e "const p=require('./package.json');p.dependencies={pg:p.dependencies.pg};require('fs').writeFileSync('package.json',JSON.stringify(p))" \
    && npm ci --offline --omit=dev --no-audit --no-fund
COPY database ./database
USER node
CMD ["node", "database/migrate.mjs"]
