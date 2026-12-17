# Build context: repo root (see infra/docker-compose.yml)
FROM node:24-slim
WORKDIR /app/apps/server
COPY apps/server/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY packages /app/packages
COPY apps/server/src ./src
COPY apps/web/public /app/apps/web/public
ENV NODE_ENV=production WEB_DIR=/app/apps/web/public DATA_DIR=/data PORT=3000
EXPOSE 3000
CMD ["node", "src/main.ts"]
