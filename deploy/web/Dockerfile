# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /src

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# 公网网页前端默认纯浏览器直连、不开启兜底转发且前端不显示转发选项，并默认开启严格内容包校验。
# 严格模式下必须通过 --build-arg VITE_OFFICIAL_PACK_SIGNING_PUBKEY=<SPKI DER Base64> 传入官方验签公钥，
# 否则 Vite 构建会直接报错中断。
# 若需显式开启兜底转发，构建时追加 --build-arg VITE_ENABLE_PROXY_FALLBACK=true，
# 并在运行时同时设置 ENABLE_PUBLIC_PROXY=true 与对应鉴权变量。
ARG VITE_WEB_DEPLOY=true
ARG VITE_BFF_BASE_URL=
ARG VITE_PACK_SERVER_URL=
ARG VITE_ENABLE_PROXY_FALLBACK=false
ARG VITE_STRICT_PACK_VERIFICATION=true
ARG VITE_OFFICIAL_PACK_SIGNING_PUBKEY=
ARG VITE_WEB_PREVIEW_LOCK=false

ENV VITE_WEB_DEPLOY=${VITE_WEB_DEPLOY}
ENV VITE_BFF_BASE_URL=${VITE_BFF_BASE_URL}
ENV VITE_PACK_SERVER_URL=${VITE_PACK_SERVER_URL}
ENV VITE_ENABLE_PROXY_FALLBACK=${VITE_ENABLE_PROXY_FALLBACK}
ENV VITE_STRICT_PACK_VERIFICATION=${VITE_STRICT_PACK_VERIFICATION}
ENV VITE_OFFICIAL_PACK_SIGNING_PUBKEY=${VITE_OFFICIAL_PACK_SIGNING_PUBKEY}
ENV VITE_WEB_PREVIEW_LOCK=${VITE_WEB_PREVIEW_LOCK}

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
