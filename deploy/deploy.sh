#!/usr/bin/env bash
# =====================================================================
# Serverdagi deploy skripti — GitHub Actions SSH orqali shuni chaqiradi.
#
#   ./deploy/deploy.sh                # origin/main dagi oxirgi commit
#   ./deploy/deploy.sh <commit-sha>   # aniq commit (Actions shu ko'rinishda chaqiradi)
#
# Tartib:
#   1. git fetch va maqsad commit; GitHub CI shu commit uchun yashil bo'lmasa yoki himoya fayllari yo'q bo'lsa — to'xtaydi
#   2. lokal baza zaxirasi va uni TIKLAB KO'RISH — o'tmasa deploy boshlanmaydi (chetlab o'tadigan sozlama yo'q);
#      tashqi nusxa (Telegram) — alohida: xatosi ogohlantiradi, deployni to'xtatmaydi
#   3. docker image'larni yig'ish — ilova hali eski versiyada ishlab turadi; yangi image'dagi himoya sinab ko'riladi
#   4. scripts/safe-migrate.sh: SQL himoyasi, zaxiradan tiklangan nusxada sinov, oldin/keyin solishtirish;
#      so'ng ruxsatlarni moslash (ilova qayta ishga tushishidan OLDIN)
#   5. konteynerlarni yangi image'lar bilan almashtirish
#   6. sog'liq tekshiruvi; muvaffaqiyatsiz bo'lsa — oldingi commitga avtomatik qaytish
#
# Bazaga tegadigan xavfli buyruqlar (down -v, volume rm) bu skriptda YO'Q:
# postgres konteyneri va crm_pgdata volume'i deploy paytida o'zgarmaydi.
# =====================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"

# Skript git reset paytida o'zi almashishi mumkin (bash faylni bo'lak-bo'lak o'qiydi),
# shuning uchun vaqtinchalik nusxadan ishlaymiz.
if [ -z "${DEPLOY_SELF_COPY:-}" ]; then
  _copy="$(mktemp -t crm-deploy.XXXXXX)"
  cat "$0" > "$_copy"
  DEPLOY_SELF_COPY=1 APP_DIR="$APP_DIR" exec bash "$_copy" "$@"
fi
trap 'rm -f -- "$0"' EXIT

cd "$APP_DIR"

ENV_FILE="${ENV_FILE:-.env.production}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
BRANCH="${DEPLOY_BRANCH:-main}"
STATE_DIR="${STATE_DIR:-$APP_DIR/.deploy}"
HEALTH_RETRIES="${HEALTH_RETRIES:-40}"
HEALTH_DELAY="${HEALTH_DELAY:-3}"
KEEP_IMAGE_HOURS="${KEEP_IMAGE_HOURS:-168}"

mkdir -p "$STATE_DIR"

say() { printf '\n\033[1m[%s] %s\033[0m\n' "$(date '+%F %T')" "$1"; }
warn() { printf '\n\033[33m[%s] %s\033[0m\n' "$(date '+%F %T')" "$1"; }
die() { printf '\n\033[31m[%s] XATO: %s\033[0m\n' "$(date '+%F %T')" "$1" >&2; exit 1; }

[ -f "$ENV_FILE" ] || die "$ENV_FILE topilmadi. docs/CI-CD.md, 2-bo'limga qarang."
[ -f "$COMPOSE_FILE" ] || die "$COMPOSE_FILE topilmadi."

# Bir vaqtda ikki deploy ketmasligi uchun qulf (Linux serverda flock mavjud)
if command -v flock >/dev/null 2>&1; then
  exec 9>"$STATE_DIR/deploy.lock"
  flock -n 9 || die "Boshqa deploy ketmoqda — keyinroq urinib ko'ring."
fi

dc() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

# /api/health da qaysi commit ishlayotgani ko'rinsin: build oldidan joriy HEAD eksport qilinadi
# (docker-compose.prod.yml → backend build args → Dockerfile ENV)
set_build_version() {
  APP_VERSION="$(git rev-parse --short=8 HEAD)"
  APP_BUILT_AT="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  export APP_VERSION APP_BUILT_AT
}

