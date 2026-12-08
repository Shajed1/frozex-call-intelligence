FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY server/package.json server/package.json
COPY client/package.json client/package.json
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY client client
RUN npm run build -w client
FROM nginxinc/nginx-unprivileged:1.28-alpine
COPY infrastructure/nginx/container.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
EXPOSE 8080
