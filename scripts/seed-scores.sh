#!/usr/bin/env bash
# Inserts N test scores through the public API, so you have data to back up and compare after a restore.
# Usage: scripts/seed-scores.sh [base-url] [count]
#   scripts/seed-scores.sh                      # http://localhost:8080, 5 scores
#   scripts/seed-scores.sh http://localhost:8080 20
set -euo pipefail

BASE_URL="${1:-http://localhost:8080}"
COUNT="${2:-5}"

for i in $(seq 1 "$COUNT"); do
  score=$(( (RANDOM % 4000) + 100 ))
  level=$(( (RANDOM % 5) + 1 ))
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/api/scores" \
    -H 'Content-Type: application/json' \
    -d "{\"name\":\"Seed$i\",\"score\":$score,\"level\":$level}")
  if [ "$code" != "201" ]; then
    echo "Seed$i: unexpected HTTP status $code" >&2
    exit 1
  fi
  echo "Seed$i: score=$score level=$level"
done
echo "Done. Totals:"
curl -s "$BASE_URL/api/stats"
echo
