FROM node:22-alpine

# Verknüpft das Paket auf ghcr.io mit dem Repository (der Workflow setzt diese
# Labels zusätzlich; hier stehen sie, damit auch lokale Builds sie tragen).
LABEL org.opencontainers.image.source="https://github.com/Nicgeon/flatswipe" \
      org.opencontainers.image.description="Flatswipe – selbst gehostete Wohnungssuche zum Swipen" \
      org.opencontainers.image.licenses="MIT"

# su-exec: lets the entrypoint fix volume permissions as root, then drop to
# the unprivileged "node" user for the actual server process.
RUN apk add --no-cache su-exec

# Chromium für den Kleinanzeigen-Chat-Anschluss (Vermieter-Bereich, server/ka-browser.js) – nur in der
# Vermieter-Variante (WITH_BROWSER=true, Image-Tags mit "-vermieter"): macht das Image ~1,3 GB größer.
ARG WITH_BROWSER=false
RUN if [ "$WITH_BROWSER" = "true" ]; then apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont; fi
ENV CHROMIUM_PATH=/usr/bin/chromium

WORKDIR /app

# Install exactly the versions pinned in package-lock.json (no dev deps).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server/ ./server/
COPY public/ ./public/
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# sed strips Windows line endings (CRLF) in case the repo was checked out
# on Windows — otherwise the shebang becomes "/bin/sh\r" and won't start.
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh \
 && chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /data && chown node:node /data

# SESSION_SECRET is deliberately not set here: if it isn't provided at
# runtime, the server generates a random one and stores it on the volume.
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/wohnungsswipe.db
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://localhost:3000/api/auth/me || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server/index.js"]
