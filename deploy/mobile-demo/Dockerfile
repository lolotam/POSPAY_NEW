FROM node:24-bookworm-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
COPY patches/ patches/
COPY scripts/patch-next-app-route-context.js scripts/
RUN npm ci --no-audit --no-fund
FROM deps AS service
COPY . .
COPY deploy/mobile-demo/tsconfig.build.json.template tsconfig.build.json
RUN npm run build:server && npm run build:offline && NODE_OPTIONS=--max-old-space-size=6144 node node_modules/next/dist/bin/next build --debug-build-paths="src/app/api/mobile/**/route.ts"
ENV NODE_ENV=production
USER node
CMD ["node","deploy/mobile-demo/start.mjs"]

FROM nginx:alpine AS gateway
COPY public/.well-known/assetlinks.json /usr/share/nginx/html/.well-known/assetlinks.json
COPY deploy/mobile-demo/nginx.conf /etc/nginx/conf.d/default.conf