# Sog'liq tekshiruvi uchun port (secretlar env'ga yuklanmaydi — faqat shu qiymat olinadi)
HTTP_PORT="$(sed -n 's/^HTTP_PORT=//p' "$ENV_FILE" | tail -1)"
HEALTH_URL="http://127.0.0.1:${HTTP_PORT:-8080}/api/health"

healthy() {
  curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null | grep -q '"database":"up"'
}

wait_healthy() {
  local i
  for ((i = 1; i <= HEALTH_RETRIES; i++)); do
    if healthy; then
      say "Sog'liq tekshiruvi o'tdi ($i-urinish): $HEALTH_URL"
      return 0
    fi
    sleep "$HEALTH_DELAY"
  done
  return 1
}

# Yangi deploy himoyasi shu serverda o'rnatilganini bildiradi. Yangi `migrate` konteyneri (compose uni /deploy-state
# orqali ko'radi) belgi bo'lmasa ma'lumotli bazaga tegmaydi — eski, himoyasiz deploy.sh shu yerda yiqiladi.
MARKER="deploy/.protection-active"

# Orqaga qaytilgan kodda himoya bo'lmasa, belgi ham qolmasin: aks holda eski deploy.sh yana yo'l topardi
drop_marker_if_unprotected() {
  git cat-file -e "$1:scripts/safe-migrate.sh" 2>/dev/null || rm -f "$MARKER"
}

# --- 1. Maqsad commit ---------------------------------------------------
git fetch --prune --tags origin
TARGET_INPUT="${1:-origin/$BRANCH}"
TARGET="$(git rev-parse --verify "${TARGET_INPUT}^{commit}")" || die "Commit topilmadi: $TARGET_INPUT"
PREVIOUS="$(git rev-parse HEAD)"

if [ "$TARGET" = "$PREVIOUS" ] && [ "${FORCE:-}" != "yes" ] && [ -f "$MARKER" ] && healthy; then
  say "Kod allaqachon shu commitda va ilova sog'lom: ${TARGET:0:8}. FORCE=yes bilan majburlash mumkin."
  exit 0
fi

# Himoyasiz commit oldinga deploy qilinmaydi (orqaga qaytish — deploy/rollback.sh)
for file in deploy/deploy.sh scripts/safe-migrate.sh scripts/backup-db.sh scripts/verify-backup.sh scripts/lib/ci.sh backend/prisma/checkMigrations.ts; do
  git cat-file -e "$TARGET:$file" 2>/dev/null || die "Bu commitda ma'lumot himoyasi yo'q ($file). Hech narsa o'zgarmadi."
done
grep -q -- '--require-gate' <<<"$(git show "$TARGET:backend/Dockerfile")" || die "Bu commitdagi migrate image'ida himoya yo'q. Hech narsa o'zgarmadi."

# GitHub CI: qo'lda ham, Actions'dan ham, timer'dan ham — bir xil shart. Bilib bo'lmasa ham deploy yo'q.
CI_LIB="$(cat scripts/lib/ci.sh 2>/dev/null || git show "$TARGET:scripts/lib/ci.sh")"
eval "$CI_LIB"
CI_RESULT="$(ci_state "$TARGET")"
[ "$CI_RESULT" = "completed success" ] || die "GitHub CI ${TARGET:0:8} uchun yashil emas (holat: $CI_RESULT). Deploy boshlanmadi."

say "Deploy: ${PREVIOUS:0:8} → ${TARGET:0:8} (CI yashil)"
git log --oneline -1 "$TARGET" || true

git checkout "$BRANCH" >/dev/null 2>&1 || git checkout -B "$BRANCH" >/dev/null 2>&1
git reset --hard "$TARGET"
set_build_version

