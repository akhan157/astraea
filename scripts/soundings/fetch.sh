#!/bin/bash
# usage: fetch.sh STATION "YYYY-MM-DD HH" ... ; writes raw/<stn>-<YYYYMMDDHH>.html
cd "$(dirname "$0")/../raw" || exit 1
stn=$1; shift
for dt in "$@"; do
  f="$stn-$(echo "$dt" | tr -d ' -').html"
  [ -s "$f" ] && grep -q "PRES   HGHT" "$f" && continue
  curl -sS -m 60 -A "sounding-fetch/1.0" -G "https://weather.uwyo.edu/wsgi/sounding" --data-urlencode "datetime=$dt:00:00" --data-urlencode "id=$stn" --data-urlencode "type=TEXT:LIST" -o "$f"
  grep -q "PRES   HGHT" "$f" && echo "ok $f" || echo "MISSING $f"
  sleep 2
done
