#!/usr/bin/env bash
# =====================================================================
# Migratsiyani ma'lumot yo'qotmasdan qo'llash. deploy/deploy.sh shu skriptni chaqiradi.
#
#   ./scripts/safe-migrate.sh backups/crm-2026-12-27_05-43.sql.gz     # hozirgina olingan zaxira
#
# Tartib:
#   1. SQL himoyasi (backend/prisma/checkMigrations.ts): DROP/TRUNCATE/DELETE — taqiq, UPDATE va h.k. — yozma tasdiq.
#   2. Kutilayotgan migratsiya bo'lmasa — shu yerda tugaydi, bazaga tegilmaydi.
#   3. SINOV: zaxira vaqtinchalik bazaga tiklanadi, migratsiya avval o'sha yerda yuriladi va oldin/keyin solishtiriladi.
#      Shu bilan zaxiraning tiklanishi ham har safar isbotlanadi. Xato bo'lsa asosiy bazaga umuman tegilmaydi.
#   4. Backend qisqa to'xtatiladi (solishtirish paytida yozuv o'zgarmasin) va shu ondagi yakuniy zaxira olinadi.
#   5. Oldingi surat → migratsiya → keyingi surat → solishtirish → hisobot (backups/integrity/<vaqt>/).
#   6. Backend har qanday holatda qayta yoqiladi. Baza AVTOMATIK TIKLANMAYDI — bu rahbar qarori.
#
# Chiqish kodi:
#   0 — qo'llandi va ma'lumot to'liq (yoki kutilayotgan migratsiya yo'q)
#   1 — to'xtatildi, asosiy bazaga TEGILMAGAN
#   2 — migratsiya asosiy bazada yiqildi (hisobotda ma'lumot holati bor)
#   3 — migratsiya o'tdi, lekin solishtirishda farq chiqdi — RAHBAR QARORI KERAK
#   4 — backend qayta yoqilmadi — qo'lda aralashuv kerak
#
# Lokal sinov: LOCAL_DB_BASE=postgresql://...@localhost:5432 LOCAL_DB_NAME=baza ./scripts/safe-migrate.sh <zaxira>
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

DUMP="${1:-}"
# shellcheck source=scripts/lib/env.sh
source scripts/lib/env.sh
# shellcheck source=scripts/lib/db.sh
source scripts/lib/db.sh

log() { echo "[$(date '+%F %T')] $*"; }
stop() { echo "[$(date '+%F %T')] TO'XTATILDI: $* — asosiy bazaga tegilmadi." >&2; exit 1; }

db_init || stop "baza sozlamasi noto'g'ri"
umask 077
STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
REPORT_DIR="${INTEGRITY_DIR:-backups/integrity}/$STAMP"
REHEARSAL_DB="crm_rehearsal_$(date +%Y%m%d%H%M%S)_$$"
REHEARSAL_CREATED=0
BACKEND_STOPPED=0

