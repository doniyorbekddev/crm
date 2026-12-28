#!/usr/bin/env bash
# =====================================================================
# Zaxira nusxani YANGI, ALOHIDA bazaga tiklash va tekshirish. Ishlab turgan bazaga va ilovaga TEGILMAYDI.
#
# Ishlatish:  ./scripts/restore-db.sh backups/crm-2026-09-12_03-00.sql.gz
#
#   1. Dump tekshiriladi: gzip butun, pg_dump'ning oddiy SQL formati, oxirigacha yozilgan, CRM bazasi.
#   2. `<baza>_tiklash_<vaqt>` bazasi yaratiladi va nusxa bitta tranzaksiyada tiklanadi (tashqi kalitlarni
#      PostgreSQL shu paytda tekshiradi — bog'lanishi uzilgan yozuv bo'lsa tiklash yiqiladi).
#   3. Har jadvaldagi qatorlar soni nusxadagi bilan solishtiriladi.
#   4. TUGADI. Ilovani shu bazaga o'tkazish — alohida buyruq va alohida tasdiq: scripts/restore-swap.sh
#
# Chiqish kodlari:
#   0 — yangi bazaga tiklandi va tekshiruvdan o'tdi (ilova hamon avvalgi bazada)
#   1 — rad etildi (dump yoki sozlama)
#   2 — tiklash xatosi — yarim baza o'chirildi
#   4 — tiklandi, lekin tekshiruvdan o'tmadi — yarim baza o'chirildi
#
# Sozlamalar (muhit o'zgaruvchisi):
#   ENV_FILE, COMPOSE_FILE      standart: .env.production, docker-compose.prod.yml
#
# To'liq tartib: docs/CRM-4.0-BACKUP-RECOVERY.md §5
# =====================================================================
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE="${ENV_FILE:-.env.production}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
DUMP="${1:-}"

log() { echo "[$(date '+%F %T')] $*"; }
err() { echo "[$(date '+%F %T')] XATO: $*" >&2; }
reject() {
  err "$*"
  err "Tiklash rad etildi — baza va backend'ga tegilmadi."
  exit 1
}

if [ -z "$DUMP" ] || [ ! -f "$DUMP" ]; then
  echo "Ishlatish: $0 <backups/crm-YYYY-MM-DD_HH-MM.sql.gz>" >&2
  exit 1
fi

# Env fayl BAJARILMAYDI (`source` emas) — faqat kerakli kalitlar matn sifatida o'qiladi.
# Sababi va qoidalari: scripts/lib/env.sh
# shellcheck source=scripts/lib/env.sh
source "$(dirname "$0")/lib/env.sh"
# shellcheck source=scripts/lib/db.sh
source "$(dirname "$0")/lib/db.sh"
# shellcheck source=scripts/lib/dump.sh
source "$(dirname "$0")/lib/dump.sh"
db_init || reject "baza sozlamasi noto'g'ri"

compose() { db_compose "$@"; }

# ---------------------------------------------------------------------
# 1. Dumpni tekshirish
# ---------------------------------------------------------------------
gzip -t "$DUMP" 2>/dev/null || reject "arxiv buzilgan yoki gzip emas: $DUMP"

# Bitta o'qishda hamma belgilar yig'iladi — `head`/`grep -q` bilan quvurni erta yopish pipefail ostida
# gunzip'ni SIGPIPE bilan "xato" qilib ko'rsatadi, shuning uchun fayl oxirigacha o'qiladi.
#   header   — pg_dump oddiy SQL sarlavhasi birinchi 20 qatorda
#   custom   — custom format (birinchi qator "PGDMP")
#   creates  — CREATE TABLE soni
#   prisma   — _prisma_migrations jadvali bor
#   migrows  — _prisma_migrations COPY blokidagi qatorlar
#   complete — yakunlovchi satr qatori; last — jami qatorlar
if ! STATS="$(gunzip -c "$DUMP" | LC_ALL=C awk '
  NR == 1 && /^PGDMP/ { custom = 1 }
  NR <= 20 && /^-- PostgreSQL database dump$/ { header = 1 }
  /^CREATE TABLE / {
    creates++
    if ($3 == "public._prisma_migrations") prisma = 1
  }
  inmig && $0 == "\\." { inmig = 0 }
  inmig { migrows++ }
  /^COPY public\._prisma_migrations / { inmig = 1 }
  /^-- PostgreSQL database dump complete$/ { complete = NR }
  END { printf "%d %d %d %d %d %d %d\n", header, custom, creates, prisma, migrows, complete, NR }
')"; then
  reject "arxivni o'qib bo'lmadi: $DUMP"
fi
read -r D_HEADER D_CUSTOM D_CREATES D_PRISMA D_MIGROWS D_COMPLETE D_LINES <<<"$STATS"

