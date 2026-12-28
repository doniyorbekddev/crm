#!/usr/bin/env bash
# =====================================================================
# Ilovani tiklangan bazaga o'tkazish — ALOHIDA, faqat rahbar tasdig'i bilan. (Tiklash: scripts/restore-db.sh)
#
#   ./scripts/restore-swap.sh <baza>_tiklash_<vaqt>     # tiklangan nusxaga o'tish
#   ./scripts/restore-swap.sh <baza>_oldin_<vaqt>       # avvalgi bazaga qaytish
#
# Hech qaysi baza o'chirilmaydi: hozirgisi `<baza>_oldin_<vaqt>` nomi bilan qoladi.
#   1. Ikkala bazadagi yozuvlar soni solishtirib ko'rsatiladi.
#   2. Tasdiq: `ALMASHTIRISH <baza nomi>` so'zma-so'z yoziladi ("ha" yetarli emas).
#   3. Hozirgi bazadan yangi zaxira olinadi; olinmasa — to'xtaydi.
#   4. Backend to'xtatiladi, nomlar BITTA TRANZAKSIYADA almashadi, backend qayta yoqiladi.
#
# Chiqish kodlari: 0 — almashtirildi; 1 — rad etildi, hech narsa o'zgarmadi;
#                  2 — almashtirib bo'lmadi, ilova avvalgi bazada; 3 — BACKEND YOQILMADI, qo'lda aralashuv kerak
# =====================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

BACKEND_WAIT="${RESTORE_BACKEND_WAIT:-120}"
TARGET_DB="${1:-}"
log() { echo "[$(date '+%F %T')] $*"; }
err() { echo "[$(date '+%F %T')] XATO: $*" >&2; }
reject() { err "$*"; err "Almashtirilmadi — ilova avvalgi bazada, hech narsa o'zgarmadi."; exit 1; }

# shellcheck source=scripts/lib/env.sh
source scripts/lib/env.sh
# shellcheck source=scripts/lib/db.sh
source scripts/lib/db.sh
# shellcheck source=scripts/lib/dump.sh
source scripts/lib/dump.sh
db_init || reject "baza sozlamasi noto'g'ri"

[[ "$TARGET_DB" =~ ^[A-Za-z0-9_-]+$ ]] && [[ "$TARGET_DB" =~ ^"$DB_NAME"_(tiklash|oldin)_[0-9]{8}_[0-9]{6}$ ]] ||
  reject "baza nomi ${DB_NAME}_tiklash_<vaqt> yoki ${DB_NAME}_oldin_<vaqt> bo'lishi kerak"
[ "$(db_scalar postgres "SELECT count(*) FROM pg_database WHERE datname = '$TARGET_DB'")" = "1" ] || reject "bunday baza yo'q: $TARGET_DB"
[ "$(db_scalar "$TARGET_DB" "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL")" = "0" ] ||
  reject "$TARGET_DB da tugallanmagan migratsiya bor"

