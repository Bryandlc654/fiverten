# FIVERTEN API (NestJS + Prisma) - imagen de produccion
# Incluye las dependencias de desarrollo (ts-node) para poder ejecutar en el
# servidor las tareas de mantenimiento: npm run db:rls, db:seed, db:retention.
FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 4000
ENTRYPOINT ["/usr/bin/tini", "--"]
# Aplica migraciones pendientes con el rol propietario y arranca con el rol de la app.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
