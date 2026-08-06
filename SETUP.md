# Setup

This project was extracted from a personal job-search automation setup and sanitized for sharing. It **will not run until you configure it** for your own machine and profile. Nothing here submits an application on your behalf: the pipeline builds a review queue and pre-fills forms for you to check and submit yourself.

> ### Two ways to set up
> **A) Agent-guided (recommended).** Open this folder in Claude Code or Codex and say **"set this up for me"** (or run `/setup` in Claude Code). The agent follows [ONBOARDING.md](ONBOARDING.md), interviews you (it can even extract your details from an existing resume), and writes your config for you. The root `CLAUDE.md` / `AGENTS.md` make it discover this automatically.
>
> **B) Manual.** Follow the steps below yourself.

## 1. Prerequisites
- Node.js (the `.mjs` scripts run on `node`)
- [Claude Code](https://claude.com/claude-code) CLI on your `PATH` (the pipeline fans out nested `claude -p` sessions for the judgment/resume steps)
- macOS if you want the `launchd` cron trigger (the scripts themselves are portable bash/node)

```bash
npm install          # installs Playwright etc. from package.json
```

## 2. Fill in your profile
```bash
cp data/profile.example.yml data/profile.yml
$EDITOR data/profile.yml
```
`data/` is gitignored (except the example), so your real details never get committed.

## 3. Fix the paths
This was pulled from one machine, so several absolute paths are placeholders (`/Users/YOUR_USERNAME/...`). Do a find-and-replace across the repo, then set the three external locations the pipeline expects:

| What | Where it's referenced | What to point it at |
|---|---|---|
| **Resume content** | `resume/` (bundled) + `data/profile.yml` → `resume_assets` | The renderer (`resume/build-pdf.mjs`) + a sample master are bundled and default to `resume/`. Add your own `resume/Candidate-Resume-<Archetype>.md` files (copy the example). Needs Chrome/Chromium. See [resume/README.md](resume/README.md). |
| **Daily output / tracker dir** | `run-daily.sh`, `run-scan.sh` (`CO_DIR`, scan-output paths) | Wherever you want the daily `APPLY-TODAY` notes and queues written. |
| **Interview tracker** | `sync-interview-tracker.sh` | Your `APPLICATIONS.md` tracker file (optional; only used by the sync step). |

> The resume filename token is `Candidate-Resume-` throughout (`find-resume.mjs`, `prefill.mjs`, `run-daily.sh`). If you rename it, rename it everywhere so the matcher stays consistent.

## 4. Configure the boards you scan
- `config/portals.yml` — your hand-curated company watchlist (ATS type + slug).
- `config/boards.yml` — the auto-grown board registry the daily run enumerates.
- `config/boards-discovered.yml` — boards discovered automatically (append-only).

## 5. (Optional) schedule the daily run on macOS
```bash
cp com.example.career-ops-scan.plist.example ~/Library/LaunchAgents/com.example.career-ops-scan.plist
# edit the paths inside it, then:
launchctl load ~/Library/LaunchAgents/com.example.career-ops-scan.plist
```

## What is NOT in this repo (by design)
- `data/` (your profile, application history, applied-URL log) — gitignored
- `output/` and `logs/` — generated at runtime, gitignored
- `.chrome-prefill/` — the Playwright browser profile (contains sessions/cookies) — gitignored
- No API keys are committed. The pipeline relies on your local Claude Code auth; any third-party keys should come from your environment, never hardcoded.

## Safety notes
- Every step is **draft/queue only** — the prefill step fills forms in a browser for you to review; it never clicks submit.
- Keep `data/profile.yml` and `.chrome-prefill/` out of version control (the `.gitignore` already does this). Do not commit a browser profile — it can carry logged-in sessions.
