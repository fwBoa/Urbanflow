#!/bin/bash
# ─── Urban Flow Mobility — Déploiement ───
# Usage: ./scripts/deploy.sh [staging|prod]
# §10 Dossier Technique: Déploiement production

set -e

DRY_RUN=false
if [ "$1" = "--dry-run" ]; then
  DRY_RUN=true
  shift
fi

ENV=${1:-staging}
BRANCH=${2:-staging}

# ─── Per-tier environment + log retention ───────────────────────────────
# NODE_ENV drives the backend log levels + error redaction (see main.ts):
#   staging    → operational logs, full error detail (diagnose the RC)
#   production → operational logs, redacted errors
# LOG_MAX_* sets Docker json-file rotation per service (see docker-compose.yml).
if [ "$ENV" = "prod" ]; then
  BRANCH="main"
  export NODE_ENV="production"
  export LOG_MAX_SIZE="10m"
  export LOG_MAX_FILE="5"    # ~50 MB rolling per service
  echo "🚀 Déploiement en PRODUCTION..."
  PROFILE="--profile production"
else
  export NODE_ENV="staging"
  export LOG_MAX_SIZE="10m"
  export LOG_MAX_FILE="10"   # ~100 MB rolling per service (more history)
  echo "📦 Déploiement en PRE-PRODUCTION..."
  PROFILE=""
fi

# ─── Vérifications pré-déploiement ───
echo "🔍 Vérification des variables d'environnement..."
# docker compose auto-loads docker/.env — that is the real source of secrets.
if [ ! -f docker/.env ]; then
  echo "⚠️  docker/.env manquant. Copiez .env.example vers docker/.env et configurez les secrets."
  echo "   cp .env.example docker/.env"
  exit 1
fi

# Vérifier que JWT_SECRET n'est pas la valeur par défaut en production
if [ "$ENV" = "prod" ]; then
  if grep -q "change_me_in_production" docker/.env; then
    echo "❌ JWT_SECRET doit être changé en production (docker/.env) !"
    exit 1
  fi
  # Le profil production (nginx TLS) nécessite des certificats réels.
  if [ ! -f docker/certs/fullchain.pem ] || [ ! -f docker/certs/privkey.pem ]; then
    echo "❌ Certificats TLS manquants : docker/certs/{fullchain,privkey}.pem"
    echo "   Placez des certificats réels (Let's Encrypt) ou, pour tester :"
    echo "     ./scripts/generate-certs.sh   # self-signed — TESTING ONLY"
    exit 1
  fi
fi

# deploy.yml a déjà placé la version approuvée : un pull en prendrait une autre.
if [ -z "${SANS_PULL:-}" ]; then
  echo "Pull de la branche $BRANCH..."
  git pull origin "$BRANCH"
fi

cd docker

# Garder les images en service, si elles répondent : ./scripts/rollback.sh y revient.
if curl -fsS -m 5 http://127.0.0.1:4000/api/health >/dev/null 2>&1; then
  docker tag "$(docker inspect -f '{{.Image}}' urbanflow-api)" urbanflow-backend:precedent
  docker tag "$(docker inspect -f '{{.Image}}' urbanflow-web)" urbanflow-frontend:precedent
fi

echo "Build Docker..."
docker compose build

if [ "$DRY_RUN" = "true" ]; then
  echo "✅ Dry-run terminé — images construites, containers non démarrés."
  echo "   Pour déployer : ./scripts/deploy.sh $ENV $BRANCH"
  exit 0
fi

# Réessaie une commande jusqu'à ce qu'elle réussisse. Usage : attendre <secondes> <commande…>
attendre() {
  local reste=$1
  shift
  until "$@" >/dev/null 2>&1; do
    reste=$((reste - 2))
    [ "$reste" -gt 0 ] || return 1
    sleep 2
  done
}

echo "⏳ Démarrage de la base de données..."
docker compose up -d postgres
if ! attendre 60 docker compose exec -T postgres sh -c 'pg_isready -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"'; then
  echo "❌ La base de données n'a pas démarré dans le délai imparti !"
  docker compose logs postgres --tail=30
  exit 1
fi

# ─── Sauvegarde ─────────────────────────────────────────────────────────
# Comptes, favoris et historique. Les horaires (gtfs_*) se retéléchargent.
# Un échec arrête tout : rien n'a encore changé.
mkdir -p ../backups
SAUVEGARDE="../backups/avant-deploiement_$(date +%Y%m%d_%H%M%S).sql.gz"
echo "💾 Sauvegarde des comptes..."
(
  set -o pipefail
  umask 077
  docker compose exec -T postgres sh -c \
    'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --clean --if-exists --exclude-table="gtfs_*"' \
    | gzip > "$SAUVEGARDE.part"
) || { rm -f "$SAUVEGARDE.part"; echo "❌ La sauvegarde a échoué."; exit 1; }
mv "$SAUVEGARDE.part" "$SAUVEGARDE"
echo "✅ Sauvegarde : $(basename "$SAUVEGARDE")"
# Pas au-delà de 30 jours : c'est le délai d'effacement promis aux utilisateurs.
find ../backups -name 'avant-deploiement_*.sql.gz' -mtime +30 -delete

# ─── Migrations TypeORM ─────────────────────────────────────────────────
# Lancées avec la nouvelle image AVANT de remplacer l'ancienne : si elles
# échouent, la version en service continue de tourner.
echo "🗄️  Application des migrations TypeORM..."
if ! docker compose run --rm -T --no-deps backend npm run migration:run; then
  echo "❌ Les migrations TypeORM ont échoué. L'ancienne version reste en service."
  exit 1
fi
echo "✅ Migrations TypeORM appliquées."

docker compose $PROFILE up -d

echo "⏳ Attente du démarrage des services..."
if ! attendre 90 curl -fsS -m 5 http://127.0.0.1:4000/api/health; then
  echo "❌ Le backend ne répond pas !"
  docker compose logs backend --tail=30
  echo "   Revenir à la version précédente : ./scripts/rollback.sh $ENV"
  exit 1
fi
if ! attendre 60 curl -fsS -m 5 http://127.0.0.1:3001/; then
  echo "❌ Le frontend ne répond pas !"
  docker compose logs frontend --tail=30
  echo "   Revenir à la version précédente : ./scripts/rollback.sh $ENV"
  exit 1
fi

# nginx retient l'adresse des conteneurs à son démarrage, et son fichier de
# configuration reste celui qu'il a ouvert : sans redémarrage, il viserait les
# anciens conteneurs (502) et ignorerait la nouvelle configuration.
if [ "$ENV" = "prod" ]; then
  if ! docker compose $PROFILE run --rm -T --no-deps nginx nginx -t -q; then
    echo "❌ Configuration nginx invalide : nginx n'est pas redémarré."
    exit 1
  fi
  docker compose $PROFILE restart nginx
fi

echo "✅ Déploiement $ENV terminé !"
echo ""
echo "Services :"
if [ "$ENV" = "prod" ]; then
  echo "  - Public   : https://urbanflow-mobility.fr"
  echo "  - API      : https://urbanflow-mobility.fr/api"
  echo "  - Nginx    : https://urbanflow-mobility.fr (reverse proxy)"
else
  echo "  - Frontend : http://localhost:3000"
  echo "  - Backend  : http://localhost:4000"
  echo "  - Database : localhost:5432"
fi
echo ""
echo "Logs : docker compose logs -f"
