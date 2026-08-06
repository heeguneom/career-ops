# Project instructions for Claude Code

This repo is **career-ops**, a personal job-search automation pipeline (see [README.md](README.md) for what it does and its architecture).

## If the user wants to set it up or run it
This tool is **not turnkey**, it needs the user's profile, resume masters, and a few configured paths first. When the user asks to "set it up," "configure it," "onboard me," or "get it running," **follow [ONBOARDING.md](ONBOARDING.md)**: interview them in small batches, then write `data/profile.yml`, fix the `/Users/YOUR_USERNAME` path placeholders, and configure `config/portals.yml`. A `/setup` slash command is also available.

## Non-negotiable constraints
- **Drafts/queue only.** This system NEVER submits an application or sends a message. It builds a review queue and pre-fills forms for the human to check and submit. Do not add auto-submit or auto-send anywhere.
- **Never fabricate resume content.** Resumes are tailored from the user's real master files; invent no experience, tools, employers, dates, or metrics.
- **Keep `data/`, `.chrome-prefill/`, `output/`, `logs/` out of git** (already in `.gitignore`). Never commit a browser profile or personal data.
- **No hardcoded secrets.** Rely on the user's local agent auth and environment; never write API keys into tracked files.

## Where things live
- Config the user edits: `data/profile.yml` (their profile) + `config/*.yml` (boards).
- Pipeline entry points: `run-daily.sh` (parallel) and `run-scan.sh` (serial fallback).
- Setup docs: [SETUP.md](SETUP.md) (manual) and [ONBOARDING.md](ONBOARDING.md) (agent-guided interview).
