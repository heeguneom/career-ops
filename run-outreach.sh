#!/usr/bin/env bash
#
# Warm-outreach engine. Finds the right person to reach and drafts a value-first LinkedIn note + email
# + a specific GTM teardown, so you land a warm touch. Drafts only — nothing is ever sent.
#
# Modes:
#   ~/career-ops/run-outreach.sh              # top strong-fit roles in TODAY's APPLY-TODAY queue (first-touch)
#   ~/career-ops/run-outreach.sh <company>    # just one company from today's queue
#   ~/career-ops/run-outreach.sh --submitted  # FOLLOW-UP outreach for every company in APPLICATIONS.md
#
set -euo pipefail

HOME_DIR="/Users/YOUR_USERNAME"
CO_DIR="$HOME_DIR/career-ops"
export PATH="$HOME_DIR/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
MODEL="claude-sonnet-5"
VAULT="/Users/YOUR_USERNAME/.claude/reports/gtm-job-scans"
APPLICATIONS_MD="/Users/YOUR_USERNAME/.claude/reports/sf-ai-gtm-marketing-job-search-2026/APPLICATIONS.md"
PORTFOLIO="https://github.com/candidateeom/gtm-engineering-portfolio"

STAMP="${RUN_STAMP:-$(date +%Y-%m-%d)}"    # honor RUN_STAMP for ad-hoc same-day batches
LOG="$CO_DIR/logs/outreach-$STAMP.log"
cd "$CO_DIR"

# --- mode handling ---
ARG="${1:-}"
if [ "$ARG" = "--manifest" ]; then
  MODE="manifest"; MANIFEST_PATH="${2:?manifest path required}"
  OUT_NOTE="$VAULT/$STAMP-OUTREACH.md"; MAX=10
  SOURCE_BLOCK="Read the JSON manifest at $MANIFEST_PATH. Take queue entries where strong_fit is true (else
fit is 🟢). Cap at the top $MAX. Each entry has: company, role, url, archetype, fit, signal, location, comp."
  ANGLE="ANGLE = first-touch (applying in parallel). Value-first intro; you are applying now, in parallel with the DM."
  INTRO="first-touch drafts, nothing sent"
elif [ "$ARG" = "--submitted" ]; then
  MODE="submitted"
  OUT_NOTE="$VAULT/$STAMP-OUTREACH-SUBMITTED.md"
  MAX=50
  SOURCE_BLOCK="Read $APPLICATIONS_MD. Take EVERY company under any \"Submitted\" section (Submitted
applications +). Dedupe to ONE outreach per COMPANY (if you applied
to several roles at one company, reach the one right person and reference your strongest-fit role there).
EXCLUDE anything marked closed/dead (e.g. Vercel ❌). Order: 🟢 first, then 🟡, then 🔴."
  ANGLE="ANGLE = WARM FOLLOW-UP. you ALREADY APPLIED to each of these. The message should briefly
note that you applied for <role>, then lead with value (the specific teardown) and a low-pressure nudge
to connect — a warm follow-up that adds something, NOT a cold first intro and NOT a status-check ('just
following up'). Reference the 'Next action' note in APPLICATIONS.md for that company if present."
  INTRO="follow-up drafts for roles already applied to"
elif [ -n "$ARG" ]; then
  MODE="single"; ONLY="$ARG"
  OUT_NOTE="$VAULT/$STAMP-OUTREACH.md"; MAX=8
  SOURCE_BLOCK="Read today's queue note $VAULT/$STAMP-APPLY-TODAY.md. ONLY draft for the queued role at company: \"$ONLY\"."
  ANGLE="ANGLE = first-touch (applying in parallel). Value-first intro; you are applying now."
  INTRO="1 draft, nothing sent"
else
  MODE="queue"
  OUT_NOTE="$VAULT/$STAMP-OUTREACH.md"; MAX=8
  SOURCE_BLOCK="Read today's queue note $VAULT/$STAMP-APPLY-TODAY.md. Take the strong-fit (🟢) roles
from the ## Queue table (add 🟡 only if 🟢 count < 3). Cap at the top $MAX by fit/signal."
  ANGLE="ANGLE = first-touch (applying in parallel). Value-first intro; you are applying now, in parallel with the DM."
  INTRO="first-touch drafts, nothing sent"
fi

read -r -d '' PROMPT <<EOF || true
You are drafting warm outreach for your job search, unattended. DRAFTS ONLY — never send anything.

SOURCE: $SOURCE_BLOCK
$ANGLE

For EACH selected company/role (cap $MAX), do:

1. RESEARCH the company's GTM briefly (site, positioning, recent launches/content, ads/SEO-GEO
   footprint — use the Semrush MCP if useful). Form ONE specific, credible observation only someone
   who looked would make. No generic flattery.

