# ONBOARDING — agent-guided setup

**This file is written for an AI coding agent (Claude Code, Codex, etc.).** If a human hands you this repo and asks to "set it up," "configure it," "get it running," or "onboard me," follow this runbook: interview the user, then write their config. Work in phases, ask in small batches (use your interactive question UI if you have one), confirm before writing files, and never dump every question at once.

**Hard rule you must preserve:** this system is draft/queue-only. It builds a review queue and pre-fills forms; it NEVER submits an application or sends a message. Do not add auto-submit.

---

## Phase 0 — Prereqs (do this first, silently, then report)
1. Check `node --version` exists. If not, tell them to install Node and stop.
2. Check the `claude` (or `codex`) CLI is on PATH. The judgment/resume/packet steps fan out nested agent sessions; without a CLI, only the pure-node scraping/dedup/prefill pieces run. Note which they have.
3. Run `npm install`.
4. `cp data/profile.example.yml data/profile.yml` if it does not exist yet. All answers below get written here.

Report what's present/missing, then start the interview.

---

## Phase 1 — The interview

Ask these in themed batches. Provide the defaults shown so the user can just accept them. Map every answer to the `data/profile.yml` field named in `[brackets]`.

**Fastest path first — offer this before asking the granular questions:**
> "Do you have a current resume (paste it, or point me at a file/URL)? If so, I'll extract your identity, work history, skills, and proof points from it and pre-fill most of this, then just confirm the job-search preferences with you."

If they share a resume, extract into `[name, email, linkedin_url, portfolio_url, location, skills, work_history, education, proof_points, narrative.headline/story]` and CONFIRM each block with them rather than asking cold.

**Batch A — Identity** → `[name, email, phone, linkedin_url, portfolio_url, location, work_preference]`

**Batch B — Where will you work?** → `[location_preferences]`
- Which metro/city is home? Are you open to Remote-US? Will you relocate (usually no)? Any locations to hard-drop?

**Batch C — What roles are you targeting?** → `[target.primary_role, target.secondary_roles, target.industries, target.seniority]`
- Primary title, plus every adjacent title family you'd take (the wider the aperture, the more the queue finds). Industries. Seniority band.

**Batch D — Your edge / signal terms** → `[signal_boost.strong, signal_boost.moderate]`
- Which tools/keywords in a job description should boost a role's fit score (the things you're unusually good at)? Default strong list: the AI-native GTM stack (Claude/Cursor, MCP, Clay, n8n, "build with AI agents"). Tailor to them, e.g. a data engineer would boost dbt/Snowflake/Airflow instead.

**Batch E — Filters** → `[compensation.target, compensation.minimum, target.exclude_keywords, target.soft_negatives, target.drop_if]`
- Comp target + hard floor + currency. Titles/keywords to auto-drop. "Keep-but-caveat" soft negatives.

**Batch F — Target companies** → `config/portals.yml`
- Any specific companies to always watch? Add each as `{ ats: <ashby|greenhouse|lever|workday|...>, slug: <slug> }`. The slug is the company segment in its careers URL. Keyword discovery finds the rest, so this is optional.

**Batch G — Resumes** → `resume/` + `[resume_assets]`
- A renderer (`resume/build-pdf.mjs`) and a sample master (`resume/Candidate-Resume-Example.md`) are already bundled and are the default `RESUME_DIR`. Confirm Chrome/Chromium is installed (the renderer needs it; `CHROME_PATH` overrides).
- Turn the resume they shared in Phase 1 into one or more master files in `resume/`, named `Candidate-Resume-<Archetype>.md` (one per role family they target). Keep everything factual. List each under `resume_assets.archetypes` in `data/profile.yml`.
- Verify by rendering one: `node resume/build-pdf.mjs resume/Candidate-Resume-<Archetype>.md compact`.

**Batch H — Scheduling (optional)** → launchd/cron
- Want it to run automatically? macOS → copy `com.example.career-ops-scan.plist.example` to `~/Library/LaunchAgents/`, fix paths, `launchctl load` it. Linux → add a cron line invoking `run-daily.sh`. Default: skip; run manually first.

**Batch I — Outreach (optional, off by default)** → MCP
- Outreach drafting uses MCP servers (Apollo/Crustdata/Semrush) to find contacts and research companies. Have any configured? If not, it falls back to WebSearch (LinkedIn only). Leave outreach off unless they ask.

---

## Phase 2 — Write the config
1. Write all answers into `data/profile.yml` (valid YAML; keep the structure of the example).
   Also `cp data/profile-truth.example.json data/profile-truth.json` and fill it from the resume/answers:
   `identity`, `standard_answers`, `employment`, `skills`, `metrics`, `projects`, `positioning.honest_gaps`.
   Then set the fit-gate to THEIR domain (this is where you avoid rejecting their roles, see CUSTOMIZATION.md):
   - `gates.comp_floor_k` = their comp floor in $K (or 0)
   - `gates.location_mode` = `remote-anywhere` / `us-remote` / `metros` (+ `keep_metros`) to match their location answers
   - `gates.years_experience` = their years (or 0 for no seniority knockout)
   - `gates.nonfit_title_terms` = ONLY titles they explicitly never want (default empty; do NOT add domain words that would reject their own targets)
   - `gates.swe_knockout` = true only if they want software-engineering titles rejected
   - `gaps` = hard skills they lack (from their honest_gaps), so JD-required gaps surface honestly
   Do NOT carry over any GTM/sales-specific gate values, the defaults are generic on purpose.
2. Replace every `/Users/YOUR_USERNAME/...` placeholder in the repo with their real paths. The three external locations to set (see SETUP.md): resume `master_dir` + `builder`, the output/APPLY-TODAY dir (`CO_DIR` in the scripts), and the interview-tracker file (`sync-interview-tracker.sh`, optional).
   - Portable option: replace `/Users/YOUR_USERNAME/career-ops` with `$HOME/career-ops` in the shell scripts if they cloned to `~/career-ops`.
3. Add their companies to `config/portals.yml`.
4. Place their master resume files in `resume/` (named `Candidate-Resume-<Archetype>.md`); the bundled `resume/build-pdf.mjs` renders them.

## Phase 3 — Validate (never submit)
1. Dry run the scan if the script supports it (`./run-scan.sh --dry-run`) or do a Phase-0-only enumerate to confirm boards return live roles.
2. Confirm the resume step finds/renders at least one PDF.
3. Sanity-check: grep the repo for any remaining `/Users/YOUR_USERNAME` or `Candidate-Resume-` mismatches.
4. Remind the user: every step is drafts/queue only; they review and click apply themselves.

## Phase 4 — Hand off
Summarize: what you configured, how to run it manually (`./run-daily.sh` or `./run-scan.sh`), where the daily output lands, and what remains optional (scheduling, outreach MCPs). Point them at README.md "Architecture" for the pipeline flow.
