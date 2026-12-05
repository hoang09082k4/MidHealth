FROM node:24-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
RUN npm ci

COPY frontend ./frontend
COPY shared ./shared
ARG VITE_API_BASE_URL=http://localhost:4001
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm run build --prefix frontend

FROM node:24-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production PORT=4000

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
RUN npm ci --omit=dev --workspace=backend \
  && npm cache clean --force

COPY backend/src ./backend/src
COPY shared ./shared
COPY backend/scripts/catalog_seed_data.js ./backend/scripts/catalog_seed_data.js
COPY --from=build /app/dist ./dist

USER node
EXPOSE 4000
CMD ["node", "backend/src/server.js"]
