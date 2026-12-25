FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY vite.config.mjs tsconfig.json index.html live.html ./
COPY shared ./shared
COPY src ./src
COPY public ./public
RUN npm run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    LIVE_HOST=0.0.0.0 \
    LIVE_PORT=8787
WORKDIR /app
RUN install -d -m 0750 -o node -g node /app/data

COPY --from=build /app/dist ./dist
COPY shared ./shared
COPY scripts/interactions.mjs scripts/blessing.mjs scripts/blessing-text.mjs scripts/new-year.mjs scripts/live-server.mjs scripts/live-voice.mjs scripts/douyin.mjs scripts/dyhub.mjs scripts/emoji.mjs scripts/firework-intent.mjs scripts/live-analytics.mjs ./scripts/
COPY docker/start.mjs ./docker/

USER node
EXPOSE 8787
CMD ["node", "docker/start.mjs"]
