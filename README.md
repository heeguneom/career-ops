# career-ops — an automated, agent-driven job-search pipeline

Single source of truth for the three engines (job scan, resume creator, outreach) and how they run.

> **New here?** This tool is not turnkey, it needs your profile, resume masters, and a few configured paths before it runs. **It is not GTM-specific**, the job type, search rules, and cron behavior are all config-driven (see [CUSTOMIZATION.md](CUSTOMIZATION.md)); the defaults are generic so it won't reject your roles.
> - **Fastest:** open this folder in Claude Code or Codex and say **"set this up for me"** (or `/setup`). The agent interviews you and writes your config, following [ONBOARDING.md](ONBOARDING.md).
> - **Manual:** follow [SETUP.md](SETUP.md); tune anything via [CUSTOMIZATION.md](CUSTOMIZATION.md).
> - See **"Is this turnkey?"** near the bottom for exactly what you must supply.

---

## What it does (one line)

On a schedule you set, it builds a ranked **Apply Today** queue of roles that match *your* profile, generates a
tailored one-page resume for each, and (optionally) drafts warm outreach for the strong-fit ones, so you wake up,
review, and click apply. Nothing is ever submitted or sent automatically. The job type, filters, and cadence are
all config-driven (see [CUSTOMIZATION.md](CUSTOMIZATION.md)); the examples below use a GTM search, but it is not
GTM-specific.

---

## The three engines

### 1. Job scan (discovery + triage)
Wide, **signal-driven** sourcing across the whole market, not just a fixed list.
- **Discovery:** WebSearch across the ATS domains + job boards you list in `data/profile.yml` (`discovery`),
  crossing your `target.secondary_roles` with your `signal_boost` terms, plus your `config/portals.yml` watchlist.
- **Aperture:** whatever you put in `target.secondary_roles` / `industries` / `seniority`. Title matters less than the signal.
- **The signal (a ranking bonus, not a gate):** JDs mentioning your `signal_boost.strong` terms get +2-3 fit; `moderate` terms +1.
- **Gates:** your `location_preferences`, `compensation.minimum`, and `target.exclude_keywords` / `drop_if`; deduped against your tracker + scan-history.
- **Dedup source of truth:** your interview/application tracker markdown (path configured in the scripts; read-only).

### 2. Resume creator
Never generates from scratch. Tailors a real master archetype to the JD, renders via your PDF builder.
- **Archetypes** (`resume_assets.archetypes` in `data/profile.yml`) point at your master resume markdown files,
  named `Candidate-Resume-<Archetype>.md`. The DECIDE step picks whichever archetype best fits each role.
- **Tailoring:** re-angle headline, summary, bullet emphasis/order, and skills to the JD.
  Keep ALL real facts/metrics/employers/dates/contact unchanged. Invent nothing. NEVER claim a tool you lack, re-angle honestly around your real stack.
- **Render:** a dependency-free renderer is **bundled** at `resume/build-pdf.mjs` (markdown → one-page PDF via headless Chrome). `node resume/build-pdf.mjs <file>.md compact`. See [resume/README.md](resume/README.md).
- **Reuse:** if a matching `Candidate-Resume-<Company>.pdf` already exists and is on-target, reuse it.

### 3. Outreach engine (optional, off by default)
Aimed at the real bottleneck (conversion). Drafts only, never sends.
- For each strong-fit (🟢) role: research the company, form ONE specific observation, find the right person,
  and draft in your voice (from `profile.yml` `narrative` + `proof_points`):
  1. LinkedIn connection note (<300 chars)
  2. Email / InMail (with subject)
  3. Teardown (2-3 sentences: observation + first-30-days plan)
- **Contact-finding:** uses MCP servers if configured (Apollo to reveal work email, Crustdata for LinkedIn + a
  personalization hook), and falls back to WebSearch (LinkedIn only) if they are absent.

---

## Architecture — the daily pipeline (`run-daily.sh`)

