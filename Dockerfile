
FROM node:22-alpine AS paylink-base

WORKDIR /app

COPY backend/package*.json ./
RUN npm ci
COPY backend/ ./
RUN npm run build

FROM paylink-base AS paylink-api
EXPOSE 3000
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]

FROM paylink-base AS paylink-notifications
CMD ["node", "dist/src/notifications/notifications.main.js"]

FROM paylink-base AS paylink-reconciliation
CMD ["node", "dist/src/reconciliation/reconciliation.main.js"]
