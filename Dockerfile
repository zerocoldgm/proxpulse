FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ARG APP_COMMIT=""
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data APP_COMMIT=$APP_COMMIT
WORKDIR /app
# Aggiornamenti di sicurezza del sistema usciti dopo l'immagine di base. npm, yarn e corepack servono
# solo per costruire: nell'immagine che gira non ci sono, così non vanno tenuti aggiornati né difesi.
RUN apk upgrade --no-cache && \
    rm -rf /usr/local/lib/node_modules /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY --from=build /app/web/dist ./web/dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
# un percorso pubblico: risponde anche quando il pannello è limitato ad alcuni indirizzi (ADMIN_ALLOW_IPS)
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:8080/agent/install.sh || exit 1
CMD ["node", "server/index.js"]
