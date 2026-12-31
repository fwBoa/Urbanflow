#!/bin/bash
# ─── Urban Flow Mobility — Retour à la version précédente ───
# Usage : ./scripts/rollback.sh [staging|prod]
#
# Remet en service les images d'avant le dernier déploiement. La base n'est pas
# touchée : une migration doit donc rester compatible avec la version d'avant.
# Les données d'avant sont dans backups/avant-deploiement_*.sql.gz.
set -e

cd "$(dirname "$0")/../docker"
ENV=${1:-staging}
PROFILE=""
export NODE_ENV="staging"
if [ "$ENV" = "prod" ]; then
  PROFILE="--profile production"
  export NODE_ENV="production"
fi

for service in backend frontend; do
  image=$(docker compose config --images "$service" | grep -- "-$service$")
  docker tag "urbanflow-$service:precedent" "$image"
done

docker compose $PROFILE up -d --no-build
if [ "$ENV" = "prod" ]; then
  docker compose $PROFILE restart nginx
fi
echo "✅ Version précédente remise en service."
echo "   Pour la garder, annulez aussi le changement sur main : le prochain push redéploie main."
