#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
ENDPOINT="${ENDPOINT:-${BASE_URL}/validate-address}"
ITERATIONS="${ITERATIONS:-100}"
P95_BUDGET_MS="${P95_BUDGET_MS:-1200}"
ERROR_BUDGET_PERCENT="${ERROR_BUDGET_PERCENT:-1}"

tmp_file="$(mktemp)"
trap 'rm -f "$tmp_file"' EXIT

success_count=0
error_count=0

echo "Running latency load test against ${ENDPOINT}"
echo "Iterations=${ITERATIONS} | p95_budget_ms=${P95_BUDGET_MS} | error_budget_percent=${ERROR_BUDGET_PERCENT}"

for i in $(seq 1 "${ITERATIONS}"); do
  payload="{\"address\":\"${i} Main St, New York, NY 10001\"}"
  result=$(curl -sS -o /dev/null -w "%{http_code} %{time_total}" \
    -X POST "${ENDPOINT}" \
    -H "Content-Type: application/json" \
    -H "X-Client-Id: load-latency-client" \
    -d "${payload}")

  http_code="$(echo "${result}" | awk '{print $1}')"
  time_total="$(echo "${result}" | awk '{print $2}')"
  latency_ms="$(awk "BEGIN {printf \"%.3f\", ${time_total} * 1000}")"
  echo "${latency_ms}" >> "${tmp_file}"

  if [[ "${http_code}" == "200" ]]; then
    success_count=$((success_count + 1))
  else
    error_count=$((error_count + 1))
  fi
done

sample_count="$(wc -l < "${tmp_file}" | tr -d ' ')"
sorted_file="$(mktemp)"
trap 'rm -f "$tmp_file" "$sorted_file"' EXIT
sort -n "${tmp_file}" > "${sorted_file}"

p95_index="$(awk "BEGIN {print int((${sample_count} * 0.95) + 0.9999)}")"
if [[ "${p95_index}" -lt 1 ]]; then
  p95_index=1
fi
p95_ms="$(awk -v idx="${p95_index}" 'NR==idx {print $1}' "${sorted_file}")"
avg_ms="$(awk '{sum+=$1} END {if (NR==0) print 0; else printf "%.3f", sum/NR}' "${sorted_file}")"
min_ms="$(awk 'NR==1 {print $1}' "${sorted_file}")"
max_ms="$(awk 'END {print $1}' "${sorted_file}")"
error_rate_percent="$(awk "BEGIN {printf \"%.3f\", (${error_count} / ${ITERATIONS}) * 100}")"

echo
echo "Latency Summary"
echo "success=${success_count} error=${error_count} samples=${sample_count}"
echo "min_ms=${min_ms} avg_ms=${avg_ms} p95_ms=${p95_ms} max_ms=${max_ms}"
echo "error_rate_percent=${error_rate_percent}"

p95_ok="$(awk "BEGIN {print (${p95_ms:-0} <= ${P95_BUDGET_MS}) ? 1 : 0}")"
error_ok="$(awk "BEGIN {print (${error_rate_percent} <= ${ERROR_BUDGET_PERCENT}) ? 1 : 0}")"

if [[ "${p95_ok}" == "1" && "${error_ok}" == "1" ]]; then
  echo "PASS: latency and error budgets met"
  exit 0
fi

echo "FAIL: budget violation detected"
exit 1
