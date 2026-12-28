#!/usr/bin/env bash
# =====================================================================
# Zaxira nusxa (docker compose stack uchun): PostgreSQL bazasi + yuklangan fayllar.
#
# Qo'lda:   ./scripts/backup-db.sh
# Cron:     0 22 * * * cd <repo> && KEEP_DAYS=30 /usr/bin/bash ./scripts/backup-db.sh >> <repo>/backups/backup.log 2>&1
#           (server vaqti UTC: 22:00 UTC = 03:00 Toshkent; o'rnatuvchi: deploy/setup-server.sh)
#
# Natija:   backups/crm-2026-09-12_03-00.sql.gz       (baza; KEEP_DAYS kundan eskilari o'chiriladi)
#           backups/uploads-2026-09-12_03-00.tar.gz   (cheklar, hujjatlar; UPLOADS_KEEP_DAYS)
#
# IKKI MUSTAQIL BOSQICH:
#   1. Lokal nusxa: shu serverga yoziladi va butunligi tekshiriladi. Telegram yoki tarmoqqa bog'liq emas.
#   2. Tashqi nusxa: scripts/backup-offsite.sh (rsync, Telegram). Xatosi lokal nusxani bekor qilmaydi — ogohlantirish
#      beriladi va fayl keyingi safar qayta yuboriladi.
#
# Sozlamalar (muhit o'zgaruvchisi yoki .env.production):
#   KEEP_DAYS=30            baza nusxalarini saqlash muddati (oxirgi 7 tasi yoshidan qat'i nazar qoladi)
#   UPLOADS_KEEP_DAYS=7     fayl arxivlarini saqlash muddati (har biri to'liq nusxa — joy oladi)
#   BACKUP_UPLOADS=1        0 — fayllar arxivlanmaydi
#   BACKUP_LOCAL_ONLY=1     faqat 1-bosqich (deploy.sh tashqi nusxani o'zi alohida chaqiradi)
#   BACKUP_DB_ONLY=1        1-bosqichdan faqat baza, tozalashsiz (safe-migrate.sh migratsiyadan bir lahza oldin)
#   BACKUP_TAG=premigration fayl nomiga qo'shimcha; belgili nusxalar muddati bo'yicha O'CHIRILMAYDI
#   Tashqi nusxa sozlamalari: scripts/backup-offsite.sh
#
# Chiqish kodi: 0 — hammasi joyida; 1 — LOKAL NUSXA OLINMADI (yarim yozilgan fayl qoldirilmaydi);
#               3 — lokal nusxa tayyor va tekshirilgan, faqat tashqi nusxa yuborilmadi.
#
# Bu skript nusxaning TIKLANISHINI tekshirmaydi — buning uchun: ./scripts/verify-backup.sh
# To'liq tartib: docs/CRM-4.0-BACKUP-RECOVERY.md
# =====================================================================
set -euo pipefail

cd "$(dirname "$0")/.."

ENV_FILE="${ENV_FILE:-.env.production}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
BACKUP_DIR="${BACKUP_DIR:-backups}"

if [ ! -f "$ENV_FILE" ]; then
  echo "Xatolik: $ENV_FILE topilmadi" >&2
  exit 1
fi

# Env fayl BAJARILMAYDI (`source` emas) — faqat kerakli kalitlar matn sifatida o'qiladi.
# Sababi va qoidalari: scripts/lib/env.sh
# shellcheck source=scripts/lib/env.sh
source "$(dirname "$0")/lib/env.sh"
env_load "$ENV_FILE" POSTGRES_USER POSTGRES_DB KEEP_DAYS UPLOADS_KEEP_DAYS BACKUP_UPLOADS MIN_BYTES
[ -n "${POSTGRES_USER:-}" ] && [ -n "${POSTGRES_DB:-}" ] || { echo "Xatolik: $ENV_FILE da POSTGRES_USER yoki POSTGRES_DB topilmadi" >&2; exit 1; }

KEEP_DAYS="${KEEP_DAYS:-30}"
UPLOADS_KEEP_DAYS="${UPLOADS_KEEP_DAYS:-7}"
BACKUP_UPLOADS="${BACKUP_UPLOADS:-1}"
# Bundan kichik dump — bo'sh yoki uzilgan deb hisoblanadi
MIN_BYTES="${MIN_BYTES:-1024}"

log() { echo "[$(date '+%F %T')] $*"; }
fail() { log "XATOLIK: $*" >&2; exit 1; }
compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

# Zaxirada parol xeshlari va shaxsiy ma'lumot bor: katalog faqat egasiga (700), fayllar 600
umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
STAMP="$(date +%Y-%m-%d_%H-%M)"
BACKUP_TAG="${BACKUP_TAG:-}"
case "$BACKUP_TAG" in *[!a-z0-9]*) echo "Xatolik: BACKUP_TAG faqat a-z va 0-9" >&2; exit 1 ;; esac
# Shu daqiqada olingan nusxa bosib yozilmasin
[ -e "$BACKUP_DIR/crm-$STAMP${BACKUP_TAG:+-$BACKUP_TAG}.sql.gz" ] && STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
FILE="$BACKUP_DIR/crm-$STAMP${BACKUP_TAG:+-$BACKUP_TAG}.sql.gz"
UPLOADS_FILE="$BACKUP_DIR/uploads-$STAMP.tar.gz"
PARTIAL="$FILE.partial"
UPLOADS_PARTIAL="$UPLOADS_FILE.partial"

