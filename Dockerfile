FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine AS runner

WORKDIR /app

RUN addgroup -g 1001 app \
  && adduser -u 1001 -G app -s /bin/sh -D app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

RUN mkdir -p /cache && chown app:app /cache

USER app

ENV NEVIWEB_SESSION_CACHE_DIR=/cache

CMD ["node", "dist/index.js"]
