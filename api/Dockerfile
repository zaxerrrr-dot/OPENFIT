# openfit-api. Kontekst budowy: katalog główny repo (docker-compose.yml). Do obrazu idzie WYŁĄCZNIE kod:
# żadnych baz, dziennika, .env (patrz .dockerignore i plan 5.3). Dane: wolumeny /data/dane i /data/zrodla.
FROM node:24-alpine
WORKDIR /app/api
RUN apk upgrade --no-cache
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force && rm -rf /tmp/* ~/.npm \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY contract/VERSION /app/contract/VERSION
COPY api/server.js ./
COPY api/lib ./lib
COPY api/migrations ./migrations
COPY api/sources ./sources
COPY api/config ./config
COPY api/integration ./integration
COPY api/assistant ./assistant
COPY api/mcp ./mcp
COPY api/scripts ./scripts
# Nic z budowy w obrazie (pamięć podręczna kompilacji Node itp.).
RUN rm -rf /tmp/* /tmp/.[!.]* ~/.npm ~/.cache 2>/dev/null; true
ENV NODE_ENV=production PORT=3000 FIT_DATA_DIR=/data/dane FIT_SOURCES_DIR=/data/zrodla
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -q -O- http://127.0.0.1:3000/health >/dev/null || exit 1
CMD ["node", "server.js"]
