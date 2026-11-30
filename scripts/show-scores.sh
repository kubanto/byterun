#!/usr/bin/env bash
# Prints the top 10 and the totals. Use it before a backup and after a restore, then compare.
# Usage: scripts/show-scores.sh [base-url]
set -euo pipefail

BASE_URL="${1:-http://localhost:8080}"

echo "Stats:"
curl -s "$BASE_URL/api/stats"
echo
echo "Top 10:"
curl -s "$BASE_URL/api/scores"
echo
