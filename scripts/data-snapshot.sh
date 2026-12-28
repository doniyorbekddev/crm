#!/usr/bin/env bash
# =====================================================================
# Bazaning "barmoq izi": migratsiyadan oldin va keyin olinadi, scripts/data-compare.sh solishtiradi.
#
#   ./scripts/data-snapshot.sh oldin.tsv                       # joriy baza
#   ./scripts/data-snapshot.sh keyin.tsv --like oldin.tsv      # oldingi nusxadagi ustunlar bo'yicha
#   SNAPSHOT_DB=boshqa_baza ./scripts/data-snapshot.sh ...     # shu serverdagi boshqa baza (tiklangan nusxa)
#
# Baza FAQAT O'QILADI (READ ONLY tranzaksiya), hammasi bitta izchil suratdan olinadi.
# Faylda ism, telefon kabi qiymatlar yo'q — faqat ID, md5, sonlar, summalar va status nomlari.
#
# Qatorlar (TAB bilan):
#   C jadval ustunlar pk            tuzilma
#   T jadval soni                   qatorlar soni
#   H jadval id md5                 har bir yozuvning izi (oldin bor bo'lgan barcha ustunlar bo'yicha)
#   S jadval ustun summa            pul va boshqa numeric ustunlar yig'indisi
#   E jadval ustun qiymat soni      status (enum) taqsimoti
#   F kalit jadval asosiy yetim     tashqi kalit va egasiz qatorlar soni
#   Z OK                            fayl oxirigacha yozilgan
# =====================================================================
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-}"
LIKE=""
[ "${2:-}" = "--like" ] && LIKE="${3:-}"
[ -n "$OUT" ] || { echo "Ishlatish: $0 <fayl> [--like <oldingi fayl>]" >&2; exit 1; }
if [ "${2:-}" = "--like" ]; then
  [ -s "$LIKE" ] && [ "$(tail -n 1 "$LIKE")" = "Z	OK" ] || { echo "XATO: oldingi surat yo'q yoki to'liq emas: $LIKE" >&2; exit 1; }
fi
# shellcheck source=scripts/lib/env.sh
source "$SCRIPT_DIR/lib/env.sh"
# shellcheck source=scripts/lib/db.sh
source "$SCRIPT_DIR/lib/db.sh"
db_init
DATABASE="${SNAPSHOT_DB:-$DB_NAME}"

umask 077
SQL="$(mktemp -t crm-snap.XXXXXX)"
META="$(mktemp -t crm-snap.XXXXXX)"
trap 'rm -f "$SQL" "$META" "$OUT.partial"' EXIT

# --- 1. Tuzilma ---------------------------------------------------------
# _prisma_migrations — migratsiyaning o'z jurnali, u o'zgarishi kerak
db_psql "$DATABASE" -At -F '	' >"$META" <<'SQL'
SET default_transaction_read_only = on;
SELECT 'C', c.relname,
       string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum),
       coalesce((SELECT string_agg(quote_ident(k.attname), ',' ORDER BY array_position(i.indkey::int2[], k.attnum))
                   FROM pg_index i JOIN pg_attribute k ON k.attrelid = i.indrelid AND k.attnum = ANY (i.indkey)
                  WHERE i.indrelid = c.oid AND i.indisprimary), ''),
       coalesce(string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum) FILTER (WHERE a.atttypid = 'numeric'::regtype), ''),
       coalesce(string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum) FILTER (WHERE t.typtype = 'e'), '')
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
JOIN pg_type t ON t.oid = a.atttypid
WHERE c.relkind IN ('r', 'p') AND c.relname <> '_prisma_migrations'
GROUP BY c.oid, c.relname ORDER BY c.relname;
SELECT 'F', con.conname, quote_ident(ch.relname), quote_ident(pa.relname),
       (SELECT string_agg(format('c.%I IS NOT NULL', a.attname), ' AND ') FROM unnest(con.conkey) k(n) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n),
       (SELECT string_agg(format('p.%I = c.%I', pa2.attname, a.attname), ' AND ')
          FROM unnest(con.conkey, con.confkey) k(n, m)
          JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n
          JOIN pg_attribute pa2 ON pa2.attrelid = con.confrelid AND pa2.attnum = k.m)
