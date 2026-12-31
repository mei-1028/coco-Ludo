FROM node:24-alpine AS builder
WORKDIR /app
RUN npm config set registry https://registry.npmmirror.com && npm install -g pnpm@11.2.2 && pnpm config set registry https://registry.npmmirror.com

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/rules/package.json packages/rules/
COPY packages/protocol/package.json packages/protocol/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

RUN pnpm install --frozen-lockfile

COPY packages packages
COPY apps apps

RUN pnpm build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8088
ENV DB_PATH=/app/data/ludo.db

RUN corepack enable && corepack prepare pnpm@11.2.2 --activate

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml /app/pnpm-lock.yaml ./
COPY --from=builder /app/packages/rules/package.json packages/rules/
COPY --from=builder /app/packages/protocol/package.json packages/protocol/
COPY --from=builder /app/apps/server/package.json apps/server/
COPY --from=builder /app/apps/web/package.json apps/web/

RUN pnpm install --prod --frozen-lockfile

COPY --from=builder /app/packages/rules/dist packages/rules/dist
COPY --from=builder /app/packages/protocol/dist packages/protocol/dist
COPY --from=builder /app/apps/server/dist apps/server/dist
COPY --from=builder /app/apps/web/dist apps/web/dist

RUN mkdir -p /app/data
EXPOSE 8088
CMD ["node", "apps/server/dist/index.js"]
