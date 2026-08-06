#!/usr/bin/env bash
#
# Phase-2 entry point: preflight + build the FILL SPEC for a role, then hand off to the drive.
#   ./apply-assist.sh --url <apply-url> [--packet <path>]
# This script does NOT drive the browser (that is an interactive agent action via the Playwright MCP,
# following apply-assist.md). It prepares everything and prints the spec + next steps.
set -euo pipefail
HOME_DIR="/Users/YOUR_USERNAME"; CO_DIR="$HOME_DIR/career-ops"
export PATH="$HOME_DIR/.local/bin:/usr/local/bin:/usr/bin:/bin"
cd "$CO_DIR"

URL=""; PACKET=""
while [ $# -gt 0 ]; do case "$1" in
  --url) URL="$2"; shift 2;; --packet) PACKET="$2"; shift 2;; *) echo "unknown arg: $1"; exit 2;; esac; done
[ -z "$URL" ] && { echo "usage: apply-assist.sh --url <apply-url> [--packet <path>]"; exit 2; }

mkdir -p output/fillspecs
SLUG=$(node -e 'const u=new URL(process.argv[1]); const p=u.pathname.replace(/\/(application)?\/?$/,"").split("/").filter(Boolean); console.log(((p[0]||"role")+"-"+(p[p.length-1]||"")).replace(/[^a-z0-9-]/gi,"").slice(0,40))' "$URL")
SPEC="output/fillspecs/$SLUG.md"

# build the fill spec (apply-prep enforces the LinkedIn/Indeed hands-off exit)
if [ -n "$PACKET" ]; then node apply-prep.mjs --url "$URL" --packet "$PACKET" > "$SPEC"
else node apply-prep.mjs --url "$URL" > "$SPEC"; fi

echo "fill spec -> $SPEC"
echo "----------------------------------------------------------------"
cat "$SPEC"
echo "----------------------------------------------------------------"
echo "NEXT: free the Playwright browser (close any other Chrome using its profile), then ask the agent to"
echo "run the drive per apply-assist.md. The agent fills the form + uploads the resume and STOPS before submit;"
echo "you review and click Submit yourself."