# --- 2. Zaxira: olinmasa yoki tiklanmasa deploy boshlanmaydi -----------
# Yagona istisno — bo'sh serverga birinchi o'rnatish: FIRST_DEPLOY=yes aniq berilgan, postgres konteyneri
# hali yaratilmagan va bu serverda muvaffaqiyatli deploy bo'lmagan.
say "Lokal baza zaxirasi..."
BACKUP_BEFORE=""
OFFSITE_WARNING=""
abort_before_migration() {
  git reset --hard "$PREVIOUS"
  drop_marker_if_unprotected "$PREVIOUS"
  printf '%s\t%s\t%s\n' "$(date '+%F %T')" "$TARGET" "$1" >> "$STATE_DIR/history.log"
  die "$2 Ilova eski versiyada ishlashda davom etmoqda."
}
if [ "${FIRST_DEPLOY:-}" = "yes" ] && [ ! -f "$STATE_DIR/last-good" ] && [ -z "$(dc ps -a -q postgres)" ]; then
  warn "Birinchi o'rnatish: baza hali yo'q — zaxira olinmaydi."
  dc up -d --wait postgres
else
  touch "$STATE_DIR/backup-started"
  BACKUP_LOCAL_ONLY=1 ./scripts/backup-db.sh || abort_before_migration "backup-failed" "ZAXIRA OLINMADI — migratsiya va deploy to'xtatildi."
  BACKUP_BEFORE="$(ls -t backups/crm-*.sql.gz 2>/dev/null | head -1 || true)"
  # Skript "muvaffaqiyatli" desa ham, fayl haqiqatan shu deployda yozilganini tekshiramiz
  if [ -z "$BACKUP_BEFORE" ] || [ ! -s "$BACKUP_BEFORE" ] || [ "$BACKUP_BEFORE" -ot "$STATE_DIR/backup-started" ]; then
    abort_before_migration "backup-missing" "Yangi zaxira fayli topilmadi — migratsiya va deploy to'xtatildi."
  fi
  say "Zaxira vaqtinchalik bazaga tiklab ko'rilmoqda..."
  ./scripts/verify-backup.sh "$BACKUP_BEFORE" || abort_before_migration "backup-unverified" "ZAXIRA TIKLANMADI — deploy to'xtatildi."

  # Tashqi nusxa — alohida bosqich: Telegram ishlamasa ham lokal zaxira bor va deploy davom etadi, lekin jim emas
  OFFSITE=("$BACKUP_BEFORE")
  UPLOADS="$(ls -t backups/uploads-*.tar.gz 2>/dev/null | head -1 || true)"
  [ -n "$UPLOADS" ] && [ "$UPLOADS" -nt "$STATE_DIR/backup-started" ] && OFFSITE+=("$UPLOADS")
  if ! TELEGRAM_MAX_TIME=60 TELEGRAM_RETRY=0 ./scripts/backup-offsite.sh "${OFFSITE[@]}"; then
    OFFSITE_WARNING="DIQQAT: TASHQI NUSXA YUBORILMADI. Lokal zaxira tekshirilgan: $BACKUP_BEFORE. Keyingi tungi zaxirada qayta yuboriladi."
    warn "$OFFSITE_WARNING"
  fi
fi

# --- 3. Image'larni yig'ish (ilova hali ishlab turadi) ------------------
say "Image'lar yig'ilmoqda..."
if ! dc build; then
  warn "Build muvaffaqiyatsiz — kod oldingi commitga qaytariladi, ishlab turgan ilovaga tegilmadi."
  abort_before_migration "build-failed" "Build xatosi."
fi

# Himoya "bor" deb ishonilmaydi: yangi image'ning o'zida DROP/TRUNCATE/DELETE haqiqatan to'xtatilishi tekshiriladi
SELF_TEST="$(dc run --rm -T --no-deps migrate npx tsx prisma/checkMigrations.ts --self-test </dev/null)" || SELF_TEST=""
[[ "$SELF_TEST" == *"HIMOYA FAOL v1"* ]] || abort_before_migration "protection-inactive" "Migratsiya himoyasi faol emas — deploy to'xtatildi."

