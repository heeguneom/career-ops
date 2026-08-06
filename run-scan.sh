#!/usr/bin/env bash
#
# Daily headless "Apply Queue" builder (serial). Config-driven; see data/profile.yml.
# Wide, signal-driven discovery -> a prioritized APPLY-TODAY list (~30 roles) with a tailored
# resume ready for each. Source of truth for what's done = the human tracker APPLICATIONS.md.
# Runs via launchd ~5am (com.candidate.career-ops-scan) or manually: ~/career-ops/run-scan.sh [--dry-run]
#
set -euo pipefail

# --- config ---
HOME_DIR="/Users/YOUR_USERNAME"
CO_DIR="$HOME_DIR/career-ops"
export PATH="$HOME_DIR/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
MODEL="claude-sonnet-5"
VAULT="/Users/YOUR_USERNAME/.claude/reports/gtm-job-scans"
BUILDER="$CO_DIR/resume/build-pdf.mjs"          # bundled renderer (in this repo)
RESUME_DIR="$CO_DIR/resume"                     # your master resumes live here (Candidate-Resume-<Archetype>.md)
APPLICATIONS_MD="/Users/YOUR_USERNAME/.claude/reports/sf-ai-gtm-marketing-job-search-2026/APPLICATIONS.md"
QUEUE_SIZE=30                                                             # daily apply-ready target

STAMP="$(date +%Y-%m-%d)"
LOG="$CO_DIR/logs/scan-$STAMP.log"
DRY_RUN=""
[ "${1:-}" = "--dry-run" ] && DRY_RUN=" (DRY RUN — this OVERRIDES steps 5-6: output the would-queue list as a table only. Do NOT build resumes, do NOT write/publish the note, do NOT touch scan-history.)"

cd "$CO_DIR"

read -r -d '' PROMPT <<EOF || true
You are building your daily "APPLY TODAY" queue, unattended.$DRY_RUN
Goal: ~$QUEUE_SIZE apply-ready roles today, each with a tailored resume, so you just review,
clicks apply, and applies. The aperture, target roles, and what counts as a strong "signal" are ALL
defined in data/profile.yml (target.secondary_roles, target.industries, signal_boost). Read them and
use them as the spec; do not assume any particular field or industry.

