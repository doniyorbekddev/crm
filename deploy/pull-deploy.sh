#!/usr/bin/env bash
# =====================================================================
# Pull deploy — server o'zi `main` ni kuzatadi (GitHub serverga ulanmaydi).
#
# Nega: 2026-12-12 dan GitHub Actions (Azure IP lari) serverga SSH/HTTPS orqali ulana olmayapti
# (hosting tarmog'ida bloklangan), server esa GitHub'ga bemalol chiqadi. Repo ochiq (public) —
# self-hosted runner xavfli (fork PR'lari serverda kod ishga tushirishi mumkin), shuning uchun
# server faqat o'qiydi: git fetch + ochiq API dan CI natijasi.
#
# Ishlashi (systemd timer har 5 daqiqada, deploy/install-pull-deploy.sh o'rnatadi):
#   1. git fetch; origin/main == ishlab turgan commit bo'lsa — hech narsa qilinmaydi
#   2. GitHub ochiq API: shu commit uchun "CI" workflow'i — tugamagan bo'lsa kutiladi,
#      muvaffaqiyatsiz bo'lsa deploy qilinmaydi
#   3. CI yashil bo'lsa — ./deploy/deploy.sh <sha> (zaxira, migratsiya, sog'liq tekshiruvi, rollback)
#   4. Deploy yiqilsa — shu commit qayta-qayta urinilmaydi (.deploy/pull-failed), keyingi commit kutiladi
#
# To'xtatish: touch .deploy/pull-disabled   (qayta yoqish: rm .deploy/pull-disabled)
# Jurnal: .deploy/pull-deploy.log
# Token yoki secret kerak emas (ochiq repo, API limiti soatiga 60 so'rov — har 5 daqiqada 1 tadan kam).
# =====================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
REPO="${DEPLOY_REPO:-doniyorbekddev/crm}"
BRANCH="${DEPLOY_BRANCH:-main}"
CI_WORKFLOW="${CI_WORKFLOW_NAME:-CI}"
STATE_DIR="${STATE_DIR:-$APP_DIR/.deploy}"
LOG="$STATE_DIR/pull-deploy.log"

mkdir -p "$STATE_DIR"
cd "$APP_DIR"

log() { printf '%s %s\n' "$(date '+%F %T')" "$1" >> "$LOG"; }

[ -f "$STATE_DIR/pull-disabled" ] && exit 0

# Bir vaqtda bitta yurish (deploy uzoq davom etsa, keyingi timer o'tkazib yuboradi)
exec 8>"$STATE_DIR/pull.lock"
flock -n 8 || exit 0

if ! git fetch -q origin "$BRANCH" 2>>"$LOG"; then
  log "XATO: git fetch bo'lmadi (tarmoq?)"
  exit 0
fi
target="$(git rev-parse "origin/$BRANCH")"
current="$(git rev-parse HEAD)"
[ "$target" = "$current" ] && exit 0

if [ -f "$STATE_DIR/pull-failed" ] && [ "$(cat "$STATE_DIR/pull-failed")" = "$target" ]; then
  exit 0
fi

# CI natijasi — ochiq API, token kerak emas
runs="$(curl -fsS --max-time 20 -H 'Accept: application/vnd.github+json' \
  "https://api.github.com/repos/$REPO/actions/runs?head_sha=$target&event=push&per_page=30" 2>>"$LOG")" || {
  log "XATO: GitHub API javob bermadi — keyingi yurishda qayta urinamiz"
  exit 0
}
state="$(printf '%s' "$runs" | jq -r --arg name "$CI_WORKFLOW" \
  '[.workflow_runs[] | select(.name == $name)] | sort_by(.created_at) | last | if . == null then "none" else "\(.status) \(.conclusion)" end')"

case "$state" in
  "completed success") ;;
  none|queued*|in_progress*|waiting*|requested*|pending*)
    # CI hali boshlanmagan yoki ketmoqda — keyingi yurishda qaraladi
    exit 0
    ;;
  *)
    log "O'tkazildi: ${target:0:7} — CI natijasi \"$state\", deploy qilinmaydi"
    printf '%s' "$target" > "$STATE_DIR/pull-failed"
    exit 0
    ;;
esac

# Boshqa deploy (masalan GitHub Actions orqali) ketayotgan bo'lsa — xato emas, keyingi yurishda qaraladi
if ! ( flock -n 9 ) 9>"$STATE_DIR/deploy.lock"; then
  exit 0
fi

log "Deploy boshlandi: ${current:0:7} -> ${target:0:7} (CI yashil)"
run_log="$STATE_DIR/deploy-pull-$target.log"
if ./deploy/deploy.sh "$target" > "$run_log" 2>&1; then
  log "Deploy muvaffaqiyatli: ${target:0:7}"
  rm -f "$STATE_DIR/pull-failed"
else
  code=$?
  printf '%s' "$target" > "$STATE_DIR/pull-failed"
  log "Deploy XATO (kod $code): ${target:0:7} — ilova eski versiyada qoldi, jurnal: $run_log"
fi
