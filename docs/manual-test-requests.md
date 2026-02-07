# Manual API Test Requests

Use these curl commands for quick local verification against port `3000`.

## Health + Swagger

```bash
curl -s "http://localhost:3000/health" | jq
curl -I "http://localhost:3000/api-docs"
```

## Internal Metrics Snapshot

```bash
curl -s "http://localhost:3000/internal/metrics" | jq
```

## Valid Address

```bash
curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" \
  -d '{"address":"1600 Amphitheatre Parkway, Mountain View, CA 94043"}' | jq
```

## Corrected Address (Typo)

```bash
curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" \
  -d '{"address":"1600 Amphithetre Pkwy, Mountain View, CA 94043"}' | jq
```

## Partial Address (Likely Unverifiable or Corrected with Warnings)

```bash
curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" \
  -d '{"address":"350 5th Ave, New York"}' | jq
```

## Clearly Invalid / Non-Existent

```bash
curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" \
  -d '{"address":"99999999 Nowhere Road, Faketown, CA 99999"}' | jq
```

## Apartment / Unit Case

```bash
curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" \
  -d '{"address":"1 Infinite Loop Apt 4B, Cupertino, CA 95014"}' | jq
```

## Cache Hit Check (Same Request Twice)

```bash
REQ='{"address":"1600 Amphitheatre Pkwy, Mountain View, CA 94043"}'

curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" -d "$REQ" | jq '.cache'

curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" -d "$REQ" | jq '.cache'
```

Expected: first call `hit: false`, second call `hit: true`.

## Idempotency Replay Check

Important:
- Use double quotes for header interpolation (`$KEY`).
- Use a new address (or clear Redis cache) so the first call is not already served from address cache.

```bash
KEY="demo-idem-001"
REQ='{"address":"77 Broadway, New York, NY 10010"}'

curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" \
  -H "X-Client-Id: demo-client" \
  -H "Idempotency-Key: $KEY" \
  -d "$REQ" | jq '.warnings,.cache'

curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" \
  -H "X-Client-Id: demo-client" \
  -H "Idempotency-Key: $KEY" \
  -d "$REQ" | jq '.warnings,.cache'
```

Expected second response warning includes `"Idempotency replay"`.

## Rate Limiting Trigger

Use unique addresses to avoid cache short-circuiting:

```bash
for i in $(seq 1 120); do
  code=$(curl -s -o /dev/null -w "%{http_code}" \
    -X POST "http://localhost:3000/validate-address" \
    -H "Content-Type: application/json" \
    -H "X-Client-Id: rl-client-1" \
    -d "{\"address\":\"$i Main St, New York, NY 10001\"}")
  echo "$i -> $code"
done
```

Inspect 429 headers:

```bash
curl -i -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" \
  -H "X-Client-Id: rl-client-1" \
  -d '{"address":"999 Main St, New York, NY 10001"}'
```

## Census-Only Mode Check

When running with `ADDRESS_PROVIDER=census`:

```bash
curl -s -X POST "http://localhost:3000/validate-address" \
  -H "Content-Type: application/json" \
  -d '{"address":"1600 Amphitheatre Pkwy, Mountain View, CA 94043"}' | jq '.source,.status,.warnings'
```

Expected:
- `source` is `"CENSUS"`.
- warning contains `"Census match is not USPS deliverability verification."`