# --- 4. Migratsiyalar (ilova qayta ishga tushishidan oldin) ------------
say "Migratsiya: himoya, sinov va solishtirish..."
MIGRATE_RC=0
./scripts/safe-migrate.sh "$BACKUP_BEFORE" || MIGRATE_RC=$?
if [ "$MIGRATE_RC" != "0" ]; then
  [ -n "$BACKUP_BEFORE" ] && warn "Zaxira: $BACKUP_BEFORE va backups/ dagi oxirgi *-premigration.sql.gz"
  case "$MIGRATE_RC" in
    1) abort_before_migration "migration-blocked" "Migratsiya to'xtatildi, asosiy bazaga tegilmadi." ;;
    3) abort_before_migration "integrity-failed" "MA'LUMOT SOLISHTIRISHDA FARQ BOR (backups/integrity/). Bazani tiklash — faqat rahbar ruxsati bilan." ;;
    4) abort_before_migration "backend-down" "BACKEND QAYTA YOQILMADI — zudlik bilan: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE start backend." ;;
    *) abort_before_migration "migration-failed" "Migratsiya xatosi (kod $MIGRATE_RC)." ;;
  esac
fi

say "Ruxsatlarni moslash..."
dc run --rm migrate npm run db:sync-permissions || abort_before_migration "sync-failed" "Ruxsatlarni moslash xatosi."

# --- 5. Konteynerlarni almashtirish ------------------------------------
printf '%s\n' "$TARGET" > "$MARKER"
say "Konteynerlar yangilanmoqda..."
UP_OK=1
dc up -d --no-build --remove-orphans || UP_OK=0

# --- 6. Sog'liq tekshiruvi, kerak bo'lsa orqaga qaytish ----------------
if [ "$UP_OK" = "1" ] && wait_healthy; then
  SHORT="${TARGET:0:8}"
  docker image tag "sales-crm-prod-backend:latest" "crm-backend:$SHORT" 2>/dev/null || true
  docker image tag "sales-crm-prod-frontend:latest" "crm-frontend:$SHORT" 2>/dev/null || true

  printf '%s\n' "$TARGET" > "$STATE_DIR/last-good"
  printf '%s\t%s\t%s\n' "$(date '+%F %T')" "$TARGET" "ok" >> "$STATE_DIR/history.log"

  # Eski (bog'lanmagan) image'lar va build keshi — oxirgi hafta saqlanadi
  docker image prune -f --filter "until=${KEEP_IMAGE_HOURS}h" >/dev/null 2>&1 || true
  docker builder prune -f --filter "until=${KEEP_IMAGE_HOURS}h" >/dev/null 2>&1 || true

  dc ps
  [ -z "$OFFSITE_WARNING" ] || warn "$OFFSITE_WARNING"
  say "Deploy muvaffaqiyatli: $SHORT"
  exit 0
fi

# Sog'liq tekshiruvi o'tmadi — oldingi kodga qaytamiz
warn "Sog'liq tekshiruvi o'tmadi. Loglar:"
dc logs --tail=60 backend || true

printf '%s\t%s\t%s\n' "$(date '+%F %T')" "$TARGET" "health-failed" >> "$STATE_DIR/history.log"

warn "Oldingi versiyaga qaytilmoqda: ${PREVIOUS:0:8}"
git reset --hard "$PREVIOUS"
drop_marker_if_unprotected "$PREVIOUS"
# Avtomatik deploy yiqilgan commitni 5 daqiqadan keyin yana chiqarmasin
printf '%s' "$TARGET" > "$STATE_DIR/pull-failed"
set_build_version
{ dc build && dc up -d --no-build --remove-orphans; } || warn "Oldingi versiyani yig'ish yoki yoqishda xato"

if wait_healthy; then
  printf '%s\t%s\t%s\n' "$(date '+%F %T')" "$PREVIOUS" "rolled-back" >> "$STATE_DIR/history.log"
  [ -n "$BACKUP_BEFORE" ] && warn "Migratsiyadan oldingi zaxira: $BACKUP_BEFORE"
  die "Yangi versiya ishlamadi — oldingi versiya (${PREVIOUS:0:8}) tiklandi va CRM ishlayapti."
fi

[ -n "$BACKUP_BEFORE" ] && warn "Baza zaxirasi: $BACKUP_BEFORE → ./scripts/restore-db.sh $BACKUP_BEFORE"
die "Oldingi versiya ham sog'liq tekshiruvidan o'tmadi. Loglarni ko'ring: dc logs backend"