The parallel pipeline runs as an ordered sequence of phases. The judgment steps fan out nested `claude -p` sessions; the plumbing between them is deterministic node/bash, so the LLM never has to re-derive state it already produced.

```
Phase 0   ENUMERATE   enumerate-boards.mjs hits every board's posting API
           │          (config/boards.yml + boards-discovered.yml) → all live roles
           ▼
Phase 1   DECIDE      an LLM ranks the REAL fetched roles into a queue manifest.
           │          Applies the gates (location, comp floor, hard excludes) and the
           │          signal boost. No resumes yet — just the ranked shortlist.
           ▼
Phase 1.5 VERIFY      re-check each queued link is still live; board-rescue good-fit
           │          roles whose original link 404'd
           ▼
Phase 1.6 DEDUP       deterministic backstop: drop anything already applied to
           │          (applied-keys.mjs vs your tracker + applied-urls + past queues)
           ▼
Phase 1.7 CAP         hard-truncate the manifest to QUEUE_SIZE by rank
           │          (QUEUE_SIZE is only a soft hint to the LLM; this enforces it)
           ▼
Phase 2   FAN-OUT     one resume-builder child per role, capped at MAX_PARALLEL, each
           │          tailoring an archetype to that JD (+ optional outreach, off by default)
           ▼
Phase 3   ASSEMBLE    publish the APPLY-TODAY note from the manifest + built resumes
           ▼
Phase 3.6 PACKETS     per GO role, draft grounded application answers (fit-gated)
           ▼
Phase 4   PRE-FILL    deterministic Playwright opens each application, fills what it
                      can, and leaves the tab OPEN for you to review — never submits
```

**Two pipelines ship:** `run-daily.sh` (parallel, the fan-out above) and `run-scan.sh` (serial, simpler, a drop-in fallback if the parallel run misbehaves). Both read `data/profile.yml` + `config/*.yml`, both write to your output dir, and both are strictly draft/queue-only.

---

## Files

```
~/career-ops/
  README.md              ← this file
  run-scan.sh            ← SERIAL daily pipeline (current launchd target). scan→queue→resumes→publish→outreach.
  run-daily.sh           ← PARALLEL pipeline (nest-claude fan-out), the CURRENT cron target (validated 2026-07-02, ~33min vs ~58min serial). Phase1 decide→manifest, Phase2 fan-out resumes (6 parallel)+outreach concurrently, Phase3 assemble note.
  run-outreach.sh        ← outreach engine. modes: (none)=today's queue 🟢 first-touch; <company>=one role; --submitted=follow-up for all APPLICATIONS.md apps.
  data/
    profile.yml          ← the brain: identity, target roles, signal_boost, location_preferences, compensation, exclude rules, resume_assets, discovery sources.
    applications.md      ← seeded copy of submitted apps (dedup). Real source of truth = the reports/ APPLICATIONS.md.
    pipeline.md          ← raw scan matches (legacy; superseded by the APPLY-TODAY notes).
    scan-history.md      ← every posting ever seen (matched or filtered) for dedup.
  config/
    portals.yml          ← 67-company watchlist (ats type + slug). Keyword discovery finds the rest.
  logs/                  ← per-run logs (scan-<date>.log, outreach-<date>.log, daily-<date>.log).
  output/                ← generated resume .md + .pdf, summary, and queue-<date>.json manifest (parallel pipeline).
```

**External dependencies (not in this dir):**
- `~/.claude/reports/resume-2026/` — resume master archetypes + `build-pdf.mjs` renderer. Source of truth for resume content.
- `~/.claude/reports/sf-ai-gtm-marketing-job-search-2026/APPLICATIONS.md` — the human tracker; dedup source of truth (read-only to the cron).
- `~/.claude/reports/gtm-job-scans/` — the Obsidian vault output: `<date>-APPLY-TODAY.md`, `<date>-OUTREACH.md`, `<date>-OUTREACH-SUBMITTED.md`, `<date>-resumes/`.
- Career-ops plugin (`career-ops@career-ops-marketplace`, enabled globally) — provides the scan/triage/tailor skills the headless runs invoke.