# shellcheck disable=SC2329  # trap orqali chaqiriladi
finish() {
  local rc=$?
  trap - EXIT
  if [ "$REHEARSAL_CREATED" = "1" ]; then
    db_psql postgres -q -c "DROP DATABASE IF EXISTS \"$REHEARSAL_DB\"" </dev/null >/dev/null 2>&1 ||
      log "OGOHLANTIRISH: sinov bazasi o'chmadi, qo'lda o'chiring: $REHEARSAL_DB"
  fi
  if [ "$BACKEND_STOPPED" = "1" ]; then
    if db_compose start backend >/dev/null; then
      log "Backend qayta yoqildi"
    else
      echo "BACKEND QAYTA YOQILMADI (oldingi natija kodi: $rc)" >&2
      rc=4
    fi
  fi
  exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT TERM

guard() {
  if [ "$DB_MODE" = "local" ]; then
    (cd backend && npx --no-install tsx prisma/checkMigrations.ts "$@")
  else
    db_compose run --rm -T --no-deps migrate npx tsx prisma/checkMigrations.ts "$@"
  fi
}

# Faqat jadval migratsiyasi; ruxsatlarni moslash (sync-permissions) solishtirishdan keyin, deploy.sh da
migrate_database() {
  local database="$1"
  if [ "$DB_MODE" = "local" ]; then
    (cd backend && DATABASE_URL="$LOCAL_DB_BASE/$database?schema=public" npx --no-install prisma migrate deploy)
  else
    # Parol buyruq satrida ko'rinmasin: qiymat muhit orqali uzatiladi
    DATABASE_URL="postgresql://$POSTGRES_USER:$POSTGRES_PASSWORD@postgres:5432/$database?schema=public" \
      db_compose run --rm -T -e DATABASE_URL -e CRM_MIGRATION_GATE=passed migrate npx prisma migrate deploy
  fi
}

# migrate_and_compare <baza> <papka>: 0 — toza, 2 — migratsiya yiqildi, 3 — farq bor yoki solishtirib bo'lmadi
migrate_and_compare() {
  local database="$1" dir="$2" migrated=0
  mkdir -p "$dir"
  SNAPSHOT_DB="$database" ./scripts/data-snapshot.sh "$dir/oldin.tsv" || return 1
  migrate_database "$database" || migrated=2
  SNAPSHOT_DB="$database" ./scripts/data-snapshot.sh "$dir/keyin.tsv" --like "$dir/oldin.tsv" || return 3
  ./scripts/data-compare.sh "$dir/oldin.tsv" "$dir/keyin.tsv" --may-change "$MAY_CHANGE" --report "$dir/hisobot.txt" || return 3
  return "$migrated"
}

# --- 1. SQL himoyasi ----------------------------------------------------
guard </dev/null || stop "migratsiya himoyasidan o'tmadi"

# --- 2. Kutilayotgan migratsiyalar --------------------------------------
TABLES="$(db_scalar "$DB_NAME" "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")" || stop "bazaga ulanib bo'lmadi"
HAS_JOURNAL="$(db_scalar "$DB_NAME" "SELECT to_regclass('public._prisma_migrations') IS NOT NULL")" || stop "bazani o'qib bo'lmadi"
APPLIED=""
if [ "$HAS_JOURNAL" = "t" ]; then
  BROKEN="$(db_scalar "$DB_NAME" "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL")" || stop "migratsiya jurnalini o'qib bo'lmadi"
  [ "$BROKEN" = "0" ] || stop "bazada tugallanmagan migratsiya bor ($BROKEN ta) — avval qo'lda ko'rib chiqilsin"
  APPLIED="$(db_scalar "$DB_NAME" "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")" || stop "migratsiya jurnalini o'qib bo'lmadi"
elif [ "$TABLES" != "0" ]; then
  stop "bazada jadvallar bor, lekin migratsiya jurnali yo'q"
fi

PENDING=()
for file in backend/prisma/migrations/*/migration.sql; do
  name="$(basename "$(dirname "$file")")"
  grep -qxF "$name" <<<"$APPLIED" || PENDING+=("$name")
done
if [ "${#PENDING[@]}" -eq 0 ]; then
  log "Kutilayotgan migratsiya yo'q — baza tuzilmasi o'zgarmaydi"
  exit 0
fi
log "Kutilayotgan migratsiyalar (${#PENDING[@]}): ${PENDING[*]}"

if [ "$TABLES" = "0" ]; then
  log "Baza bo'sh (birinchi o'rnatish) — solishtiradigan ma'lumot yo'q"
  migrate_database "$DB_NAME" </dev/null || exit 2
  exit 0
fi

# --- 3. Zaxira va sinov -------------------------------------------------
[ -n "$DUMP" ] && [ -s "$DUMP" ] || stop "zaxira fayli yo'q yoki bo'sh: ${DUMP:-berilmagan}"
gzip -t "$DUMP" 2>/dev/null || stop "zaxira arxivi buzilgan: $DUMP"
[ -n "$(find "$DUMP" -mmin "-${MAX_BACKUP_AGE_MIN:-120}" 2>/dev/null)" ] || stop "zaxira eskirgan (${MAX_BACKUP_AGE_MIN:-120} daqiqadan oldin olingan): $DUMP"
MAY_CHANGE="$(guard --may-change "${PENDING[@]}" </dev/null | paste -sd, -)" || stop "tasdiqlarni o'qib bo'lmadi"

log "SINOV: zaxira vaqtinchalik bazaga tiklanmoqda ($REHEARSAL_DB)"
db_psql postgres -q -c "CREATE DATABASE \"$REHEARSAL_DB\"" </dev/null || stop "sinov bazasi yaratilmadi"
REHEARSAL_CREATED=1
gunzip -c "$DUMP" | db_psql "$REHEARSAL_DB" --single-transaction -q >/dev/null || stop "zaxira tiklanmadi: $DUMP"
RESTORED="$(db_scalar "$REHEARSAL_DB" "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")" || stop "tiklangan nusxani o'qib bo'lmadi"
[ "$RESTORED" = "$TABLES" ] || stop "tiklangan nusxada $RESTORED jadval, asosiy bazada $TABLES"
migrate_and_compare "$REHEARSAL_DB" "$REPORT_DIR/sinov" </dev/null || stop "migratsiya sinov nusxasida o'tmadi (hisobot: $REPORT_DIR/sinov)"
db_psql postgres -q -c "DROP DATABASE \"$REHEARSAL_DB\"" </dev/null >/dev/null && REHEARSAL_CREATED=0
log "SINOV o'tdi: zaxira tiklandi, migratsiya nusxada ma'lumotni o'zgartirmadi"

# --- 4. Yozuvni to'xtatish va yakuniy zaxira ----------------------------
if [ "$DB_MODE" = "docker" ] && [ -n "$(db_compose ps --status running -q backend 2>/dev/null || true)" ]; then
  BACKEND_STOPPED=1
  log "Backend qisqa to'xtatilmoqda"
  db_compose stop backend >/dev/null || stop "backend to'xtamadi"
fi
if [ "$DB_MODE" = "docker" ]; then
  BACKUP_DB_ONLY=1 BACKUP_TAG=premigration ./scripts/backup-db.sh || stop "yakuniy zaxira olinmadi"
else
  mkdir -p "$REPORT_DIR"
  pg_dump "$LOCAL_DB_BASE/$DB_NAME" --clean --if-exists | gzip >"$REPORT_DIR/premigration.sql.gz" || stop "yakuniy zaxira olinmadi"
fi

# --- 5. Asosiy baza -----------------------------------------------------
log "Migratsiya asosiy bazaga qo'llanmoqda"
RC=0
migrate_and_compare "$DB_NAME" "$REPORT_DIR" </dev/null || RC=$?
case "$RC" in
  0) log "Migratsiya qo'llandi, ma'lumot to'liq saqlangan. Hisobot: $REPORT_DIR/hisobot.txt" ;;
  1) stop "oldingi surat olinmadi" ;;
  2) echo "XATO: migratsiya yiqildi. Oldingi yozuvlar joyida. Hisobot: $REPORT_DIR/hisobot.txt" >&2 ;;
  *) echo "XATO: oldin/keyin solishtirishda FARQ bor yoki u tugallanmadi. Hisobot: $REPORT_DIR. Baza avtomatik tiklanmaydi — rahbar qarori kerak." >&2; RC=3 ;;
esac
exit "$RC"
