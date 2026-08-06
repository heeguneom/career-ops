#!/usr/bin/env bash
#
# Parallel daily pipeline (nest-claude fan-out). Replaces the serial run-scan.sh flow with 3 phases:
#   Phase 1  DECIDE  : one child scans + triages + gates + picks the ~30-role queue, writes a JSON manifest.
#   Phase 2  FAN-OUT : N resume-builder children (one per role needing a resume) run in parallel, AND the
#                      outreach child runs concurrently. This is the wall-clock win.
#   Phase 3  ASSEMBLE: one child reads the manifest + built PDFs and writes the APPLY-TODAY note; publish.
#
# Manual: ~/career-ops/run-daily.sh   (this becomes the launchd target once validated)
#
set -euo pipefail

HOME_DIR="/Users/YOUR_USERNAME"
CO_DIR="$HOME_DIR/career-ops"
export PATH="$HOME_DIR/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
MODEL="claude-sonnet-5"                # judgment phases: decide / verify / assemble (need reasoning)
RESUME_MODEL="claude-haiku-4-5"        # mechanical phase: resume tailoring from a master (cheaper; fits Max 5x)
VAULT="/Users/YOUR_USERNAME/.claude/reports/gtm-job-scans"
BUILDER="$CO_DIR/resume/build-pdf.mjs"          # bundled renderer (in this repo)
RESUME_DIR="$CO_DIR/resume"                     # your master resumes live here (Candidate-Resume-<Archetype>.md)
APPLICATIONS_MD="/Users/YOUR_USERNAME/.claude/reports/sf-ai-gtm-marketing-job-search-2026/APPLICATIONS.md"
QUEUE_SIZE="${QUEUE_SIZE:-25}"       # UP TO this many (trimmed 50->25 to fit Max 5x; quality over quantity; env-overridable)
MAX_PARALLEL=8                        # concurrent resume-builder children (bumped for the larger cap)

STAMP="${RUN_STAMP:-$(date +%Y-%m-%d)}"    # override with RUN_STAMP=... for an ad-hoc same-day batch
LOG="$CO_DIR/logs/daily-$STAMP.log"
MANIFEST="$CO_DIR/output/queue-$STAMP.json"
cd "$CO_DIR"
caffeinate -i -w $$ &   # keep the Mac awake for the duration of this overnight run

# nest-claude spawn helper (env guard + stdin redirect are mandatory for safe nesting)
# CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: raise the nested child's background-task wait ceiling from the 600s
# default to 30min — the decide/verify/assemble children legitimately run long (fetch ~20 JDs, write manifest)
# and were being terminated mid-work at 600s, aborting the whole run with "no manifest produced".
# 3rd arg optionally overrides the model (resume builders use the cheaper RESUME_MODEL).
nest() { env -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=1800000 claude -p "$1" \
           --model "${3:-$MODEL}" --dangerously-skip-permissions --name "_nest:${2:-daily}" < /dev/null; }

log() { echo "[$(date +%H:%M:%S)] $*" | tee -a "$LOG"; }
log "=== parallel daily pipeline: $STAMP ==="

# ---------- PHASE 0: ENUMERATE LIVE ROLES FROM THE BOARD REGISTRY ----------
log "phase 0: refresh board registry + enumerate live roles (real URLs, no hallucination)"
CANDIDATES="$CO_DIR/output/candidates-$STAMP.json"
node "$CO_DIR/seed-boards.mjs" >> "$LOG" 2>&1 || log "seed-boards errored (continuing)"
node "$CO_DIR/meta-fetch.mjs" >> "$LOG" 2>&1 || log "meta-fetch errored (continuing)"   # headless Meta scrape -> output/meta-roles.json (read by enumerate's {ats:meta})
node "$CO_DIR/enumerate-boards.mjs" "$CO_DIR/config/boards.yml" "$CANDIDATES" "$STAMP" >> "$LOG" 2>&1 || log "enumerate errored (continuing)"
CANDS=$(node -e 'const c=require(process.argv[1]);console.log((c.candidates||[]).length)' "$CANDIDATES" 2>/dev/null || echo 0)
log "phase 0 done: $CANDS live in-scope candidates enumerated"

