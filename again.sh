#!/bin/bash
# Which version runs after an update, by Compose version, by what was done before it, and by how the update is written.
set -u
if [ "$V" != own ]; then mkdir -p ~/.docker/cli-plugins; curl -fsSL --retry 3 -o ~/.docker/cli-plugins/docker-compose "https://github.com/docker/compose/releases/download/$V/docker-compose-linux-x86_64" || { echo "NOT THERE $V"; exit 1; }; chmod +x ~/.docker/cli-plugins/docker-compose; fi
echo "HAS $(docker compose version --short)"
mkdir -p t && cd t
cat > Dockerfile <<'D'
FROM alpine:3.22
COPY version /version
CMD ["sh","-c","touch /up; exec sleep 9999"]
HEALTHCHECK --interval=1s --timeout=2s --retries=3 --start-period=3s CMD test -f /up
D
cat > compose.yml <<'C'
name: again
services:
  email:
    build: .
    image: again-email
    init: true
    environment: { WORD: "${WORD:-}" }
C
runs() { docker compose exec -T email cat /version 2>/dev/null; }
clean() { docker compose down -v >/dev/null 2>&1; docker image rm -f again-email >/dev/null 2>&1; unset WORD; }
A="docker compose up -d --build --wait"; F="docker compose up -d --build --force-recreate --wait"; S="docker compose build && docker compose up -d --wait"
for way in A F S; do
  up="${!way}"
  # 1: set up, then the update. 2: set up, a setting changed as the guide says (up without --build), then the update. 3: two updates, then back to the one before.
  clean; echo 1 > version; $A >/dev/null 2>&1; echo 2 > version; eval "$up" >/dev/null 2>&1; one=$(runs)
  clean; echo 1 > version; $A >/dev/null 2>&1; export WORD=x; docker compose up -d --wait >/dev/null 2>&1; echo 2 > version; eval "$up" >/dev/null 2>&1; two=$(runs)
  clean; echo 1 > version; $A >/dev/null 2>&1; docker compose up -d --wait >/dev/null 2>&1; echo 2 > version; eval "$up" >/dev/null 2>&1; echo 1 > version; eval "$up" >/dev/null 2>&1; three=$(runs)
  # 4: set up as the guide says it (up without --build, there is no image yet), then the update.
  clean; echo 1 > version; docker compose up -d --wait >/dev/null 2>&1; label=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.image"}}' $(docker compose ps -aq email) | cut -c8-15); echo 2 > version; eval "$up" >/dev/null 2>&1; four=$(runs)
  echo "TOLD $(docker compose version --short) | $up | update: $one (2) | after a changed setting: $two (2) | there and back: $three (1) | after the set-up of the guide: $four (2), label then '$label'"
done
