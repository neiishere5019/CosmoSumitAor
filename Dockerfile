# Cosmo simulator — single-container deployment.
#   docker build -t cosmo-simulator .
#   docker run -p 3000:3000 -v cosmo-data:/app/data cosmo-simulator
# The volume keeps the SQLite database and cached card images across
# restarts/upgrades. Optionally pass -e AI_API_KEY=... for member chat.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/app/data
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/client/dist ./client/dist
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/drizzle ./drizzle
VOLUME ["/app/data"]
EXPOSE 3000
CMD ["node", "server/dist/index.js"]