# ---------- PHASE 1: DECIDE (rank REAL candidates -> manifest, no resumes yet) ----------
log "phase 1: decide queue from real candidates -> manifest"
read -r -d '' P1 <<EOF || true
You are deciding your daily APPLY-TODAY queue from REAL, live roles already fetched from company board APIs.
EVERY url in yous file is confirmed live from a real posting API — you must NOT invent, guess, or
web-search for job URLs. Do NOT build resumes or write the note; ONLY produce the JSON manifest.

PRIMARY SOURCE: $CANDIDATES — JSON { candidates: [ {company, ats, title, location, url, comp, posted} ] }.
Also read: $APPLICATIONS_MD — but to save tokens, read ONLY these two sections (do NOT read the long
"Submitted applications" / dated-batch log below them): the "📞 Interviews scheduled" table (for company
exclusion + the LEARN-FROM-INTERVIEWS barometer) and the "🔵 Google application cap" section. You do NOT need
to read the full submitted-apps log for dedup — net-new dedup against everything ever applied/queued is handled
deterministically downstream (dedup-manifest.mjs) after you finish, so don't spend tokens re-deriving it.
Read data/profile.yml — this is the SEARCH SPEC; apply it literally, do NOT substitute your own assumptions:
  - target.secondary_roles / industries / seniority  -> which roles qualify
  - signal_boost.strong / moderate                    -> fit-score BONUSES (never hard gates)
  - location_preferences (keep / drop)                -> which locations to keep vs drop as relocation
  - compensation.minimum                              -> comp floor (apply only when comp is shown; keep if blank)
  - target.exclude_keywords / drop_if / soft_negatives-> hard drops and keep-but-caveat
  - search.* (optional block: large_company_quota, priority_pins, application_caps, learn_from_interviews) -> see below
Then read data/scan-history.md (dedup).