---

## Daily operation

- **Schedule:** launchd agent `com.candidate.career-ops-scan` at `~/Library/LaunchAgents/com.candidate.career-ops-scan.plist`,
  weekdays **05:00** local (early so ~30 resumes finish before 7am). Catches up on next wake if the Mac was asleep.
  Manage: `launchctl bootout|bootstrap gui/$(id -u) <plist>`. Current target = `run-daily.sh` (parallel, validated 2026-07-02).
  `run-scan.sh` (serial) is kept as a working fallback if the parallel pipeline ever misbehaves.
- **your morning loop:** open `<date>-APPLY-TODAY.md` → per row: review the resume PDF, open outreach draft,
  click apply, send the DM/email, then move the row to Submitted in `APPLICATIONS.md` so it never resurfaces.
- **Run manually anytime:**
  - `~/career-ops/run-scan.sh`            (full serial pipeline; `--dry-run` to preview without writing)
  - `~/career-ops/run-outreach.sh`        (outreach for today's queue 🟢)
  - `~/career-ops/run-outreach.sh --submitted`  (follow-up outreach for every already-applied company)
  - `~/career-ops/run-outreach.sh "Glean"`      (one company)
  - `~/career-ops/run-daily.sh`           (parallel pipeline — validate before making it the cron target)

---

## Config reference (tunable knobs)

All search/domain values live in config, not code. Full guide: [CUSTOMIZATION.md](CUSTOMIZATION.md).

| Knob | Where | Meaning |
|---|---|---|
| Comp floor | `data/profile.yml` compensation.minimum + `data/profile-truth.json` gates.comp_floor_k | Drop roles clearly below (0 = no floor) |
| Location rule | `data/profile.yml` location_preferences + gates.location_mode | remote-anywhere / us-remote / specific metros |
| Target roles | `data/profile.yml` target.secondary_roles | Your aperture (any field) |
| Signal boost | `data/profile.yml` signal_boost | Ranking bonus terms (never a hard gate) |
| Hard excludes | `data/profile.yml` target.exclude_keywords / drop_if | Auto-drop |
| Soft negatives | `data/profile.yml` target.soft_negatives | Keep + caveat, don't drop |
| Fit gate | `data/profile-truth.json` gates + gaps | Deterministic knockouts + your skill gaps |
| Search behavior | `data/profile.yml` search.* | queue size, learn-from-interviews, large-co quota, priority pins, caps |
| Daily target | `search.queue_size` / `QUEUE_SIZE` env | Apply-ready roles/day |
| Parallel cap | `run-daily.sh` MAX_PARALLEL | Concurrent resume-builder children |
| Outreach cap | `run-outreach.sh` (queue mode) | Strong-fit roles to draft first-touch for |
| Watchlist | `config/portals.yml` | Known target companies (discovery finds more) |
| Schedule | plist / crontab | Days + times the daily run fires |
| Model | all scripts MODEL | Headless model |

---

## Invariants (true for everyone — do not change these)

- **Drafts only.** The system never submits an application or sends a message. Human-in-the-loop always.
- **Never fabricate** experience or tools. Resumes are tailored from your real master files; re-angle honestly, invent nothing.
- **Resume content source of truth = your master resume files** (`resume_assets`), not `profile.yml` (profile drives scan/scoring).
- **Your tracker is the dedup source of truth.** The daily run reads it, never writes it.
- **Quality bar for resumes:** one page, real metrics, JD-tailored.

## Your constraints (set these in `data/profile.yml` — examples, replace with your own)

- **Location:** e.g. "SF + Remote-US only, no relocation" → `location_preferences` + `gates.location_mode`.
- **Comp floor:** e.g. "$130K" → `compensation.minimum` + `gates.comp_floor_k`.
- **Style:** e.g. "no em dashes in any copy" → note it in `narrative` / tell the agent; the drafting prompts honor your stated style.
- **Skills you have vs. lack:** your real stack in `profile-truth.json` `skills`; honest gaps in `gaps` / `positioning.honest_gaps`.

---

## Is this turnkey?

**No — it's a working reference implementation, not a one-command install.** The code is complete and safe to run, but it was built around one person's stack, so a cloner has to supply a few things it deliberately does not ship:

**You must provide:**
1. **Your resume content.** A PDF renderer (`resume/build-pdf.mjs`) and a sample master are **bundled** and work out of the box. You supply your own resume text as `resume/Candidate-Resume-<Archetype>.md` files (copy the example and edit). See [resume/README.md](resume/README.md).
2. **[Claude Code](https://claude.com/claude-code) CLI** on your `PATH`. The judgment, resume, and packet steps fan out nested `claude -p` sessions. Without it, only the pure-node scraping/dedup pieces run.
3. **Your profile + paths.** Copy `data/profile.example.yml` → `data/profile.yml` and `data/profile-truth.example.json` → `data/profile-truth.json`, and replace the `/Users/YOUR_USERNAME/...` placeholders. See [SETUP.md](SETUP.md). (Requires Google Chrome/Chromium for PDF rendering.)

**Optional / degrades gracefully:**
- **MCP servers** (Apollo, Crustdata, Semrush) power the outreach engine's contact-finding and company research. Absent, outreach falls back to WebSearch (LinkedIn only, no revealed email). Outreach is off by default anyway.
- **macOS `launchd`** for scheduling (template included); on Linux, use cron to invoke `run-daily.sh`.
- The scan step assumes public ATS posting APIs (Ashby/Greenhouse/Lever/etc.), which work anywhere.

**Bottom line:** the scraping, dedup, queue, and PDF-rendering all work on clone. The two things you bring are **your resume content** (fill in the bundled example) and **Claude Code auth** (for the judgment/tailoring steps). Configure via the agent-guided setup and you're running end to end.

---

## Known limitations / fragility

- **Fast-moving market:** hot AI postings can close within hours; runs re-verify links live before queuing.
- **JD fetch:** some ATS pages (openai.com 403, Ashby JS-rendered) block WebFetch → fall back to Ashby/Greenhouse
  posting APIs or WebSearch snippets; resume tailoring is thinner when a full JD can't be fetched.
- **`run-daily.sh` fragility (validated but watch these):** the JSON manifest is an LLM-produced contract — if a
  phase-1 child ever wraps it in markdown fences, the parse breaks (held clean on the 2026-07-02 validation).
  Each resume child fetches its JD in isolation, so a blocked JD yields a thinner tailor. If the parallel pipeline
  misbehaves, `run-scan.sh` (serial) is the drop-in fallback — just repoint the plist back to it.
- **MCP in headless runs:** Apollo/Crustdata/Semrush have worked in `claude -p` so far; if a cron run finds them
  absent, outreach falls back to WebSearch (LinkedIn only, no revealed email).
- **macOS bash is 3.2** — scripts avoid `mapfile`/`wait -n`. Keep new bash 3.2-safe.
- **nest-claude spawns** must include `env -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT ... < /dev/null` or children
  hang silently. Never `pkill claude` broadly (kills other sessions' children).

---

## The biggest lever (a strategy note)

Applications are the easy 20%. **Conversion is the bottleneck** — warm outreach + follow-up on your already-
submitted apps, instrumenting which archetype/comp/stage actually gets responses, making the portfolio public and
loud (build-in-public = GEO for your own name), tiering deep effort to the top-5 🟢, and interview-motion prep.
The outreach engine is the first machine pointed at that bottleneck; the next builds are conversion tracking and
public proof-of-work.
