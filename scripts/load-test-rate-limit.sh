#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
ENDPOINT="${ENDPOINT:-${BASE_URL}/validate-address}"
REQUESTS="${REQUESTS:-120}"
CLIENT_ID="${CLIENT_ID:-load-rate-limit-client}"

echo "Running rate-limit load test against ${ENDPOINT}"
echo "Requests=${REQUESTS} | client_id=${CLIENT_ID}"

first_429_at=0
status_200=0
status_429=0
status_other=0

for i in $(seq 1 "${REQUESTS}"); do
  payload="{\"address\":\"${i} Main St, New York, NY 10001\"}"
  code=$(curl -sS -o /dev/null -w "%{http_code}" \
    -X POST "${ENDPOINT}" \
    -H "Content-Type: application/json" \
    -H "X-Client-Id: ${CLIENT_ID}" \
    -d "${payload}")

  echo "${i} -> ${code}"

  if [[ "${code}" == "200" ]]; then
    status_200=$((status_200 + 1))
    continue
  fi

  if [[ "${code}" == "429" ]]; then
    status_429=$((status_429 + 1))
    if [[ "${first_429_at}" == "0" ]]; then
      first_429_at="${i}"
    fi
    continue
  fi

  status_other=$((status_other + 1))
done

echo
echo "Rate-limit Summary"
echo "status_200=${status_200} status_429=${status_429} status_other=${status_other} first_429_at=${first_429_at}"

echo
echo "Inspecting 429 headers (single request):"
curl -i -X POST "${ENDPOINT}" \
  -H "Content-Type: application/json" \
  -H "X-Client-Id: ${CLIENT_ID}" \
  -d '{"address":"99999 Main St, New York, NY 10001"}'

if [[ "${status_429}" -eq 0 ]]; then
  echo
  echo "FAIL: no 429 responses observed"
  exit 1
fi

if [[ "${status_other}" -gt 0 ]]; then
  echo
  echo "FAIL: unexpected non-200/non-429 responses observed"
  exit 1
fi

echo
echo "PASS: rate limiter behavior observed"
