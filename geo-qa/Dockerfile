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
WORKDIR /app
COPY --from=runtime /app/ ./
RUN node -e "const {existsSync}=require('node:fs'); if(!existsSync(require('playwright').chromium.executablePath())) process.exit(1)"

FROM browser AS checks
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY test ./test
COPY tsconfig*.json openapi.json ./
COPY public ./public
USER node
ENV TEST_HEADED=1
CMD ["bash", "-ec", "Xvfb $DISPLAY -screen 0 1440x1000x24 -nolisten tcp -noreset & npm run typecheck && npm test"]

FROM browser AS worker
COPY --chmod=755 deploy/start-worker.sh ./start-worker.sh
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3100
CMD ["./start-worker.sh"]

FROM runtime AS api
RUN install -d -m 0700 -o node -g node /home/node/vault
COPY --from=build /app/dist ./dist
COPY public ./public
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
