FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
COPY server/package.json server/package.json
COPY client/package.json client/package.json
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY server server
RUN npm run build -w server
USER node
EXPOSE 4310
CMD ["npm","run","start","-w","server"]