# Har qanday xatoda yarim yozilgan fayl o'chiriladi — "nusxa bor" degan yolg'on taassurot qolmasin
trap 'rm -f "$PARTIAL" "$UPLOADS_PARTIAL"' EXIT

# ---------------------------------------------------------------------
# 1. Baza
# ---------------------------------------------------------------------
log "Zaxira boshlandi: $FILE"
compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists | gzip -9 > "$PARTIAL"

gzip -t "$PARTIAL" || fail "arxiv buzilgan (gzip tekshiruvidan o'tmadi)"
BYTES="$(wc -c < "$PARTIAL" | tr -d ' ')"
[ "$BYTES" -ge "$MIN_BYTES" ] || fail "dump juda kichik ($BYTES bayt) — bo'sh yoki uzilgan"
# pg_dump ishini to'liq tugatganda oxiriga shu satrni yozadi; bo'lmasa — dump yarim yo'lda uzilgan.
# Satr eng oxirida emas (yangi versiyalar undan keyin `\unrestrict` qo'shadi), shuning uchun oxirgi 20 qator qaraladi.
gunzip -c "$PARTIAL" | tail -n 20 | grep -q 'PostgreSQL database dump complete' || fail "dump to'liq emas (yakunlovchi satr yo'q)"
# Nusxadagi jadvallar soni ishlab turgan bazadagi bilan teng bo'lishi shart
DUMP_TABLES="$(gunzip -c "$PARTIAL" | grep -c '^CREATE TABLE public\.' || true)"
LIVE_TABLES="$(compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAqX -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'" </dev/null)" || fail "bazadagi jadvallar sonini o'qib bo'lmadi"
[ "$DUMP_TABLES" = "$LIVE_TABLES" ] || fail "nusxada $DUMP_TABLES jadval, bazada $LIVE_TABLES"

mv "$PARTIAL" "$FILE"
log "Baza nusxasi tayyor: $FILE ($(du -h "$FILE" | cut -f1))"
[ "${BACKUP_DB_ONLY:-0}" != "1" ] || exit 0

# ---------------------------------------------------------------------
# 2. Yuklangan fayllar (cheklar, hujjatlar) — bazada ularning faqat yo'li saqlanadi
# ---------------------------------------------------------------------
UPLOADS_DONE=0
if [ "$BACKUP_UPLOADS" = "1" ]; then
  if [ -n "$(compose ps -q backend 2>/dev/null || true)" ]; then
    # Siqish shu tomonda (tar ichidagi -z emas): chiqish toza gzip oqimi bo'ladi, tar xatosi esa pipefail orqali ushlanadi
    compose exec -T backend tar -cf - -C /app/uploads . | gzip -6 > "$UPLOADS_PARTIAL" || fail "fayllar arxivlanmadi"
    gzip -t "$UPLOADS_PARTIAL" || fail "fayllar arxivi buzilgan"
    mv "$UPLOADS_PARTIAL" "$UPLOADS_FILE"
    UPLOADS_DONE=1
    log "Fayllar arxivi tayyor: $UPLOADS_FILE ($(du -h "$UPLOADS_FILE" | cut -f1))"
  else
    log "OGOHLANTIRISH: backend konteyneri ishlamayapti — yuklangan fayllar ZAXIRALANMADI"
  fi
fi

# ---------------------------------------------------------------------
# 3. Eski nusxalarni tozalash (faqat yangi nusxa muvaffaqiyatli olingandan keyin)
# ---------------------------------------------------------------------
# Oxirgi 7 nusxa yoshidan qat'i nazar qoladi (server uzoq o'chib turgan bo'lsa ham zaxira bo'shab qolmasin);
# belgili nusxalar (crm-...-premigration.sql.gz) umuman tegilmaydi.
KEEP_MIN=7
find "$BACKUP_DIR" -maxdepth 1 -name 'crm-*.sql.gz' ! -name 'crm-*-[a-z]*.sql.gz' -type f | sort -r | tail -n "+$((KEEP_MIN + 1))" |
  while IFS= read -r old; do find "$old" -mtime "+$KEEP_DAYS" -delete; done
find "$BACKUP_DIR" -maxdepth 1 -name 'uploads-*.tar.gz' -type f | sort -r | tail -n +3 |
  while IFS= read -r old; do find "$old" -mtime "+$UPLOADS_KEEP_DAYS" -delete; done
log "LOKAL ZAXIRA TAYYOR (saqlash: baza $KEEP_DAYS kun, fayllar $UPLOADS_KEEP_DAYS kun)"
[ "${BACKUP_LOCAL_ONLY:-0}" != "1" ] || exit 0

# ---------------------------------------------------------------------
# 4. Tashqi nusxa — alohida bosqich, xatosi lokal nusxaga ta'sir qilmaydi
# ---------------------------------------------------------------------
OFFSITE=("$FILE")
[ "$UPLOADS_DONE" = "1" ] && OFFSITE+=("$UPLOADS_FILE")
if ! ./scripts/backup-offsite.sh "${OFFSITE[@]}"; then
  log "OGOHLANTIRISH: TASHQI NUSXA YUBORILMADI. Lokal nusxa joyida va tekshirilgan: $FILE" >&2
  exit 3
fi
