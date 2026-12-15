#!/usr/bin/env bash
# =====================================================================
# Telegram kanalidagi shifrlangan zaxirani ochish: crm-....sql.gz.enc -> crm-....sql.gz
#
# Ishlatish:  ./scripts/decrypt-backup.sh crm-2026-12-15_22-00.sql.gz.enc [chiqish-fayli]
# Kalit:      BACKUP_PASSPHRASE muhit o'zgaruvchisidan yoki so'raladi (ekranda ko'rinmaydi).
# Keyin:      ./scripts/restore-db.sh crm-2026-12-15_22-00.sql.gz
#
# Shifr: AES-256-CBC, PBKDF2 (lib/telegram-backup.sh bilan bir xil — boshqa joyda ochish uchun:
#   openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in FAYL.enc -out FAYL)
# =====================================================================
set -euo pipefail

INPUT="${1:-}"
[ -n "$INPUT" ] && [ -f "$INPUT" ] || { echo "Ishlatish: $0 <fayl.enc> [chiqish-fayli]" >&2; exit 1; }
OUTPUT="${2:-${INPUT%.enc}}"
[ "$OUTPUT" != "$INPUT" ] || OUTPUT="$INPUT.decrypted"
[ ! -e "$OUTPUT" ] || { echo "Xatolik: $OUTPUT allaqachon bor — boshqa nom bering" >&2; exit 1; }

if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  read -r -s -p "Shifrlash kaliti (BACKUP_PASSPHRASE): " BACKUP_PASSPHRASE
  echo
fi

# shellcheck source=scripts/lib/telegram-backup.sh
source "$(dirname "$0")/lib/telegram-backup.sh"

umask 077
if ! BACKUP_PASSPHRASE="$BACKUP_PASSPHRASE" openssl enc -d -aes-256-cbc -pbkdf2 -iter "$BACKUP_KDF_ITER" -pass env:BACKUP_PASSPHRASE -in "$INPUT" -out "$OUTPUT.partial"; then
  rm -f "$OUTPUT.partial"
  echo "Xatolik: ochilmadi — kalit noto'g'ri yoki fayl buzilgan" >&2
  exit 1
fi
if ! gzip -t "$OUTPUT.partial" 2>/dev/null; then
  rm -f "$OUTPUT.partial"
  echo "Xatolik: ochildi, lekin ichidagi arxiv buzilgan (kalit noto'g'ri bo'lishi mumkin)" >&2
  exit 1
fi
mv "$OUTPUT.partial" "$OUTPUT"
echo "Ochildi: $OUTPUT"
