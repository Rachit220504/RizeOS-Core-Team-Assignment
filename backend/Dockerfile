FROM node:20-alpine AS base
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production && npm cache clean --force
COPY . .

# ── Production ────────────────────────────────────────────────────────────────
FROM base AS production
ENV NODE_ENV=production
USER node
EXPOSE 5000
CMD ["node", "src/server.js"]

# ── Development ───────────────────────────────────────────────────────────────
FROM base AS development
RUN npm install nodemon
ENV NODE_ENV=development
EXPOSE 5000
CMD ["node_modules/.bin/nodemon", "src/server.js"]