Steps:
  1. From candidates, DROP anything already applied or marked not-a-fit/dead in APPLICATIONS.md, and anything in
     scan-history. ALSO DROP every role whose company already appears in the "📞 Interviews scheduled" section
     of APPLICATIONS.md — if you already has an interview scheduled with a company, exclude that ENTIRE company
     (all of its roles) from today's queue.
     APPLICATION CAPS: if profile.yml search.application_caps lists a company, or $APPLICATIONS_MD notes a
     per-company cap (e.g. "N applications per rolling 30-day window"), honor it: count that company's submissions
     inside the window before $STAMP and queue at most the remaining slots, HIGHEST-FIT (🟢) only. Never burn a
     capped slot on a weak role; leave it empty unless there is a genuine strong fit.
     Also DROP: interns/new-grad, roles below your seniority band, and anything caught by target.exclude_keywords /
     drop_if / location_preferences (relocation) / the compensation.minimum floor (when comp is shown).
  2. Score fit. Titles alone are given, so for your top ~20 candidates you MAY fetch the role url to read the JD and
     confirm it matches target roles + the signal_boost terms. Apply signal_boost as a RANKING BONUS, never a gate.
     LEARN FROM INTERVIEWS (only when profile.yml search.learn_from_interviews is true): the "📞 Interviews
     scheduled" section of $APPLICATIONS_MD is REVEALED-PREFERENCE data — the roles that actually converted to
     interviews. You already DROP those companies (step 1); here you use them as a PATTERN to rank the rest. Read
     that section, infer which TITLE FAMILIES, COMPANY PROFILES, and ANGLES have been landing interviews, and BOOST
     (+1 to +2 fit) candidates that resemble them. Likewise infer ANTI-SIGNALS from roles the user has been passing
     on despite skill fit (e.g. a work-culture they keep declining) and demote/caveat those. This barometer is
     descriptive, not a hard gate.
  3. (SKIP unless trivially quick — do NOT do open-ended web research; a registry sweep is a separate job.) If you
     ALREADY know an obvious AI-company board slug not in the registry, you MAY append ONE line per company to
     config/boards-discovered.yml: "  - { ats: <ashby|greenhouse|lever>, slug: <slug> }" (create the file if missing).
     CRITICAL: NEVER modify, reorder, reformat, or read-then-rewrite config/boards.yml — it holds hand-tuned big-tech
     adapter entries (amazon/google/meta + workday host+site) that MUST stay byte-for-byte as-is; treat it as
     read-only. All additions are append-only to boards-discovered.yml. Do not web-search. Never add a fake slug.
  4. Pick the strongest roles that GENUINELY clear the bar, UP TO $QUEUE_SIZE. Quality over quantity — a role earns
     a slot only if it is a real 🟢/🟡 fit (right target family + location pass + comp at/over the floor or blank).
     SIGNAL IS A BONUS, NOT A GATE: a genuinely good role in one of your core target families MUST be queued even
     when its JD does NOT mention any signal_boost term at all — do not drop or deprioritize it merely for lacking
     the signal. Mark such roles fit 🟡 (🟢 for a clean match), signal "core (no signal needed)".
     LARGE-COMPANY QUOTA (optional): if profile.yml search.large_company_quota > 0, RESERVE that many queue slots
     for big/established-company roles that clear the title-family + location + comp bar even without a signal (set
     fit 🟡, signal "large-company"). If it is 0 or unset, skip this.
     PRIORITY PINS (optional): for each company in profile.yml search.priority_pins, if yous include live
     in-target roles from it, queue the best-fitting location-passing ones — up to search.priority_pin_slots each
     (default 3) — fit 🟡 (🟢 for a clean match), signal "priority-pin: <company>". Skip ones already applied /
     interviewing / dead. If priority_pins is empty or unset, skip this. Then WRITE $MANIFEST as JSON:
     { "date": "$STAMP",
       "queue": [ { "rank":1, "company":"...", "slug":"...", "role":"...", "url":"<real url from candidates>",
                    "fit":"🟢", "signal":"<short signal tag>", "location":"...", "comp":"...",
                    "archetype":"gtm_engineer|founding_gtm|revops|demand_gen",
                    "master_path":"$RESUME_DIR/Candidate-Resume-<Archetype>.md",
                    "existing_pdf": null, "strong_fit": true } ],
       "skipped_relocation": [ {"company":"...","role":"...","reason":"...","url":"..."} ],
       "surfaced": [ {"company":"...","role":"...","url":"..."} ] }
     Pick the archetype whose target family best matches the role, per profile.yml resume_assets.archetypes; set
     master_path to that archetype's master file in $RESUME_DIR. If a role fits none cleanly, use the closest
     archetype and note the tailoring direction.
     RESUME COST RULE (keeps runs cheap): ONLY 🟢 strong-fit roles get a freshly tailored resume — set
     existing_pdf=null so a builder tailors from master_path. For 🟡 stretch roles, DO NOT build fresh; set
     existing_pdf to that archetype's BASE PDF in $RESUME_DIR (the master filename with a .pdf extension) so it is
     reused as-is. If a better already-tailored PDF for that exact company already exists in $RESUME_DIR, prefer it.
     existing_pdf must be an absolute path in $RESUME_DIR.
     Output MUST be valid JSON at $MANIFEST (no markdown fences).
     EVERY url must come from $CANDIDATES. Do NOT submit anything.
EOF
nest "$P1" "decide" >> "$LOG" 2>&1

if [ ! -s "$MANIFEST" ]; then log "FATAL: no manifest produced; aborting"; exit 1; fi
COUNT=$(node -e 'const m=require(process.argv[1]);console.log((m.queue||[]).length)' "$MANIFEST" 2>/dev/null || echo 0)
log "phase 1 done: $COUNT roles in manifest"

# ---------- PHASE 1.5: VERIFY LIVENESS + BOARD-RESCUE ----------
# Every queued role's ATS job-id is checked live; dead postings are dropped. When a posting is dead but its
# company board still exists, the board's OTHER fitting roles are harvested and re-matched into the queue.
log "phase 1.5: verify liveness + rescue from live boards"
VERIFIED="$CO_DIR/output/verified-$STAMP.json"
node "$CO_DIR/verify-and-rescue.mjs" "$MANIFEST" "$VERIFIED" >> "$LOG" 2>&1 || log "verify step errored (continuing with unverified manifest)"
if [ -s "$VERIFIED" ]; then
  read -r -d '' P15 <<EOF || true
