#!/usr/bin/env bash
# =====================================================================
# Baza bilan ishlash (himoya skriptlari uchun umumiy): serverda docker compose ichidagi psql,
# lokal sinovda to'g'ridan-to'g'ri psql.
#
#   db_init                    — sozlamani o'qiydi (scripts/lib/env.sh oldin yuklangan bo'lsin)
#   db_psql <baza> [psql...]   — shu bazada psql; stdin uzatiladi
#   db_scalar <baza> <sql>     — bitta qiymat; xato bo'lsa XATO bilan tugaydi (bo'sh javob "0" deb o'qilmasin)
#
# Lokal rejim: LOCAL_DB_BASE=postgresql://user:pass@localhost:5432 LOCAL_DB_NAME=baza
# Faqat localhost qabul qilinadi — sinov tasodifan boshqa serverga ulanmasin.
# =====================================================================

db_init() {
  ENV_FILE="${ENV_FILE:-.env.production}"
  COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
  if [ -n "${LOCAL_DB_BASE:-}" ]; then
    DB_MODE=local
    [ -n "${LOCAL_DB_NAME:-}" ] || { echo "XATO: LOCAL_DB_NAME berilmagan" >&2; return 1; }
    [[ "$LOCAL_DB_BASE" =~ ^postgresql://([^@/]*@)?(localhost|127\.0\.0\.1)(:[0-9]+)?$ ]] || {
      echo "XATO: lokal rejim faqat localhost bazasi bilan ishlaydi" >&2
      return 1
    }
    DB_NAME="$LOCAL_DB_NAME"
    return 0
  fi
  DB_MODE=docker
  [ -f "$ENV_FILE" ] || { echo "XATO: $ENV_FILE topilmadi" >&2; return 1; }
  env_load "$ENV_FILE" POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB
  [ -n "${POSTGRES_USER:-}" ] && [ -n "${POSTGRES_DB:-}" ] || { echo "XATO: POSTGRES_USER yoki POSTGRES_DB topilmadi" >&2; return 1; }
  # shellcheck disable=SC2034  # chaqiruvchi skriptlar ishlatadi
  DB_NAME="$POSTGRES_DB"
}

db_compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

db_psql() {
  local database="$1"
  shift
  if [ "$DB_MODE" = "local" ]; then
    psql "$LOCAL_DB_BASE/$database" -X -v ON_ERROR_STOP=1 "$@"
  else
    db_compose exec -T postgres psql -U "$POSTGRES_USER" -d "$database" -X -v ON_ERROR_STOP=1 "$@"
  fi
}

db_scalar() { db_psql "$1" -tAq -c "$2" </dev/null; }
