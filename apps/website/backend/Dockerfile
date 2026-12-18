# 从 apps/website 构建，迁移镜像与 API 共用 pg 和依赖锁文件。
FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN mkdir /app/media /app/accounts && chmod 700 /app/accounts && chown node:node /app /app/media /app/accounts
USER node
COPY --chown=node:node backend/package.json backend/package-lock.json ./

FROM base AS development
ARG NPM_CONFIG_REGISTRY
RUN npm ci --no-audit --no-fund
COPY --chown=node:node shared /shared
COPY --chown=node:node backend/tsconfig.json ./
COPY --chown=node:node backend/src ./src
CMD ["npm", "run", "dev"]

FROM development AS build
RUN npm run build

FROM base AS production-deps
ENV NODE_ENV=production
ARG NPM_CONFIG_REGISTRY
RUN npm ci --omit=dev --no-audit --no-fund

FROM production-deps AS migration
COPY --chown=node:node backend/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --chown=node:node database/migrations ./database/migrations
COPY --chown=node:node database/seeds ./database/seeds
CMD ["node", "scripts/migrate.mjs"]

FROM production-deps AS runtime
COPY --from=build --chown=node:node /app/dist ./dist
CMD ["node", "dist/main.js"]
