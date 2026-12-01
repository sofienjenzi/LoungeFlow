FROM node:22-alpine AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/server-data \
    TZ=Africa/Tunis

RUN apk add --no-cache tzdata
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
    && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/src ./src
COPY --from=build /app/server ./server

# Le serveur tourne sans les droits root ; le dossier de données lui appartient
# (un volume nommé neuf reprend ce propriétaire à sa création)
RUN mkdir -p /app/server-data && chown node:node /app/server-data
USER node

EXPOSE 3000
VOLUME ["/app/server-data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# node directement (et non npm start) : c'est lui qui reçoit SIGTERM lors d'un « docker stop »
# et enregistre les données avant de s'arrêter, sans attendre l'arrêt forcé au bout de 10 s
CMD ["node", "--import", "tsx", "server/index.ts"]
