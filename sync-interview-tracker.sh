#!/usr/bin/env bash
#
# Daily interview-state reconciliation: cross-references Gmail + Google Calendar
# against APPLICATIONS.md's "Interviews scheduled" table (the human tracker) and
# corrects it directly — rejections, stage advances, confirmed dates, silence flags,
# and newly-surfaced companies that appear on the calendar/inbox but aren't tracked yet.
#
# Gmail/Calendar are the ground truth; the tracker is often stale because you
# updates it manually and infrequently. This does NOT apply to jobs, draft outreach,
# or touch anything outside the "Interviews scheduled" table.
#
# Runs via launchd weekdays 04:00 local (com.candidate.interview-tracker-sync) or manually:
#   ~/career-ops/sync-interview-tracker.sh          (live — edits APPLICATIONS.md)
#   ~/career-ops/sync-interview-tracker.sh --dry-run (preview only, no edits)
#
set -euo pipefail

HOME_DIR="/Users/YOUR_USERNAME"
CO_DIR="$HOME_DIR/career-ops"
export PATH="$HOME_DIR/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
MODEL="claude-sonnet-5"
APPLICATIONS_MD="/Users/YOUR_USERNAME/.claude/reports/sf-ai-gtm-marketing-job-search-2026/APPLICATIONS.md"

STAMP="$(date +%Y-%m-%d)"
LOG="$CO_DIR/logs/tracker-sync-$STAMP.log"
CHANGELOG="$CO_DIR/logs/tracker-sync-$STAMP-changes.md"
DRY_RUN=""
[ "${1:-}" = "--dry-run" ] && DRY_RUN=" (DRY RUN — describe every correction you would make as a table. Do NOT call Edit/Write on APPLICATIONS.md.)"

cd "$CO_DIR"

read -r -d '' PROMPT <<EOF || true
You are reconciling your job-interview tracker against Gmail + Google Calendar, unattended.$DRY_RUN
Today's date: $STAMP.

TRACKER (source you correct): $APPLICATIONS_MD — specifically the "## 📞 Interviews scheduled"
section near the top of the file (a markdown table). Do not touch any other section of this file.

GOAL: the tracker drifts out of date because you updates it by hand. Gmail and Calendar are
ground truth. Find every delta and correct the tracker directly using native Edit (this file is
NOT an Open Knowledge-managed doc, plain Read/Edit is correct here).

METHOD (mirror this exactly):

1. Read the current "Interviews scheduled" table. Build a list of active companies (skip any
   already marked rejected/closed/passed).

2. For EACH active company, search Gmail (mcp__claude_ai_Gmail__search_threads,
   view: THREAD_VIEW_MINIMAL, pageSize 10) with a query like:
   "<Company>" AND (interview OR round OR schedule OR reject OR "next steps" OR offer OR unfortunately)
   Use a quoted or disambiguated company query if the name is a common word (e.g. "Dust" needs
   "dust.tt" or similar) to avoid false positives.

3. Pull Google Calendar events for roughly the next 14 days
   (mcp__claude_ai_Google_Calendar__list_events, startTime=now, endTime=+14d, orderBy startTime,
   pageSize 50) to catch confirmed/rescheduled interviews AND any company that shows up on the
   calendar but is NOT in the tracker at all — this is how untracked interviews get caught.

4. Cross-reference every finding against today's date ($STAMP) and correct the table:
   - REJECTION found (email says not moving forward / decided on other candidates) -> mark
     "❌ **Rejected <date>**" + a short quoted reason if the email gives one.
   - STAGE ADVANCE found (moved to next round, hiring-manager round, expert interview, etc.) ->
     bold the new stage + confirmed date/time + interviewer name if known.
   - INTERVIEW HELD with no follow-up email/calendar activity in >= 3 days since -> flag as
     "Interview held <date> — silent N days, no update since" so you knows to follow up.
   - NEW COMPANY found on Calendar/Gmail that has no row in the tracker -> add a new row,
     mark the Fit/Company-Stage/Employees/Work-Hours columns "_(unresearched)_", and note in Prep
     status that it needs a research/fit pass before the interview date.
   - NOTHING CHANGED for a company -> leave its row untouched. Do not rewrite rows with no delta.

5. Update ONLY the section's "as of <date>" heading and the stat-line/table immediately below it
   (total historical / active / rejected / withdrawn counts, and the stage-breakdown table: 1st
   round / 2nd round / 3rd round / stalled / rejected / withdrawn, with company names per stage).
   This must stay pure counts and a company-list table — NO narrative prose, no paragraph
   summarizing what changed today. you explicitly asked for this to be numbers-only; the
   per-company narrative detail belongs in each row's own cells, not in the header. Recompute the
   counts from the corrected table so they stay accurate; do not add a sentence explaining the
   reconciliation.

RULES:
- Never invent information. Every correction must trace to an actual email or calendar event you
  read. If you're not sure, leave the row alone rather than guess.
- Do not draft or send any email, do not RSVP or modify any calendar event, do not touch the
  Google Ads / HubSpot / Apollo / Outreach data — Gmail (read) + Calendar (read) + this one file
  (write) only.
- Never stop to ask a question — this is unattended. If something is ambiguous, make the
  conservative choice (flag it in Prep status rather than mark a hard status change) and move on.
- Finishing without touching $APPLICATIONS_MD at all is only correct if there were truly zero
  deltas across every active company AND the calendar sweep — that should be rare, note it in the
  changelog if so.

FINALLY: write a short (10-20 line) human-readable changelog of exactly what you changed today —
one bullet per company touched, old status -> new status — to: $CO_DIR/logs/tracker-sync-$STAMP-changes.md
This is the file you actually reads each morning; keep it terse and skimmable.
EOF

log() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$LOG"; }
log "=== interview tracker sync: $STAMP ==="

env -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=1800000 \
  claude -p "$PROMPT" --model "$MODEL" --dangerously-skip-permissions \
  --name "_nest:tracker-sync" < /dev/null >> "$LOG" 2>&1

log "=== done. changelog: $CHANGELOG ==="
