#!/usr/bin/env bash
# =====================================================================
# Tashqi nusxa — zaxiraning ALOHIDA bosqichi. Lokal nusxani hech qachon o'zgartirmaydi va o'chirmaydi.
#
#   ./scripts/backup-offsite.sh backups/crm-....sql.gz [backups/uploads-....tar.gz]
#
# Sozlamalar (muhit yoki .env.production):
#   BACKUP_REMOTE=            rsync manzili (masalan backup@10.0.0.5:/srv/crm-backups)
#   BACKUP_TELEGRAM_CHAT_ID=  yopiq Telegram kanali ID'si (-100...): nusxa AES-256 bilan shifrlanib yuboriladi
#                             (sozlash va tekshirish: ./scripts/backup-telegram-check.sh)
#   BACKUP_PASSPHRASE=        shifrlash kaliti (kamida 20 belgi) — server TASHQARISIDA ham saqlang
#   BACKUP_DAILY_REPORT=1     0 — kunlik hisobot PDF'i yuborilmaydi (yig'ma sonlar, shaxsiy ma'lumotsiz)
#   TELEGRAM_MAX_TIME=180, TELEGRAM_RETRY=3   tarmoq kutish chegarasi (deploy.sh qisqartiradi)
#
# Natija backups/tashqi-nusxa.status ga yoziladi: CRM kuzatuvi (systemWatch) xatoni ILOVA ICHIDA ham ko'rsatadi, ya'ni
# Telegram ishlamay qolganda ham rahbar biladi. Yuborilmagan baza nusxasi .tashqi-kutmoqda ro'yxatida qoladi va
# keyingi yurishda qayta yuboriladi.
#
# Chiqish kodi: 0 — yuborildi (yoki tashqi manzil sozlanmagan), 1 — kamida bittasi yuborilmadi.
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE="${ENV_FILE:-.env.production}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
BACKUP_DIR="${BACKUP_DIR:-backups}"
[ -f "$ENV_FILE" ] || { echo "Xatolik: $ENV_FILE topilmadi" >&2; exit 1; }
[ $# -ge 1 ] || { echo "Ishlatish: $0 <nusxa> [fayllar arxivi]" >&2; exit 1; }
# shellcheck source=scripts/lib/env.sh
source scripts/lib/env.sh
env_load "$ENV_FILE" BACKUP_REMOTE BACKUP_TELEGRAM_CHAT_ID BACKUP_PASSPHRASE BACKUP_DAILY_REPORT TELEGRAM_BOT_TOKEN
BACKUP_REMOTE="${BACKUP_REMOTE:-}"
BACKUP_TELEGRAM_CHAT_ID="${BACKUP_TELEGRAM_CHAT_ID:-}"
BACKUP_PASSPHRASE="${BACKUP_PASSPHRASE:-}"
TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}"

umask 077
STATUS_FILE="$BACKUP_DIR/tashqi-nusxa.status"
PENDING_FILE="$BACKUP_DIR/.tashqi-kutmoqda"
REPORT_FILE="$BACKUP_DIR/kunlik-hisobot-$(date +%Y-%m-%d_%H-%M).pdf"
ERRORS=()
FILES=()
log() { echo "[$(date '+%F %T')] $*"; }
problem() { ERRORS+=("$1"); log "OGOHLANTIRISH (tashqi nusxa): $1" >&2; }
# Faqat shifrlangan vaqtinchalik nusxalar va hisobot o'chiriladi; asl nusxaga tegilmaydi
cleanup() {
  local file
  rm -f "$REPORT_FILE"
  for file in ${FILES[@]+"${FILES[@]}"}; do rm -f "$file.enc" "$file.enc.partial"; done
}
trap cleanup EXIT

for file in "$@"; do [ -s "$file" ] && FILES+=("$file") || problem "fayl topilmadi: $file"; done

if [ -z "$BACKUP_REMOTE" ] && [ -z "$BACKUP_TELEGRAM_CHAT_ID" ]; then
  log "OGOHLANTIRISH: tashqi nusxa sozlanmagan (BACKUP_REMOTE yoki BACKUP_TELEGRAM_CHAT_ID) — nusxa faqat shu serverda"
  exit 0