2. FIND THE RIGHT PERSON:
   - Founding / first-GTM-hire roles -> founder/CEO (or the cofounder who owns GTM).
   - Otherwise -> the hiring manager / function lead: VP or Head of Growth, GTM, GTM Eng, Marketing,
     or RevOps.
   - Use Apollo MCP: search_people by company + those titles, THEN enrich_person on the match to REVEAL
     the work email. Use Crustdata (enrich_person_by_linkedin, get_person_linkedin_posts) for the
     LinkedIn profile + a recent-post personalization hook. If a tool is unavailable/empty, fall back to
     WebSearch to find the person + LinkedIn URL and tag "(verify contact)".
   - ALWAYS give a directly-clickable LinkedIn URL (primary channel). Include the work email if revealed;
     else write "email not found — reach via LinkedIn". Never leave the contact blank.

3. DRAFT in the user's voice, grounded in profile.yml (narrative.headline / story / superpowers) and the
   proof_points — lead with their strongest, most relevant proof. Structure = hook + proof + proposal.
   Match the user's style preferences. Portfolio: $PORTFOLIO
   a. LinkedIn note — UNDER 300 characters. Specific hook, one proof point, soft ask.
   b. Email / InMail — 4-7 sentences with a Subject line. Open with the specific observation, name one
      relevant thing they built/did, offer a concrete value-first idea, link the portfolio, low-pressure close.
   c. Teardown — 2-3 sentences: the observation + what they'd concretely do in the first 30 days.

PUBLISH to $OUT_NOTE with frontmatter (date: $STAMP / type: outreach / tags: [job-search, outreach]) and:
  # Outreach — $STAMP
  one-line intro ($INTRO).
  ## <Company> — <Role>
  **Reach:** <Name>, <Title> · [LinkedIn](url) · <email or "email not found — reach via LinkedIn"> — why this person
  **GTM teardown:** ...
  **LinkedIn note (<300 chars):** ...
  **Email / InMail:** (Subject: ...) ...
  ---
If you cannot identify a person, still write the section with teardown + drafts addressed to the team and
tag "(contact TBD — search LinkedIn for <title> at <company>)". Process companies in priority order so the
most valuable ones are done first even if you run long.

HARD RULES: Never send, connect, email, or message. Do not edit the queue note or APPLICATIONS.md.
Output is drafts for you to review, personalize, and send yourself.
EOF

echo "=== outreach run: $STAMP (mode=$MODE) ===" | tee -a "$LOG"
echo "started: $(date)" | tee -a "$LOG"

env -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT claude -p "$PROMPT" \
  --model "$MODEL" --dangerously-skip-permissions < /dev/null >> "$LOG" 2>&1

echo "finished: $(date)" | tee -a "$LOG"
if [ -f "$OUT_NOTE" ]; then
  echo "published -> $OUT_NOTE" | tee -a "$LOG"
else
  echo "WARN: outreach note not found ($OUT_NOTE); check $LOG" | tee -a "$LOG"
fi
