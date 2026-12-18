# Build the Windows distribution with the locked compiler and dependencies.
# The packaging script provides a temporary, allowlisted build context.
FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/geo-worker/package.json ./apps/geo-worker/
RUN npm ci --workspace=apps/geo-worker --include=dev --ignore-scripts --no-audit --no-fund
