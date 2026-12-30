# The server and the page of Email. compose.yml builds and runs it: see "For whoever runs it for a team" in README.md.
# Nothing is run for the machine it is made for, so it can be built for amd64 and for arm64 on either of them.
FROM --platform=$BUILDPLATFORM node:22.23.2-alpine3.24@sha256:b6f26b36c8ff49624cfdac716b8ea1138d606df02586a77d364bb5536a634f85 AS build
WORKDIR /mail
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund
# SQLite comes ready made for every system. Only the one of this image goes along, and none of its source.
ARG TARGETARCH
RUN cd node_modules/better-sqlite3-multiple-ciphers && rm -rf deps src && find prebuilds -type f ! -path "*linuxmusl-$(echo "$TARGETARCH" | sed s/amd64/x64/)*" -delete && [ -n "$(find prebuilds -type f)" ]
# Three folders for three volumes. A new volume takes its owner and its rights from here.
RUN mkdir -p /made/data /made/key /made/backups && chmod 700 /made/*

FROM node:22.23.2-alpine3.24@sha256:b6f26b36c8ff49624cfdac716b8ea1138d606df02586a77d364bb5536a634f85 AS node

FROM alpine:3.24.2@sha256:294b683cb724975bec92580e1e685676bd4b50bda910ddb8c51d4cabeaec77e6
LABEL org.opencontainers.image.source=https://github.com/Maneek21/deft-email org.opencontainers.image.licenses=AGPL-3.0-only
COPY --from=node /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /usr/lib/
COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=build --chown=10001:10001 /made/ /
WORKDIR /app
COPY --from=build /mail/package.json ./
COPY --from=build /mail/node_modules node_modules
COPY --from=build /mail/dist dist
# The key never lies with the data or the backups, so each has a volume of its own. Only in here may Deft be asked at the name of a service.
ENV NODE_ENV=production DEFT_EMAIL_IN_DOCKER=yes HOME=/data DEFT_EMAIL_HOST=0.0.0.0 DEFT_EMAIL_PORT=8790 DEFT_EMAIL_DATA=/data DEFT_EMAIL_KEY_FILE=/key/master.key DEFT_EMAIL_BACKUPS=/backups
VOLUME ["/data", "/key", "/backups"]
EXPOSE 8790
USER 10001:10001
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=1s CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8790/healthz"]
CMD ["node", "dist/server/main.js"]
