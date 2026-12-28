#!/usr/bin/env bash
# =====================================================================
# GitHub CI natijasi — deploy faqat shu commit uchun "CI" workflow'i yashil bo'lsa boshlanadi.
#
#   ci_state <sha>  →  "completed success", "in_progress null", "none" (hali yo'q) yoki "error" (bilib bo'lmadi)
#
# Ochiq API, token kerak emas. Faqat `main` ga push natijasi olinadi: PR (jumladan begona fork) yurishi hisobga kirmaydi.
# Bilib bo'lmasa — ruxsat emas. Chetlab o'tadigan sozlama ataylab yo'q.
# =====================================================================
ci_state() {
  local sha="$1" repo="${DEPLOY_REPO:-doniyorbekddev/crm}" name="${CI_WORKFLOW_NAME:-CI}" branch="${DEPLOY_BRANCH:-main}" runs state
  runs="$(curl -fsS --max-time 20 -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$repo/actions/runs?head_sha=$sha&event=push&per_page=30" 2>/dev/null)" || { echo error; return 0; }
  state="$(printf '%s' "$runs" | jq -r --arg name "$name" --arg sha "$sha" --arg branch "$branch" \
    '[.workflow_runs[] | select(.name == $name and .head_sha == $sha and .event == "push" and .head_branch == $branch)]
     | sort_by(.created_at) | last | if . == null then "none" else "\(.status) \(.conclusion)" end' 2>/dev/null)" || state=""
  echo "${state:-error}"
}
