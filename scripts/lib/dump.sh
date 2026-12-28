#!/usr/bin/env bash
# =====================================================================
# Nusxa (pg_dump SQL) bilan tiklangan bazani QATORMA-QATOR sanab solishtirish.
#   dump_rows <fayl.sql.gz>   — "jadval<TAB>qatorlar", nusxadagi COPY bloklaridan
#   ROW_COUNT_SQL             — xuddi shu ko'rinishda, tirik bazadan (psql -tA -F <TAB>)
# =====================================================================
dump_rows() {
  gunzip -c "$1" | LC_ALL=C awk '
    incopy && $0 == "\\." { printf "%s\t%d\n", name, rows; incopy = 0; next }
    incopy { rows++; next }
    /^COPY public\..* FROM stdin;$/ { name = $2; sub(/^public\./, "", name); gsub(/"/, "", name); rows = 0; incopy = 1 }
  ' | LC_ALL=C sort
}
# shellcheck disable=SC2034  # chaqiruvchi skriptlar ishlatadi
ROW_COUNT_SQL="SELECT tablename, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', tablename), false, true, '')))[1]::text FROM pg_tables WHERE schemaname = 'public'"
