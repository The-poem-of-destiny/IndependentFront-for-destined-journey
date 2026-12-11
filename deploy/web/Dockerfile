# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /src

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# 公网网页前端默认纯浏览器直连、不开启兜底转发且前端不显示转发选项。
# 若需显式开启兜底转发，构建时追加 --build-arg VITE_ENABLE_PROXY_FALLBACK=true，
# 并在运行时同时设置 ENABLE_PUBLIC_PROXY=true 与对应鉴权变量。
ARG VITE_WEB_DEPLOY=true
ARG VITE_BFF_BASE_URL=
ARG VITE_PACK_SERVER_URL=
ARG VITE_ENABLE_PROXY_FALLBACK=false

ENV VITE_WEB_DEPLOY=${VITE_WEB_DEPLOY}
ENV VITE_BFF_BASE_URL=${VITE_BFF_BASE_URL}
ENV VITE_PACK_SERVER_URL=${VITE_PACK_SERVER_URL}
ENV VITE_ENABLE_PROXY_FALLBACK=${VITE_ENABLE_PROXY_FALLBACK}

RUN npm run build && npm run build:web-server

FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8788
ENV PUBLIC_DEPLOY_MODE=true
ENV ENABLE_PUBLIC_PROXY=false
ENV WEB_ROOT=/app/web

COPY --from=builder /src/dist-server/web-server.mjs /app/web-server.mjs
COPY --from=builder /src/dist-server/build-info.json /app/build-info.json
COPY --from=builder /src/dist-ui /app/web

USER node
EXPOSE 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8788)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "/app/web-server.mjs"]