FROM pg_constraint con
JOIN pg_class ch ON ch.oid = con.conrelid JOIN pg_class pa ON pa.oid = con.confrelid
JOIN pg_namespace n ON n.oid = con.connamespace AND n.nspname = 'public'
WHERE con.contype = 'f' ORDER BY con.conname;
SQL
grep -q '^C	' "$META" || { echo "XATO: '$DATABASE' bazasida jadval topilmadi" >&2; exit 1; }

# --- 2. O'lchov so'rovlari ----------------------------------------------
# --like berilsa: ustunlar oldingi suratdan, lekin faqat hozir ham borlari (yo'qolgani C qatorida ko'rinadi)
awk -F '\t' -v like="$LIKE" '
  function split_set(list, set,   parts, n, i) { delete set; n = split(list, parts, ","); for (i = 1; i <= n; i++) if (parts[i] != "") set[parts[i]] = 1 }
  function lit(s) { gsub(/\047/, "\047\047", s); return "\047" s "\047" }
  function qi(s) { gsub(/"/, "\"\"", s); return "\"" s "\"" }
  BEGIN {
    if (like != "") while ((getline line < like) > 0) { split(line, f, "\t"); if (f[1] == "C") { wanted[f[2]] = f[3]; known[f[2]] = 1; oldpk[f[2]] = f[4] } }
    print "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;"
    print "SET LOCAL TimeZone = \047UTC\047; SET LOCAL DateStyle = \047ISO\047; SET LOCAL extra_float_digits = 1;"
  }
  $1 == "C" {
    table = $2; cols = $3; pk = $4
    if (known[table]) {
      split_set($3, have); n = split(wanted[table], w, ","); cols = ""
      for (i = 1; i <= n; i++) if (w[i] in have) cols = cols (cols == "" ? "" : ",") w[i]
      if (oldpk[table] != "") pk = oldpk[table]
    }
    if (cols == "") next
    # Birlamchi kaliti yoq jadvalda yozuvning ozi kalit boladi
    key = pk == "" ? "md5(ROW(" cols ")::text)" : "concat_ws(\047|\047," pk ")"
    printf "SELECT \047T\047,%s,count(*) FROM %s;\n", lit(table), qi(table)
    printf "SELECT \047H\047,%s,%s,md5(ROW(%s)::text) FROM %s ORDER BY 3,4;\n", lit(table), key, cols, qi(table)
    split_set(cols, use)
    n = split($5, num, ","); for (i = 1; i <= n; i++) if (num[i] in use) printf "SELECT \047S\047,%s,%s,coalesce(sum(%s),0) FROM %s;\n", lit(table), lit(num[i]), num[i], qi(table)
    n = split($6, en, ","); for (i = 1; i <= n; i++) if (en[i] in use) printf "SELECT \047E\047,%s,%s,coalesce(%s::text,\047(yoq)\047),count(*) FROM %s GROUP BY 4 ORDER BY 4;\n", lit(table), lit(en[i]), en[i], qi(table)
  }
  $1 == "F" { printf "SELECT \047F\047,%s,%s,%s,count(*) FROM %s c WHERE %s AND NOT EXISTS (SELECT 1 FROM %s p WHERE %s);\n", lit($2), lit($3), lit($4), $3, $5, $4, $6 }
  END { print "SELECT \047Z\047,\047OK\047;"; print "COMMIT;" }
' "$META" >"$SQL"

# --- 3. Surat -----------------------------------------------------------
{ grep '^C	' "$META"; db_psql "$DATABASE" -qAt -F '	' <"$SQL"; } >"$OUT.partial"
[ "$(tail -n 1 "$OUT.partial")" = "Z	OK" ] || { echo "XATO: surat to'liq olinmadi" >&2; exit 1; }
mv "$OUT.partial" "$OUT"
echo "Surat: $OUT ($(grep -c '^T	' "$OUT") jadval, $(grep -c '^H	' "$OUT") yozuv)"
