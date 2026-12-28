#!/usr/bin/env bash
# =====================================================================
# Ikki suratni solishtiradi (scripts/data-snapshot.sh) va hisobot yozadi.
#
#   ./scripts/data-compare.sh oldin.tsv keyin.tsv [--may-change jadval1,jadval2] [--report hisobot.txt]
#
# YO'QOLISH hisoblanadi (chiqish kodi 1):
#   - jadval, ustun yoki tashqi kalit yo'qolgan;
#   - oldin bor bo'lgan bitta bo'lsa ham ID yo'q;
#   - oldingi yozuvning qiymati o'zgargan (jadval --may-change ro'yxatida bo'lmasa);
#   - egasiz (yetim) bog'lanish paydo bo'lgan.
# Yangi jadval, ustun va yangi yozuv — xato emas, hisobotda ko'rsatiladi.
# Chiqish kodi: 0 — farqsiz yoki faqat qo'shilgan, 1 — yo'qolish/o'zgarish, 2 — surat yaroqsiz.
# =====================================================================
set -euo pipefail
BEFORE="${1:-}"
AFTER="${2:-}"
MAY_CHANGE=""
REPORT=""
[ $# -ge 2 ] || { echo "Ishlatish: $0 <oldin> <keyin> [--may-change a,b] [--report fayl]" >&2; exit 2; }
shift 2
while [ $# -gt 0 ]; do
  case "$1" in
    --may-change) MAY_CHANGE="${2:-}"; shift 2 ;;
    --report) REPORT="${2:-}"; shift 2 ;;
    *) echo "Noma'lum parametr: $1" >&2; exit 2 ;;
  esac
done
for file in "$BEFORE" "$AFTER"; do
  [ -s "$file" ] && [ "$(tail -n 1 "$file")" = "Z	OK" ] || { echo "XATO: surat yo'q yoki to'liq emas: $file" >&2; exit 2; }
done

umask 077
RESULT="$(mktemp -t crm-cmp.XXXXXX)"
trap 'rm -f "$RESULT"' EXIT
set +e
LC_ALL=C awk -F '\t' -v may="$MAY_CHANGE" '
  function bad(text) { problems[++np] = text }
  BEGIN { n = split(may, m, ","); for (i = 1; i <= n; i++) if (m[i] != "") allowed[m[i]] = 1 }
  FNR == 1 { file++ }
  $1 == "C" { if (file == 1) { cols[$2] = $3; order[++nt] = $2 } else { cols2[$2] = $3 } }
  $1 == "T" { if (file == 1) before[$2] = $3; else after[$2] = $3 }
  $1 == "H" {
    id = $2 SUBSEP $3
    if (file == 1) { hash[id] = hash[id] "|" $4 } else { hash2[id] = hash2[id] "|" $4 }
  }
  $1 == "S" { k = $2 "." $3; if (file == 1) { sum[k] = $4; sums[++ns] = k } else sum2[k] = $4 }
  $1 == "E" { k = $2 "." $3 "=" $4; if (file == 1) en[k] = $5; else en2[k] = $5; if (!(k in seen)) { seen[k] = 1; ens[++ne] = k } }
  $1 == "F" { if (file == 1) { fk[$2] = $5; fks[++nf] = $2 } else fk2[$2] = $5 }
  END {
    for (id in hash) {
      split(id, part, SUBSEP); t = part[1]
      if (!(t in cols2)) continue
      if (!(id in hash2)) { lost[t]++; if (lost[t] <= 5) sample[t] = sample[t] " " part[2] }
      else if (hash[id] != hash2[id]) { changed[t]++; if (changed[t] <= 5) csample[t] = csample[t] " " part[2] }
    }
    for (id in hash2) if (!(id in hash)) { split(id, part, SUBSEP); added[part[1]]++ }

    for (i = 1; i <= nt; i++) {
      t = order[i]
      if (!(t in cols2)) { bad("JADVAL YOQOLDI: " t " (" before[t] " yozuv)"); continue }
      delete have; n = split(cols2[t], c, ","); for (j = 1; j <= n; j++) have[c[j]] = 1
      n = split(cols[t], c, ","); for (j = 1; j <= n; j++) if (!(c[j] in have)) bad("USTUN YOQOLDI: " t "." c[j])
      if (lost[t] > 0) bad("YOZUV YOQOLDI: " t " — " lost[t] " ta. ID:" sample[t])
      if (changed[t] > 0) {
        if (t in allowed) notes[++nn] = "Tasdiqlangan ozgarish: " t " — " changed[t] " ta yozuv"
        else bad("QIYMAT OZGARDI: " t " — " changed[t] " ta. ID:" csample[t])
      }
    }
    for (i = 1; i <= nf; i++) {
      if (!(fks[i] in fk2)) bad("TASHQI KALIT YOQOLDI: " fks[i])
      else if (fk2[fks[i]] + 0 > fk[fks[i]] + 0) bad("EGASIZ BOGLANISH: " fks[i] " " fk[fks[i]] " -> " fk2[fks[i]])
    }
    for (k in fk2) { nfk2++; if (!(k in fk) && fk2[k] + 0 > 0) bad("EGASIZ BOGLANISH (yangi kalit): " k " " fk2[k]) }

    print "== NATIJA: " (np ? "FARQ TOPILDI (" np ")" : "MALUMOT TOLIQ SAQLANGAN")
    for (i = 1; i <= np; i++) print "  ! " problems[i]
    for (i = 1; i <= nn; i++) print "  i " notes[i]
    print ""
    printf "%-34s %9s %9s %8s %8s %8s\n", "JADVAL", "OLDIN", "KEYIN", "YANGI", "YOQOLGAN", "OZGARGAN"
    tb = 0; ta = 0
    for (i = 1; i <= nt; i++) { t = order[i]; tb += before[t]; ta += after[t]
      if (before[t] + 0 > 0 || after[t] + 0 > 0) printf "%-34s %9d %9d %8d %8d %8d\n", t, before[t], after[t], added[t], lost[t], changed[t] }
    printf "%-34s %9d %9d\n", "JAMI (oldingi jadvallar)", tb, ta
    print ""; print "PUL SUMMALARI"
    for (i = 1; i <= ns; i++) { k = sums[i]; if (sum[k] + 0 != 0 || sum2[k] + 0 != 0) printf "%-44s %18s %18s %s\n", k, sum[k], (k in sum2 ? sum2[k] : "-"), (sum[k] == sum2[k] ? "=" : "FARQ") }
    print ""; print "STATUSLAR"
    for (i = 1; i <= ne; i++) { k = ens[i]; printf "%-60s %8d %8d %s\n", k, en[k], en2[k], (en[k] + 0 == en2[k] + 0 ? "=" : "FARQ") }
    for (k in fk) orphans += fk[k]; for (k in fk2) orphans2 += fk2[k]
    print ""; printf "TASHQI KALITLAR: %d -> %d, egasiz qatorlar: %d -> %d\n", nf, nfk2, orphans, orphans2
    for (t in cols2) if (!(t in cols)) print "Yangi jadval: " t
    exit (np ? 1 : 0)
  }
' "$BEFORE" "$AFTER" >"$RESULT"
RC=$?
set -e
[ "$RC" -le 1 ] || { echo "XATO: solishtirib bo'lmadi" >&2; exit 2; }
if [ -n "$REPORT" ]; then
  cp "$RESULT" "$REPORT"
  sed -n '1,/^$/p' "$RESULT"
  echo "To'liq hisobot: $REPORT"
else
  cat "$RESULT"
fi
exit "$RC"