[ "$D_CUSTOM" = "0" ] || reject "bu pg_dump custom formati (PGDMP) — skript faqat oddiy SQL nusxani (pg_dump | gzip) tiklaydi"
[ "$D_HEADER" = "1" ] || reject "bu pg_dump SQL nusxasi emas (sarlavha topilmadi): $DUMP"
if [ "$D_COMPLETE" -eq 0 ] || [ $((D_LINES - D_COMPLETE)) -gt 20 ]; then
  reject "dump to'liq emas — pg_dump yakunlovchi satri yo'q (uzilgan nusxa)"
fi
[ "$D_CREATES" -gt 0 ] || reject "dumpda birorta ham jadval yo'q"
[ "$D_PRISMA" = "1" ] || reject "bu CRM bazasining nusxasi emas (_prisma_migrations jadvali yo'q)"
log "Dump tekshiruvdan o'tdi: $D_CREATES jadval, $D_MIGROWS migratsiya yozuvi"

if [ "$DB_MODE" = "docker" ]; then
  [ -n "$(compose ps --status running -q postgres 2>/dev/null || true)" ] || reject "postgres xizmati ishlamayapti"
fi
STAMP="$(date +%Y%m%d_%H%M%S)"
NEW_DB="${DB_NAME}_tiklash_$STAMP"
[ "${#NEW_DB}" -le 63 ] || reject "baza nomi juda uzun: $DB_NAME"

# ---------------------------------------------------------------------
# 2. Yangi bazaga tiklash
# ---------------------------------------------------------------------
NEW_CREATED=0
# shellcheck disable=SC2329  # EXIT trap
finish() {
  local rc=$?
  trap - EXIT
  # Yarim yoki tekshiruvdan o'tmagan nusxa (shu skript yaratgan baza) qolib ketmasin
  if [ "$NEW_CREATED" = "1" ]; then
    db_psql postgres -q -c "DROP DATABASE IF EXISTS \"$NEW_DB\"" </dev/null >/dev/null 2>&1 || err "vaqtinchalik baza o'chmadi: $NEW_DB"
  fi
  exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT TERM

log "Tiklanmoqda: $NEW_DB (hozirgi bazaga tegilmaydi)..."
db_psql postgres -q -c "CREATE DATABASE \"$NEW_DB\" TEMPLATE template0" </dev/null || { err "yangi baza yaratilmadi"; exit 2; }
NEW_CREATED=1
if ! gunzip -c "$DUMP" | db_psql "$NEW_DB" --single-transaction -q >/dev/null; then
  err "tiklash xatosi — ilova avvalgi bazada ishlashda davom etmoqda"
  exit 2
fi

scalar() { db_scalar "$NEW_DB" "$1" 2>/dev/null | tr -d '[:space:]' || true; }
TABLES="$(scalar "SELECT count(*) FROM pg_tables WHERE schemaname = 'public';")"
MIGRATIONS="$(scalar "SELECT count(*) FROM _prisma_migrations;")"
UNFINISHED="$(scalar "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL;")"
log "Tiklangan baza: jadvallar ${TABLES:-?} (dumpda $D_CREATES), migratsiya yozuvlari ${MIGRATIONS:-?} (dumpda $D_MIGROWS), tugallanmagan ${UNFINISHED:-?}"

# ---------------------------------------------------------------------
# 3. Tekshirish
# ---------------------------------------------------------------------
VERIFY_OK=1
ROWS="$(db_psql "$NEW_DB" -tAq -F "$(printf '\t')" -c "$ROW_COUNT_SQL" </dev/null | LC_ALL=C sort)" || ROWS=""
if DIFF="$(diff <(dump_rows "$DUMP") <(printf '%s\n' "$ROWS"))"; then
  log "Har jadvaldagi qatorlar soni nusxadagi bilan bir xil: jami $(awk -F '\t' '{ n += $2 } END { print n + 0 }' <<<"$ROWS")"
else
  err "qatorlar soni farq qiladi (< nusxa, > baza):"
  printf '%s\n' "$DIFF" >&2
  VERIFY_OK=0
fi
[ "${TABLES:-}" = "$D_CREATES" ] || { err "jadvallar soni dumpdagidan farq qiladi"; VERIFY_OK=0; }
[ "${MIGRATIONS:-}" = "$D_MIGROWS" ] || { err "migratsiya yozuvlari soni dumpdagidan farq qiladi"; VERIFY_OK=0; }
[ "${UNFINISHED:-}" = "0" ] || { err "tugallanmagan migratsiya bor"; VERIFY_OK=0; }
[ "$VERIFY_OK" = "1" ] || { err "nusxa tekshiruvdan o'tmadi"; exit 4; }

NEW_CREATED=0
log "TIKLANDI VA TEKSHIRILDI: $NEW_DB. Ilova hamon '$DB_NAME' bazasida — unga tegilmadi."
echo "Ilovani shu nusxaga o'tkazish faqat rahbar ruxsati bilan:  ./scripts/restore-swap.sh $NEW_DB"
