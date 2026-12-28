#!/usr/bin/env bash
# =====================================================================
# Zaxira nusxani yopiq Telegram kanaliga yuborish (CRM botining o'zi orqali) — shifrlangan holda.
#
# Nega shifrlanadi: nusxada o'quvchilar telefoni, to'lovlar va parol xeshlari bor; Telegram bulutidagi
# kanal xabarlari uchdan-uchga shifrlanmaydi. Fayl AES-256 (openssl, PBKDF2) bilan shifrlanadi; kalit —
# BACKUP_PASSPHRASE. KALITSIZ NUSXANI OCHIB BO'LMAYDI: uni server tashqarisida (parol menejeri,
# qog'oz) saqlang — server bilan birga yo'qolsa, kanaldagi nusxalar ham foydasiz.
#
# Ochish: ./scripts/decrypt-backup.sh crm-....sql.gz.enc
#
# Bot tokeni hech qayerga chiqmaydi: curl'ga buyruq qatori orqali emas (`ps` da ko'rinadi), stdin'dagi
# sozlama orqali beriladi; xato xabarlarida esa URL yo'q.
# =====================================================================

# Telegram Bot API cheklovi — 50 MB; ozgina zaxira qoldiriladi
TELEGRAM_MAX_BYTES=$((49 * 1024 * 1024))
# PBKDF2 takrorlari — kalitni taxmin qilishni sekinlashtiradi (ochishda ham aynan shu son ishlatiladi)
BACKUP_KDF_ITER=600000

# telegram_api <metod> [curl argumentlari...] — javob (JSON) stdout'ga
telegram_api() {
  local method="$1"
  shift
  printf 'url = "https://api.telegram.org/bot%s/%s"\n' "$TELEGRAM_BOT_TOKEN" "$method" |
    curl -sS --max-time "${TELEGRAM_MAX_TIME:-180}" --retry "${TELEGRAM_RETRY:-3}" --retry-delay 5 -K - "$@"
}

# telegram_ok <json> — Telegram "ok":true qaytardimi
telegram_ok() {
  printf '%s' "$1" | grep -q '"ok":[[:space:]]*true'
}

# telegram_error <json> — xato tavsifi (token bo'lmaydi: Telegram uni qaytarmaydi)
telegram_error() {
  printf '%s' "$1" | sed -n 's/.*"description":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1
}

# backup_encrypt <kirish> <chiqish> — shifrlaydi va darhol ochib tekshiradi (gzip butunligi)
backup_encrypt() {
  local input="$1" output="$2"
  BACKUP_PASSPHRASE="$BACKUP_PASSPHRASE" openssl enc -aes-256-cbc -pbkdf2 -iter "$BACKUP_KDF_ITER" -salt -pass env:BACKUP_PASSPHRASE -in "$input" -out "$output" ||
    return 1
  BACKUP_PASSPHRASE="$BACKUP_PASSPHRASE" openssl enc -d -aes-256-cbc -pbkdf2 -iter "$BACKUP_KDF_ITER" -pass env:BACKUP_PASSPHRASE -in "$output" | gzip -t
}

# telegram_send_document <fayl> <izoh> — faylni O'ZGARTIRMASDAN yuboradi (faqat shaxsiy ma'lumotsiz fayllar uchun)
telegram_send_document() {
  local file="$1" caption="$2" response
  response="$(telegram_api sendDocument --form-string "chat_id=$BACKUP_TELEGRAM_CHAT_ID" -F "document=@$file" --form-string "caption=$caption" 2>&1)" || true
  if ! telegram_ok "$response"; then
    # Sabab: Telegram tavsifi yoki curl xatosi (ikkalasida ham token yo'q — URL sozlamadan berilgan)
    echo "Telegramga yuborilmadi: $(telegram_error "$response") $(printf '%s' "$response" | grep -o 'curl: ([0-9]*)[^"]*' | head -n 1)" >&2
    return 1
  fi
}

# telegram_send_backup <fayl> <izoh> — shifrlab kanalga yuboradi; xatoda 1 va sababi stderr'ga
telegram_send_backup() {
  local file="$1" caption="$2" encrypted bytes result=0
  encrypted="$file.enc"
  backup_encrypt "$file" "$encrypted.partial" || {
    rm -f "$encrypted.partial"
    echo "shifrlab bo'lmadi yoki shifrlangan fayl ochilmadi: $file" >&2
    return 1
  }
  mv "$encrypted.partial" "$encrypted"
  bytes="$(wc -c < "$encrypted" | tr -d ' ')"
  if [ "$bytes" -gt "$TELEGRAM_MAX_BYTES" ]; then
    rm -f "$encrypted"
    echo "fayl Telegram uchun juda katta ($bytes bayt, chegara $TELEGRAM_MAX_BYTES): $file" >&2
    return 1
  fi
  telegram_send_document "$encrypted" "$caption" || result=1
  # Shifrlangan nusxa serverda saqlanmaydi — mahalliy nusxa shifrlanmagan holda baribir bor
  rm -f "$encrypted"
  return "$result"
}