YOU ARE THE ONLY PROCESS DOING THIS. Any \`claude\` process you notice IS YOU. Do NOT check for or
abort over a "concurrent run"/"collision"; files in output/ or the vault are prior artifacts. Never
stop to ask a question — this is unattended. Finishing without the APPLY-TODAY note is a FAILURE.

SOURCE OF TRUTH (read fully, first): $APPLICATIONS_MD
  - Everything under any "Submitted" section = ALREADY APPLIED, exclude.
  - "Evaluated, not submitted (not a fit)", "Dead/ineligible", "Closed/not live" = permanent exclude.
  - "Not yet applied" items = your VETTED BACKLOG = PRIORITY-ONE for the queue.
Also read: data/profile.yml (target roles, signal_boost, location_preferences, compensation, exclude,
resume_assets, discovery), data/scan-history.md (dedupe).

STEPS:

1. BACKLOG FIRST. From APPLICATIONS.md "Not yet applied", take every role passing the gates below.
   For "verify-location" items, confirm US-eligibility (fetch/search); drop if non-US or dead.

2. WIDE DISCOVERY to reach ~$QUEUE_SIZE. Run MANY parallel search subagents across two axes:
   (a) WATCHLIST: scan enabled companies in config/portals.yml.
   (b) SIGNAL-DRIVEN MARKET DISCOVERY (this is how you find volume + net-new companies): WebSearch each
       domain in profile.discovery.ats_domains (and any extra job boards listed there), crossing your
       target.secondary_roles with your signal_boost.strong terms. Build the queries FROM profile.yml —
       do not hardcode a field. General shape (vary and run many):
         site:<ats_domain> ("<target role A>" OR "<target role B>" OR ...) (<signal term> OR <signal term> OR ...)
         "<a strong signal phrase>" (<a target role word>) jobs remote OR "<your metro>"
       Also pull any dedicated niche job boards the user listed under discovery in profile.yml.

   For every candidate: dedupe HARD vs APPLICATIONS.md (all applied/not-fit/dead) AND data/scan-history.md.
   GATES (apply strictly, ALL from data/profile.yml):
     - Location: apply profile.location_preferences — keep the locations under "keep", DROP the ones
       under "drop" as relocation (even at high comp). Honor the profile's note on Remote eligibility.
     - Comp: apply compensation.minimum as the floor; if comp is clearly below it, drop (unless fit+signal
       is exceptional, then keep and flag "below comp floor"). If comp not stated, keep.
     - AUTO-DROP hard excludes: target.exclude_keywords, plus anything matching target.drop_if.
     - SOFT-NEGATIVE (keep, cap fit ~6, add caveat — do NOT drop): anything matching target.soft_negatives.
   Log everything seen to data/scan-history.md.

3. SCORE with the SIGNAL BOOST from profile.yml. Base fit 0-10 vs the profile, THEN boost: a JD mentioning
   any signal_boost.strong term -> +2 to +3; any signal_boost.moderate term -> +1 (cap at 10). Signal is a
   ranking bonus, never a hard gate. Rank all candidates.

4. BUILD QUEUE (max $QUEUE_SIZE): backlog first, then highest-scored net-new. Prefer strong signal +
   SF/Remote. If you cannot find $QUEUE_SIZE that pass the gates, queue what you can and SAY SO in the
   note (do not pad with junk). Any strong candidates beyond the cap -> list under "Surfaced, not queued".

5. RESUME for EVERY queued role (pre-build all — parallelize with subagents):
   a. REUSE if a matching Candidate-Resume-<Company>.pdf already exists in $RESUME_DIR (fuzzy match ok)
      and is still on-target -> reuse it, record that path, skip generation.
   b. ELSE generate via the real pipeline: pick archetype from profile.yml resume_assets (gtm_engineer /
      founding_gtm / revops / demand_gen per the mapping there). Read the master .md + the JD (fetch;
      on 403/JS-block fall back to WebSearch snippets, then role profile; note "JD not fetched"). Tailor
      like the existing hand-tailored resumes: re-angle headline/summary/bullets/skills;
      keep ALL real facts/metrics/employers/dates/contact UNCHANGED; invent nothing; NEVER claim a tool
      you lack (a tool not in your profile) — re-angle honestly. Contact line PLAIN TEXT (builder renders only **bold**).
      Write output/Candidate-Resume-<Company>.md, then:
        cd "$CO_DIR/output" && node "$BUILDER" "Candidate-Resume-<Company>.md" compact
      (trim least-relevant bullets if it spills past one page).

6. PUBLISH $VAULT/$STAMP-APPLY-TODAY.md with frontmatter (date: $STAMP / type: apply-queue /
   tags: [job-search, gtm, apply]) and:
     # Apply Today — $STAMP
     one-line intro: N queued, how many from backlog vs net-new, note if supply < $QUEUE_SIZE.
     ## Queue  (ranked table)
       | # | Company | Role | Fit | Signal | Location | Comp | Resume | Apply | Done |
       - Signal column: short tag naming the matched signal, or "—".
       - Resume: link to the PDF (in $STAMP-resumes/ or the reused resume path). Apply: the job URL. Done: "[ ]".
     ## Surfaced, not queued  — strong extras beyond the cap (company/role/link), for tomorrow.
     ## Notes  — per-role caveats (soft-negatives, below-floor comp, JD-not-fetched, contract, etc.).
   Copy every queued resume PDF into $VAULT/$STAMP-resumes/.

HARD RULES: Do NOT submit any application. Do NOT send any email/message. Do NOT edit $APPLICATIONS_MD
(read-only). Everything stays for you to review and apply manually. Be efficient; parallelize.
EOF

echo "=== career-ops apply-queue run: $STAMP ===" | tee -a "$LOG"
echo "model=$MODEL queue_size=$QUEUE_SIZE dry_run='${DRY_RUN}'" | tee -a "$LOG"
echo "started: $(date)" | tee -a "$LOG"

env -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT claude -p "$PROMPT" \
  --model "$MODEL" \
  --dangerously-skip-permissions \
  < /dev/null \
  >> "$LOG" 2>&1

echo "finished: $(date)" | tee -a "$LOG"

if [ -n "$DRY_RUN" ]; then
  echo "dry run — nothing published" | tee -a "$LOG"
elif [ -f "$VAULT/$STAMP-APPLY-TODAY.md" ]; then
  mkdir -p "$VAULT/$STAMP-resumes"
  cp "$CO_DIR"/output/*.pdf "$VAULT/$STAMP-resumes/" 2>/dev/null || true
  echo "published -> $VAULT/$STAMP-APPLY-TODAY.md" | tee -a "$LOG"
  # --- draft warm outreach for today's strong-fit roles (non-fatal) ---
  echo "--- running outreach engine ---" | tee -a "$LOG"
  "$CO_DIR/run-outreach.sh" >> "$LOG" 2>&1 || echo "outreach step failed (non-fatal); see $LOG" | tee -a "$LOG"
else
  echo "WARN: apply-queue note not found; check $LOG" | tee -a "$LOG"
fi