fi

# Oldin yuborilmay qolgan baza nusxalari (eng yangi 3 tasi) — hozirgisidan keyin
if [ -f "$PENDING_FILE" ]; then
  while IFS= read -r file; do
    [ -s "$file" ] && [ "$file" != "$1" ] && FILES+=("$file")
  done < <(sort -ru "$PENDING_FILE" | head -n 3)
fi

if [ -n "$BACKUP_REMOTE" ] && [ "${#FILES[@]}" -gt 0 ]; then
  # BatchMode: parol so'ramaydi (cron ostida osilib qolmasin) — kalit oldindan sozlangan bo'lishi shart
  if command -v rsync >/dev/null 2>&1 && rsync -a --partial --timeout=120 -e "ssh -o BatchMode=yes -o ConnectTimeout=20" "${FILES[@]}" "$BACKUP_REMOTE/"; then
    log "Tashqi nusxa ko'chirildi (rsync)"
  else
    problem "rsync manziliga ko'chirilmadi"
  fi
fi

FAILED=()
if [ -n "$BACKUP_TELEGRAM_CHAT_ID" ]; then
  if [ -z "$TELEGRAM_BOT_TOKEN" ]; then
    problem "BACKUP_TELEGRAM_CHAT_ID berilgan, lekin TELEGRAM_BOT_TOKEN yo'q"
  elif [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then
    problem "BACKUP_PASSPHRASE kamida 20 belgi bo'lsin — nusxa shifrlanmasdan yuborilmaydi"
  elif ! command -v openssl >/dev/null 2>&1; then
    problem "openssl o'rnatilmagan"
  else
    # shellcheck source=scripts/lib/telegram-backup.sh
    source scripts/lib/telegram-backup.sh
    for file in ${FILES[@]+"${FILES[@]}"}; do
      # Birinchi xatodan keyin qolganlari kutib o'tirmaydi — tarmoq yo'q
      if [ "${#FAILED[@]}" -eq 0 ] && telegram_send_backup "$file" "CRM zaxirasi: $(basename "$file") (UTC), $(du -h "$file" | cut -f1). Ochish: scripts/decrypt-backup.sh"; then
        log "Telegram kanaliga yuborildi (shifrlangan): $(basename "$file").enc"
      else
        FAILED+=("$file")
      fi
    done
    [ "${#FAILED[@]}" -eq 0 ] || problem "Telegram kanaliga yuborilmadi: ${#FAILED[@]} ta fayl"
    # Telefonda ochiladigan PDF: hisobot xatosi nusxa xatosi emas, faqat jurnalga yoziladi
    if [ "${BACKUP_DAILY_REPORT:-1}" = "1" ] && [ "${#FAILED[@]}" -eq 0 ]; then
      if docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" exec -T -e LOG_LEVEL=silent backend node dist/cli/dailyReport.js </dev/null >"$REPORT_FILE" &&
        [ "$(head -c 5 "$REPORT_FILE")" = "%PDF-" ] &&
        telegram_send_document "$REPORT_FILE" "Kunlik hisobot (PDF, telefonda ochiladi). Yuqoridagi .enc fayllar — baza zaxirasi, ularni ochish shart emas."; then
        log "Telegram kanaliga kunlik hisobot (PDF) yuborildi"
      else
        log "OGOHLANTIRISH: kunlik hisobot (PDF) yuborilmadi — baza nusxasiga ta'siri yo'q"
      fi
    fi
  fi
fi

NOW="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
if [ "${#ERRORS[@]}" -gt 0 ]; then
  { [ -f "$PENDING_FILE" ] && cat "$PENDING_FILE"; echo "$1"; } | grep '/crm-' | sort -ru | head -n 3 >"$PENDING_FILE.new" || true
  mv "$PENDING_FILE.new" "$PENDING_FILE"
  printf 'XATO\t%s\t%s\n' "$NOW" "$(IFS=';'; echo "${ERRORS[*]}")" >"$STATUS_FILE"
  exit 1
fi
rm -f "$PENDING_FILE"
printf 'OK\t%s\t%s\n' "$NOW" "$(basename "$1")" >"$STATUS_FILE"
