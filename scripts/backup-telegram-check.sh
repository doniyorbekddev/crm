#!/usr/bin/env bash
# =====================================================================
# Telegram zaxira kanalini tekshirish (serverda): bot, kanal, shifrlash kaliti — va kanalga sinov xabari.
#
# Ishlatish:  ./scripts/backup-telegram-check.sh
#
# Sozlash tartibi:
#   1. Telegram'da YOPIQ (private) kanal oching, masalan "CRM zaxira".
#   2. CRM botini (shu skript nomini ko'rsatadi) kanalga administrator qilib qo'shing ("xabar yuborish" huquqi).
#   3. Kanal ID'sini oling: web.telegram.org/a/ da kanalni oching — manzildagi #-100... raqami.
#   4. .env.production ga qo'shing:  BACKUP_TELEGRAM_CHAT_ID=-100...   va   BACKUP_PASSPHRASE=<kamida 20 belgi>
#   5. Shu skriptni ishga tushiring — hammasi to'g'ri bo'lsa kanalga sinov xabari keladi.
#
# Hech qanday sir (token, kalit) chiqarilmaydi — faqat bor-yo'qligi va uzunligi.
# Chiqish kodi: 0 — tayyor; 1 — xato; 2 — kanal hali sozlanmagan.
# =====================================================================
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env.production}"
[ -f "$ENV_FILE" ] || { echo "Xatolik: $ENV_FILE topilmadi" >&2; exit 1; }

# shellcheck source=scripts/lib/env.sh
source "$(dirname "$0")/lib/env.sh"
env_load "$ENV_FILE" TELEGRAM_BOT_TOKEN BACKUP_TELEGRAM_CHAT_ID BACKUP_PASSPHRASE
TELEGRAM_BOT_TOKEN="${TELEGRAM_BOT_TOKEN:-}"
BACKUP_TELEGRAM_CHAT_ID="${BACKUP_TELEGRAM_CHAT_ID:-}"
BACKUP_PASSPHRASE="${BACKUP_PASSPHRASE:-}"
# shellcheck source=scripts/lib/telegram-backup.sh
source "$(dirname "$0")/lib/telegram-backup.sh"

[ -n "$TELEGRAM_BOT_TOKEN" ] || { echo "Xatolik: TELEGRAM_BOT_TOKEN yo'q — CRM boti sozlanmagan" >&2; exit 1; }

me="$(telegram_api getMe 2>&1)" || true
telegram_ok "$me" || { echo "Xatolik: bot javob bermadi: $(telegram_error "$me")" >&2; exit 1; }
bot="$(printf '%s' "$me" | sed -n 's/.*"username":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
echo "Bot: @$bot — shu botni kanalga administrator qilib qo'shing"

if [ -z "$BACKUP_TELEGRAM_CHAT_ID" ]; then
  echo "Kanal: BACKUP_TELEGRAM_CHAT_ID hali berilmagan (sozlash tartibi — skript boshida)"
  exit 2
fi

chat="$(telegram_api getChat --data-urlencode "chat_id=$BACKUP_TELEGRAM_CHAT_ID" 2>&1)" || true
telegram_ok "$chat" || { echo "Xatolik: kanal topilmadi yoki bot unga qo'shilmagan: $(telegram_error "$chat")" >&2; exit 1; }
type="$(printf '%s' "$chat" | sed -n 's/.*"type":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
title="$(printf '%s' "$chat" | sed -n 's/.*"title":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
echo "Kanal: $title ($type)"
[ "$type" = "channel" ] || { echo "Xatolik: bu kanal emas ($type) — zaxira uchun yopiq kanal kerak" >&2; exit 1; }
if printf '%s' "$chat" | grep -q '"username":'; then
  echo "Xatolik: kanal OCHIQ (public, @username bor) — zaxira uchun yopiq (private) kanal kerak" >&2
  exit 1
fi

if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then
  echo "Xatolik: BACKUP_PASSPHRASE yo'q yoki 20 belgidan qisqa (hozir ${#BACKUP_PASSPHRASE})" >&2
  exit 1
fi
echo "Shifrlash kaliti: bor (${#BACKUP_PASSPHRASE} belgi) — server tashqarisida ham saqlanganiga ishonch hosil qiling"

sent="$(telegram_api sendMessage --data-urlencode "chat_id=$BACKUP_TELEGRAM_CHAT_ID" --data-urlencode "text=✅ CRM zaxira kanali ulandi. Har kecha baza nusxasi shifrlangan holda shu yerga keladi." 2>&1)" || true
telegram_ok "$sent" || { echo "Xatolik: kanalga yozib bo'lmadi (bot administrator emasmi?): $(telegram_error "$sent")" >&2; exit 1; }
echo "Tayyor: kanalga sinov xabari yuborildi"
