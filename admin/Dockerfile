FROM node:24-bookworm-slim AS development
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
ARG NPM_CONFIG_REGISTRY
RUN npm ci --no-audit --no-fund
COPY --chown=node:node . .
CMD ["npm", "run", "dev"]

FROM development AS build
RUN npm run build

FROM nginx:1.30-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/ /usr/share/nginx/html/admin/