Rewrite your queue manifest to contain ONLY verified-live roles plus good-fit rescues.
Read $VERIFIED: keys "live" (queue rows confirmed live — KEEP ALL), "rescue" (other LIVE roles harvested from
boards whose queued posting died — {company, candidates:[{title,location,url}]}), "unverifiable" (non-API hosts).
Read data/profile.yml: target roles, signal_boost, location_preferences, compensation.minimum floor,
exclude rules, resume_assets (archetype -> master file).
Do:
  1. KEEP every "live" row as-is.
  2. From "rescue", select roles that FIT the user's target.secondary_roles AND pass the gates
     (location_preferences, compensation.minimum, target.exclude_keywords / drop_if). DROP interns and
     anything outside the target families or failing the gates. For each kept rescue, read its JD for
     comp/location, assign archetype + master_path from resume_assets, set existing_pdf=null and strong_fit=true for a clear 🟢.
  3. For "unverifiable": fetch each URL; if it 404s / is expired, DROP it; keep only confirmed-live ones.
  4. WRITE the merged verified queue back to $MANIFEST (same JSON shape: { date, queue[], skipped_relocation[],
     surfaced[] }), live + strong-signal first. EVERY queue row must now be a confirmed-live, gate-passing role,
     since this manifest drives resume-building next. Output valid JSON only. Do not submit anything.
EOF
  nest "$P15" "verify-rematch" >> "$LOG" 2>&1
  NEWCOUNT=$(node -e 'const m=require(process.argv[1]);console.log((m.queue||[]).length)' "$MANIFEST" 2>/dev/null || echo "$COUNT")
  log "phase 1.5 done: manifest now $NEWCOUNT verified roles (was $COUNT)"
fi

# ---------- PHASE 1.6: DETERMINISTIC DEDUP BACKSTOP (net-new only) ----------
# Drop any queued role already applied (APPLICATIONS.md / applied-urls.txt) OR surfaced on
# any prior day's queue manifest. Catches roles the phase-1.5 board-rescue re-introduced that
# you-level filter never saw. Renumbers ranks. This is what guarantees each day is net-new.
log "phase 1.6: dedup manifest vs applied + all prior queues (net-new guarantee)"
node "$CO_DIR/dedup-manifest.mjs" "$MANIFEST" "$STAMP" >> "$LOG" 2>&1 || log "dedup-manifest errored (continuing)"
DDCOUNT=$(node -e 'const m=require(process.argv[1]);console.log((m.queue||[]).length)' "$MANIFEST" 2>/dev/null || echo 0)
log "phase 1.6 done: manifest now $DDCOUNT net-new roles"

# ---------- PHASE 1.7: HARD QUEUE CAP (QUEUE_SIZE is a soft target to the LLM; enforce it deterministically) ----------
# The decide step treats "UP TO $QUEUE_SIZE" loosely (observed 35 when asked for fewer). Truncate to the top
# QUEUE_SIZE by rank so resume builds + packets + note length are all bounded predictably. Keeps cost in budget.
node -e '
  const fs=require("fs"), F=process.argv[1], CAP=+process.argv[2];
  const m=JSON.parse(fs.readFileSync(F,"utf8"));
  const q=(m.queue||[]).slice().sort((a,b)=>(a.rank||1e9)-(b.rank||1e9));
  if(q.length>CAP){ m.queue=q.slice(0,CAP); m.queue.forEach((r,i)=>r.rank=i+1);
    m.trimmed_over_cap=(q.length-CAP); fs.writeFileSync(F,JSON.stringify(m,null,2)); }
' "$MANIFEST" "$QUEUE_SIZE" 2>/dev/null || log "queue-cap step errored (continuing)"
CAPCOUNT=$(node -e 'const m=require(process.argv[1]);console.log((m.queue||[]).length)' "$MANIFEST" 2>/dev/null || echo 0)
log "phase 1.7 done: manifest capped to $CAPCOUNT (QUEUE_SIZE=$QUEUE_SIZE)"

