FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --include=dev --no-fund --no-audit
COPY tsconfig.json vite.config.mjs index.html ./
COPY server/data-schema.mjs server/data-schema.d.mts ./server/
COPY src/ src/
COPY public/ public/
RUN npm run build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 LISTEN_HOST=0.0.0.0
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit
COPY server/ server/
COPY --from=build /app/dist/ dist/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server/cloud.mjs"]