# --- 1. Solishtirish ----------------------------------------------------
WORK="$(mktemp -d)"
BACKEND_STOPPED=0
backend_up() {
  local id state deadline=$((SECONDS + BACKEND_WAIT))
  db_compose start backend >/dev/null || return 1
  id="$(db_compose ps -a -q backend 2>/dev/null || true)"
  [ -n "$id" ] || return 1
  while :; do
    state="$(docker inspect -f '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" 2>/dev/null || echo 'missing|')"
    case "$state" in
      'running|healthy' | 'running|') return 0 ;;
      exited* | dead* | missing*) return 1 ;;
    esac
    [ "$SECONDS" -lt "$deadline" ] || return 1
    sleep 2
  done
}
# shellcheck disable=SC2329  # EXIT trap
finish() {
  local rc=$?
  trap - EXIT
  rm -rf "$WORK"
  if [ "$BACKEND_STOPPED" = "1" ]; then
    if backend_up; then
      log "Backend ishlayapti."
    else
      err "BACKEND YOQILMADI (almashtirish natijasi: $rc). Qo'lda: docker compose -f $COMPOSE_FILE --env-file $ENV_FILE start backend"
      rc=3
    fi
  fi
  exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT TERM

TAB="$(printf '\t')"
counts() { db_psql "$1" -tAq -F "$TAB" -c "$ROW_COUNT_SQL" </dev/null | LC_ALL=C sort; }
counts "$DB_NAME" >"$WORK/hozir" || reject "hozirgi bazani o'qib bo'lmadi"
counts "$TARGET_DB" >"$WORK/yangi" || reject "$TARGET_DB ni o'qib bo'lmadi"
echo
echo "Yozuvlar soni farq qiladigan jadvallar (hozirgi → $TARGET_DB):"
LC_ALL=C join -t "$TAB" -a 1 -a 2 -e "yo'q" -o 0,1.2,2.2 "$WORK/hozir" "$WORK/yangi" |
  awk -F '\t' '$2 != $3 { n++; printf "  %-34s %s → %s\n", $1, $2, $3 } END { if (!n) print "  yo'"'"'q — hamma jadvalda soni bir xil" }'

APPLIED="$(db_scalar "$TARGET_DB" "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")" || reject "migratsiya jurnalini o'qib bo'lmadi"
MISSING=0
for file in backend/prisma/migrations/*/migration.sql; do
  grep -qxF "$(basename "$(dirname "$file")")" <<<"$APPLIED" || MISSING=$((MISSING + 1))
done
# Kod kutgan ustun bazada bo'lmasa ilova xato beradi — avval kod shu bazaga mos versiyaga qaytarilsin
[ "$MISSING" = "0" ] || reject "bu bazada hozirgi kod kutayotgan $MISSING ta migratsiya yo'q — avval ./deploy/rollback.sh <o'sha paytdagi commit>"

# --- 2. Tasdiq ----------------------------------------------------------
PHRASE="ALMASHTIRISH $TARGET_DB"
echo
echo "DIQQAT: ilova $TARGET_DB ma'lumotiga o'tadi. Faqat hozirgi bazada bor yozuvlar ilovada KO'RINMAY qoladi"
echo "(ular o'chmaydi — alohida bazada saqlanadi). Rahbar ruxsati bo'lsa, so'zma-so'z yozing:  $PHRASE"
answer=""
read -r -p "> " answer || true
[ "$answer" = "$PHRASE" ] || reject "tasdiqlanmadi"

# --- 3. Hozirgi bazaning zaxirasi --------------------------------------
if [ "$DB_MODE" = "docker" ]; then
  if [ -s "$WORK/hozir" ]; then
    BACKUP_DB_ONLY=1 BACKUP_TAG=almashtirish ./scripts/backup-db.sh || reject "hozirgi bazadan zaxira olinmadi"
  else
    log "Hozirgi baza bo'sh (yangi server) — zaxira olinadigan ma'lumot yo'q"
  fi
  if [ -n "$(db_compose ps --status running -q backend 2>/dev/null || true)" ]; then
    # Bayroq to'xtatishdan OLDIN: stop yarim yo'lda xato bersa ham chiqishda qayta yoqiladi
    BACKEND_STOPPED=1
    log "Backend to'xtatilmoqda"
    db_compose stop backend >/dev/null || reject "backend to'xtamadi"
  fi
fi

# --- 4. Almashtirish ----------------------------------------------------
OLD_DB="${DB_NAME}_oldin_$(date +%Y%m%d_%H%M%S)"
if ! db_psql postgres -q >/dev/null <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$DB_NAME', '$TARGET_DB') AND pid <> pg_backend_pid();
BEGIN;
ALTER DATABASE "$DB_NAME" RENAME TO "$OLD_DB";
ALTER DATABASE "$TARGET_DB" RENAME TO "$DB_NAME";
COMMIT;
SQL
then
  err "almashtirib bo'lmadi — ilova avvalgi bazada"
  exit 2
fi
log "Almashtirildi. Avvalgi baza saqlandi: $OLD_DB"
log "Qaytarish: ./scripts/restore-swap.sh $OLD_DB"
