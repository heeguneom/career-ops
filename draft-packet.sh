#!/usr/bin/env bash
#
# Phase-1 auto-assist: build a grounded APPLICATION PACKET for one role.
#   ./draft-packet.sh --url <apply-url> [--questions <file>] [--resume <path>]
#
# Pipeline: fetch JD (ATS read API) -> deterministic fit gate (assess-fit.mjs) ->
#   claude -p produces an LLM fit judgment + grounded answers (from data/profile-truth.json ONLY).
# Output: output/packets/<date>/<slug>.md  (never submits anything).
set -euo pipefail
HOME_DIR="/Users/YOUR_USERNAME"; CO_DIR="$HOME_DIR/career-ops"
export PATH="$HOME_DIR/.local/bin:/usr/local/bin:/usr/bin:/bin"
MODEL="claude-sonnet-5"
cd "$CO_DIR"

URL=""; QFILE=""; RESUME=""
while [ $# -gt 0 ]; do case "$1" in
  --url) URL="$2"; shift 2;; --questions) QFILE="$2"; shift 2;; --resume) RESUME="$2"; shift 2;;
  *) echo "unknown arg: $1"; exit 2;; esac; done
[ -z "$URL" ] && { echo "usage: draft-packet.sh --url <apply-url> [--questions <file>] [--resume <path>]"; exit 2; }

nest() { env -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT claude -p "$1" --model "$MODEL" --dangerously-skip-permissions < /dev/null; }

STAMP="$(date +%Y-%m-%d)"; OUTDIR="$CO_DIR/output/packets/$STAMP"; mkdir -p "$OUTDIR"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# 1) fetch JD
echo "fetching JD..."
node fetch-jd.mjs "$URL" > "$TMP/jd.json" || { echo "JD fetch failed: $(cat "$TMP/jd.json")"; exit 1; }
node -e 'const j=require(process.argv[1]); if(j.error){console.error("JD error:",j.error);process.exit(1)} process.stdout.write(j.jd||"")' "$TMP/jd.json" > "$TMP/jd.txt"
COMPANY=$(node -e 'console.log(require(process.argv[1]).company||"")' "$TMP/jd.json")
SLUG=$(node -e 'const j=require(process.argv[1]); const id=(j.url||"").split("?")[0].replace(/\/(application)?\/?$/,"").split("/").pop().replace(/[^a-z0-9]/gi,"").slice(0,8); console.log(((j.slug||"role").replace(/[^a-z0-9]/gi,""))+"-"+id)' "$TMP/jd.json")
TITLE=$(node -e 'console.log(require(process.argv[1]).title||"")' "$TMP/jd.json")
COMP=$(node -e 'console.log(require(process.argv[1]).comp||"")' "$TMP/jd.json")
LOCATION=$(node -e 'console.log(require(process.argv[1]).location||"")' "$TMP/jd.json")
echo "  $COMPANY — $TITLE ($LOCATION, ${COMP:-comp n/d})"

# auto-locate the tailored resume PDF if one wasn't passed
if [ -z "$RESUME" ]; then RESUME=$(node find-resume.mjs "$COMPANY" 2>/dev/null || echo ""); fi
[ -n "$RESUME" ] && echo "  resume: $RESUME" || echo "  resume: (none found — will flag NEEDS_HUMAN)"

# 2) deterministic gate
GATE=$(node assess-fit.mjs --jd "$TMP/jd.txt" --title "$TITLE" --comp "$COMP" --location "$LOCATION" --json)
echo "$GATE" > "$TMP/gate.json"
echo "  gate verdict: $(node -e 'console.log(require(process.argv[1]).verdict)' "$TMP/gate.json")"

# 3) questions (from file, one per line; else defaults)
if [ -n "$QFILE" ] && [ -f "$QFILE" ]; then cp "$QFILE" "$TMP/q.txt"; else printf '%s\n' \
  "Why are you interested in working at ${COMPANY}?" \
  "Describe a project you're proud of." \
  "How are you using AI in your current role?" \
  "How many years of relevant experience do you have?" > "$TMP/q.txt"; fi

# 4) build the prompt (static instructions via quoted heredoc; dynamic data via cat/printf) then call claude -p
{
  cat <<'HDR'
You are drafting a job APPLICATION PACKET for you. Output ONLY the markdown packet (no preamble, no code fences).

HARD RULES (truthfulness):
- Every factual claim MUST trace to the PROFILE JSON below. Do NOT invent metrics, employers, dates, titles, tools, or skills.
- Do NOT do date arithmetic; years-of-experience values are in the profile (years_experience, and per-skill "years").
- If a question needs a fact not in the profile, answer literally: NEEDS_HUMAN - <the specific missing fact>. Never guess.
- Company-specific facts (products, funding, customers) are ONLY what appears in the JOB DESCRIPTION or the question text. Do not invent company facts.
- No em dashes. Plain, first-person, professional. Respect any length limit stated in a question.

Produce EXACTLY this markdown structure:

# Application Packet - <Company>: <Title>

## Fit summary
- Deterministic gate: <verdict> with coverage percentage and any knockouts/flags (from the gate JSON).
- LLM fit judgment: score each dimension 1 to 5 with a one-line reason, then a composite out of 100 and GO/REVIEW/NO-GO:
  - Must-have requirements met
  - Seniority / scope match
  - Domain / industry relevance
  - Title-family match
  - Evidence strength
  - Composite: NN/100 - VERDICT
- Honest gaps to expect: pull from profile.positioning.honest_gaps and the gate missing hard skills, only those relevant to THIS role.

## Standard fields
List these from the profile (use profile.identity and profile.standard_answers): Name, Email, Phone, Location, Portfolio, LinkedIn, Work authorization, US citizen/status, Sponsorship required, Willing to relocate, Salary expectation, Notice period, Security clearance. For Salary expectation follow the profile's rule (use the job posting's stated range; if none, the profile's fallback). Mark anything genuinely not in the profile as NEEDS_HUMAN.

## Answers
For EACH question: the question as a bold header, then the answer, then on its own line a bracketed sources note listing the profile fields used (for example: sources: metrics 7-channel attribution; employment <your-company>). If unanswerable: NEEDS_HUMAN - <missing fact>.

## Resume
State the resume path provided below.

===== PROFILE (ground truth - quote/derive from this and nothing else) =====
HDR
  cat "$CO_DIR/data/profile-truth.json"
  printf '\n\n===== JOB =====\n%s - %s (%s, %s)\n\nJOB DESCRIPTION:\n' "$COMPANY" "$TITLE" "$LOCATION" "${COMP:-comp not disclosed}"
  cat "$TMP/jd.txt"
  printf '\n\n===== DETERMINISTIC GATE (incorporate, do not recompute) =====\n%s\n' "$GATE"
  printf '\n===== QUESTIONS TO ANSWER =====\n'; cat "$TMP/q.txt"
  printf '\n===== RESUME PATH =====\n%s\n' "${RESUME:-NEEDS_HUMAN - no tailored resume PDF found for this company}"
} > "$TMP/prompt.txt"

echo "drafting packet (claude -p)..."
nest "$(cat "$TMP/prompt.txt")" > "$OUTDIR/$SLUG.md" || { echo "draft failed"; exit 1; }
echo "packet -> $OUTDIR/$SLUG.md"
