#!/usr/bin/env bash
# =====================================================================
# HIMOYALI DEPLOYNING BIRINCHI O'RNATILISHI — bir marta ishlatiladi.
#
# Muammo: yangi himoya birinchi marta serverdagi ESKI deploy.sh bilan chiqsa, uni himoyasiz mexanizm o'rnatgan bo'lardi.
# Yechim: serverdagi eski deploy.sh umuman ishlatilmaydi. YANGI deploy.sh aynan shu commitdan olinadi va u o'zini
# barcha tekshiruvlar bilan (CI, zaxira, tiklab ko'rish, sinov, solishtirish) o'rnatadi.
#
# To'liq tartib (GitHub workflow'larini push'dan OLDIN to'xtatish ham shu yerda): docs/DATA-SAFETY.md, "Birinchi deploy".
# Serverda (repo papkasida), avtomatik deploy to'xtatilgan holda:
#   touch .deploy/pull-disabled
#   git fetch origin && git show <sha>:deploy/bootstrap.sh > /tmp/crm-bootstrap.sh
#   bash /tmp/crm-bootstrap.sh --check <sha>     # faqat tekshiradi, hech narsa o'zgartirmaydi
#   bash /tmp/crm-bootstrap.sh <sha>             # o'rnatadi
#
# Kimdir shu tartibni chetlab, eski deploy.sh ni ishga tushirsa: yangi migrate konteyneri deploy/.protection-active
# belgisini topmaydi va to'xtaydi — ilova eski versiyada qoladi (backend/prisma/checkMigrations.ts --require-gate).
# =====================================================================
set -euo pipefail
CHECK_ONLY=0
[ "${1:-}" = "--check" ] && { CHECK_ONLY=1; shift; }
SHA="${1:-}"
export APP_DIR="${APP_DIR:-$PWD}"
stop() { echo "TO'XTATILDI: $* — hech narsa o'zgarmadi." >&2; exit 1; }
ok() { echo "  ✔ $*"; }

cd "$APP_DIR"
STATE_DIR="${STATE_DIR:-$APP_DIR/.deploy}"
ENV_FILE="${ENV_FILE:-.env.production}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || stop "to'liq 40 belgili commit SHA bering"
[ -f "$ENV_FILE" ] && [ -f "$COMPOSE_FILE" ] || stop "bu CRM papkasi emas: $APP_DIR"
for tool in git docker jq curl flock gzip; do command -v "$tool" >/dev/null 2>&1 || stop "$tool o'rnatilmagan"; done
ok "papka va dasturlar joyida"
[ -f "$STATE_DIR/pull-disabled" ] || stop "avtomatik deploy yoqilgan — avval: touch .deploy/pull-disabled"
ok "serverdagi avtomatik deploy to'xtatilgan"
# GitHub ham deploy boshlay oladi: Actions SSH orqali va sayt yiqilganda health-watch. Holatini bilib bo'lmasa ham to'xtaydi.
for workflow in deploy-production.yml health-watch.yml; do
  STATE="$(curl -fsS --max-time 20 "https://api.github.com/repos/${DEPLOY_REPO:-doniyorbekddev/crm}/actions/workflows/$workflow" 2>/dev/null | jq -r '.state // empty' 2>/dev/null)" || STATE=""
  case "$STATE" in
    disabled_*) ;;
    active) stop "GitHub'da $workflow yoqilgan — avval: gh workflow disable $workflow" ;;
    *) stop "GitHub'dagi $workflow holatini bilib bo'lmadi" ;;
  esac
done
ok "GitHub'dagi deploy va health-watch workflow'lari to'xtatilgan"
git cat-file -e "$SHA^{commit}" 2>/dev/null || stop "commit topilmadi (git fetch origin qilinganmi?)"
git merge-base --is-ancestor "$SHA" "origin/${DEPLOY_BRANCH:-main}" || stop "commit main shoxida emas"
for file in deploy/deploy.sh scripts/safe-migrate.sh scripts/lib/ci.sh; do git cat-file -e "$SHA:$file" 2>/dev/null || stop "commitda himoya yo'q: $file"; done
ok "commit main shoxida va himoya fayllari bor"
CI_LIB="$(git show "$SHA:scripts/lib/ci.sh")"
eval "$CI_LIB"
STATE="$(ci_state "$SHA")"
[ "$STATE" = "completed success" ] || stop "GitHub CI yashil emas (holat: $STATE)"
ok "GitHub CI yashil"
[ -n "$(docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" ps --status running -q postgres)" ] || stop "postgres ishlamayapti"
ok "postgres ishlayapti"
FREE_MB="$(df -Pm . | awk 'NR == 2 { print $4 }')"
[ "$FREE_MB" -ge "${MIN_FREE_MB:-3000}" ] || stop "diskda joy kam: $FREE_MB MB"
ok "diskda bo'sh joy: $FREE_MB MB"

if [ "$CHECK_ONLY" = "1" ]; then
  echo "TAYYOR: o'rnatish mumkin. Hech narsa o'zgartirilmadi."
  exit 0
fi

NEW_DEPLOY="$(mktemp -t crm-bootstrap.XXXXXX)"
trap 'rm -f "$NEW_DEPLOY"' EXIT
git show "$SHA:deploy/deploy.sh" >"$NEW_DEPLOY"
env -u DEPLOY_SELF_COPY bash "$NEW_DEPLOY" "$SHA"
[ -f deploy/.protection-active ] || { echo "XATO: himoya belgisi qo'yilmadi — avtomatik deploy to'xtatilgan holda qolsin." >&2; exit 1; }
echo
echo "HIMOYA FAOL. Avtomatik deploy hali TO'XTATILGAN. CRM tekshirilgach yoqish: rm .deploy/pull-disabled"
echo "va GitHub'da: gh workflow enable deploy-production.yml; gh workflow enable health-watch.yml"