# ---------- PHASE 2: FAN-OUT (parallel resume builders + concurrent outreach) ----------
log "phase 2: fan-out resumes (max $MAX_PARALLEL parallel) + outreach concurrently"

if [ -z "${SKIP_FANOUT:-}" ]; then
# 2a. Outreach is DISABLED by default (you isn't doing cold outreach; skipping also saves a Claude session).
# Re-enable by setting ENABLE_OUTREACH=1. TEST_MODE always skips it too.
if [ -n "${ENABLE_OUTREACH:-}" ] && [ -z "${TEST_MODE:-}" ]; then
  "$CO_DIR/run-outreach.sh" --manifest "$MANIFEST" >> "$LOG" 2>&1 &
  OUTREACH_PID=$!
else
  OUTREACH_PID=""; log "outreach disabled (set ENABLE_OUTREACH=1 to re-enable)"
fi

# 2b. Fan out one resume-builder child per role that needs a fresh resume, capped at MAX_PARALLEL.
RPIDS=()
ROWS=()   # bash 3.2 (macOS) has no mapfile — read rows one per line
while IFS= read -r line; do [ -n "$line" ] && ROWS+=("$line"); done < <(node -e '
  const m=require(process.argv[1]);
  for (const r of (m.queue||[])) {
    if (r.existing_pdf) continue;               // reuse -> no build needed
    process.stdout.write(JSON.stringify(r)+"\n");
  }' "$MANIFEST")

# bash 3.2 has no `wait -n`; poll the running-job count instead
throttle() { while [ "$(jobs -rp | wc -l | tr -d ' ')" -ge "$MAX_PARALLEL" ]; do sleep 2; done; }

for ROW in "${ROWS[@]}"; do
  throttle
  CO=$(node -e 'console.log(JSON.parse(process.argv[1]).company)' "$ROW")
  RO=$(node -e 'console.log(JSON.parse(process.argv[1]).role)' "$ROW")
  URL=$(node -e 'console.log(JSON.parse(process.argv[1]).url)' "$ROW")
  MP=$(node -e 'console.log(JSON.parse(process.argv[1]).master_path)' "$ROW")
  SLUG=$(echo "$CO" | tr -cd '[:alnum:]')
  read -r -d '' PC <<EOF || true
Build ONE tailored resume for you, then render it. Facts are fixed — invent nothing, never claim a tool
you lack (a tool not in your profile); re-angle honestly.
Role: $CO — $RO. JD: $URL. Master archetype to tailor FROM: $MP (read it).
Read the JD (fetch $URL; on 403/JS-block use WebSearch snippets, then role profile; note if not fetched).
Tailor like the existing hand-tailored resumes in $RESUME_DIR: re-angle headline, summary, the summary
sub-line, bullet emphasis/order, and Skills to this JD. Keep ALL real facts/metrics/employers/dates/contact.
Contact line PLAIN TEXT (builder renders only **bold**, not [text](url) links). Mirror the master structure.
Write to $CO_DIR/output/Candidate-Resume-$SLUG.md, then render one page:
  cd "$CO_DIR/output" && node "$BUILDER" "Candidate-Resume-$SLUG.md" compact
If it spills to 2 pages, trim least-relevant bullets and re-render. Do not submit anything.
EOF
  ( nest "$PC" "resume-$SLUG" "$RESUME_MODEL" >> "$CO_DIR/logs/daily-$STAMP-resume-$SLUG.log" 2>&1 ) &
  RPIDS+=($!)
  log "  spawned resume builder: $CO"
done

# wait for all resume builders
FAIL=0
for pid in "${RPIDS[@]}"; do wait "$pid" || FAIL=$((FAIL+1)); done
log "phase 2: resume builders done ($FAIL failures)"
[ -n "$OUTREACH_PID" ] && { wait "$OUTREACH_PID" 2>/dev/null || log "outreach child exited non-zero (non-fatal)"; }
log "phase 2: outreach done"
else
  log "phase 2: SKIPPED (SKIP_FANOUT set — no resumes or outreach built this run)"
fi

# ---------- PHASE 3: ASSEMBLE + PUBLISH ----------
log "phase 3: assemble APPLY-TODAY note"
read -r -d '' P3 <<EOF || true
Assemble your APPLY-TODAY note from the manifest and the resumes built this run.
Read $MANIFEST. For each queue row, the resume PDF is either its existing_pdf (reuse) or
$CO_DIR/output/Candidate-Resume-<slug>.pdf where slug = company with non-alphanumerics removed.
Copy every queued resume PDF into $VAULT/$STAMP-resumes/.
Write $VAULT/$STAMP-APPLY-TODAY.md with frontmatter (date: $STAMP / type: apply-queue /
tags: [job-search, gtm, apply]) and:
  # Apply Today — $STAMP
  one-line intro (N queued, SF/Remote only).
  ## Queue  (ranked table: | # | Company | Role | Fit | Signal | Location | Comp | Resume | Apply | Done |)
     Resume col links to $STAMP-resumes/<file>.pdf; Apply col = url; Done = "[ ]".
  ## Skipped — relocation required  (from manifest.skipped_relocation)
  ## Surfaced, not queued  (from manifest.surfaced)
  ## Notes  (any per-role caveats: below-floor comp, JD-not-fetched, reused-resume, etc.)
Do NOT submit anything. Do NOT edit $APPLICATIONS_MD.
EOF
nest "$P3" "assemble" >> "$LOG" 2>&1

if [ -f "$VAULT/$STAMP-APPLY-TODAY.md" ]; then
  mkdir -p "$VAULT/$STAMP-resumes"
  # copy ONLY this run's queued resumes — output/ accumulates every resume ever built, so a blanket
  # cp would bloat each day's folder (was copying ~73 files). Scope to the manifest; fall back if node errs.
  node -e '
    const m=require(process.argv[1]), fs=require("fs"), path=require("path");
    const src=process.argv[2], dst=process.argv[3];
    for (const r of (m.queue||[])) {
      const f = r.existing_pdf || path.join(src,"Candidate-Resume-"+String(r.company).replace(/[^A-Za-z0-9]/g,"")+".pdf");
      try { if (fs.existsSync(f)) fs.copyFileSync(f, path.join(dst, path.basename(f))); } catch(e){}
    }
  ' "$MANIFEST" "$CO_DIR/output" "$VAULT/$STAMP-resumes" 2>/dev/null \
    || cp "$CO_DIR"/output/*.pdf "$VAULT/$STAMP-resumes/" 2>/dev/null || true
  log "published -> $VAULT/$STAMP-APPLY-TODAY.md  (+ outreach: $VAULT/$STAMP-OUTREACH.md)"
else
  log "WARN: APPLY-TODAY note not produced; check $LOG"
fi

# ---------- PHASE 3.6: GROUNDED PACKETS (fit gate + drafted answers per GO role) ----------
log "phase 3.6: grounded application packets (assess-fit gate + draft-packet)"
"$CO_DIR/make-packets.sh" --manifest "$MANIFEST" --max 3 --limit 6 >> "$LOG" 2>&1 || log "make-packets errored (continuing)"

# ---------- PHASE 4: OVERNIGHT PRE-FILL (deterministic Playwright; leaves tabs OPEN, never submits) ----------
# Opens a browser tab per GO role, fills standard fields + resume + EEO + Bay-Area + grounded answers, and
# leaves everything for you to review + submit in the morning. Near-zero tokens (pure Playwright).
# Prefill tab cap: how many application tabs to open per run. Override with the PREFILL_CAP env var.
PREFILL_CAP="${PREFILL_CAP:-30}"
log "phase 4: pre-fill application tabs (cap $PREFILL_CAP, GO roles, Ashby/Greenhouse/Lever only)"
if [ -z "${TEST_MODE:-}" ]; then
  node "$CO_DIR/prefill.mjs" "$MANIFEST" --cap "$PREFILL_CAP" >> "$LOG" 2>&1 || log "prefill errored (continuing)"
else
  log "TEST_MODE: skipping browser prefill"
fi
log "phase 4 done: Chrome left running with pre-filled tabs; review notes -> output/prefill-notes-$STAMP.md"

log "=== done ==="
