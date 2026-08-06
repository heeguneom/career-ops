#!/usr/bin/env bash
# Mark a job as applied so it never resurfaces in the daily queue (deterministic job-id dedup).
# Usage: ~/career-ops/applied.sh <job-url> [more urls...]
# (Or just keep moving rows to "Submitted" in APPLICATIONS.md — that's auto-harvested too.)
set -euo pipefail
F="/Users/YOUR_USERNAME/career-ops/data/applied-urls.txt"
[ $# -eq 0 ] && { echo "usage: applied.sh <job-url> [more...]"; exit 1; }
for u in "$@"; do echo "$u" >> "$F"; echo "  marked applied: $u"; done
echo "recorded $# URL(s). They'll be dropped from tomorrow's candidate pool."
