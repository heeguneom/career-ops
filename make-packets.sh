#!/usr/bin/env bash
#
# Batch Phase-1 packets over a day's queue (or a URL list). Gates first (assess-fit) and only drafts a
# grounded packet for GO/REVIEW roles, skipping NO-GO. Runs draft-packet.sh per role with a small parallel cap.
#   ./make-packets.sh --manifest output/queue-2026-07-07-batch2.json   [--max 4]
#   ./make-packets.sh --urls urls.txt                                  [--max 4]
set -euo pipefail
HOME_DIR="/Users/YOUR_USERNAME"; CO_DIR="$HOME_DIR/career-ops"
export PATH="$HOME_DIR/.local/bin:/usr/local/bin:/usr/bin:/bin"
cd "$CO_DIR"

MANIFEST=""; URLS=""; MAX=4; LIMIT=0   # MAX = parallel workers; LIMIT = total roles to draft (0 = all)
while [ $# -gt 0 ]; do case "$1" in
  --manifest) MANIFEST="$2"; shift 2;; --urls) URLS="$2"; shift 2;; --max) MAX="$2"; shift 2;;
  --limit) LIMIT="$2"; shift 2;;
  *) echo "unknown arg: $1"; exit 2;; esac; done

# Build a list of "url<TAB>existing_pdf" rows
ROWS=$(mktemp)
if [ -n "$MANIFEST" ]; then
  node -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); for(const r of (m.queue||[])) console.log((r.url||"")+"\t"+(r.existing_pdf||""))' "$MANIFEST" > "$ROWS"
elif [ -n "$URLS" ]; then
  while IFS= read -r u; do [ -n "$u" ] && printf '%s\t\n' "$u"; done < "$URLS" > "$ROWS"
else echo "usage: make-packets.sh --manifest <queue.json> | --urls <file> [--max N]"; exit 2; fi

# Hard total cap: draft packets for only the top-LIMIT rows (manifest is rank-ordered, best first).
if [ "$LIMIT" -gt 0 ]; then head -n "$LIMIT" "$ROWS" > "$ROWS.tmp" && mv "$ROWS.tmp" "$ROWS"; fi
TOTAL=$(grep -c . "$ROWS" || echo 0)
echo "batch: $TOTAL roles (gate-first, drafting GO/REVIEW only; max $MAX parallel; limit $LIMIT)"
throttle() { while [ "$(jobs -rp | wc -l | tr -d ' ')" -ge "$MAX" ]; do sleep 1; done; }

i=0
while IFS=$'\t' read -r URL PDF; do
  [ -z "$URL" ] && continue
  i=$((i+1))
  throttle
  (
    # gate first (cheap) using the JD; skip NO-GO before spending a claude -p call
    JD=$(node fetch-jd.mjs "$URL" 2>/dev/null || echo '{}')
    ERR=$(node -e 'try{console.log(JSON.parse(process.argv[1]).error||"")}catch(e){console.log("parse")}' "$JD")
    if [ -n "$ERR" ]; then echo "[$i/$TOTAL] SKIP (JD fetch: $ERR) $URL"; exit 0; fi
    printf '%s' "$JD" > "/tmp/mp-$i.json"
    T=$(node -e 'console.log(require("/tmp/mp-'"$i"'.json").title||"")')
    C=$(node -e 'console.log(require("/tmp/mp-'"$i"'.json").comp||"")')
    L=$(node -e 'console.log(require("/tmp/mp-'"$i"'.json").location||"")')
    node -e 'process.stdout.write(require("/tmp/mp-'"$i"'.json").jd||"")' > "/tmp/mp-$i.jd"
    V=$(node assess-fit.mjs --jd "/tmp/mp-$i.jd" --title "$T" --comp "$C" --location "$L" --json | node -e 'console.log(JSON.parse(require("fs").readFileSync(0)).verdict)')
    rm -f "/tmp/mp-$i.json" "/tmp/mp-$i.jd"
    if [ "$V" = "NO-GO" ]; then echo "[$i/$TOTAL] NO-GO (skip) $T"; exit 0; fi
    echo "[$i/$TOTAL] $V drafting: $T"
    if [ -n "$PDF" ]; then ./draft-packet.sh --url "$URL" --resume "$PDF" >/dev/null 2>&1 || echo "  draft failed: $URL"
    else ./draft-packet.sh --url "$URL" >/dev/null 2>&1 || echo "  draft failed: $URL"; fi
  ) &
done < "$ROWS"
wait
rm -f "$ROWS"
echo "done. packets in output/packets/$(date +%Y-%m-%d)/"
