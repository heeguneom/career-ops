# Agent instructions (Codex / general agents)

This repo is **career-ops**, a personal job-search automation pipeline (see [README.md](README.md)).

## Setup requests → run the onboarding interview
This tool is **not turnkey**. When the user asks to set it up, configure it, onboard them, or get it running, **follow [ONBOARDING.md](ONBOARDING.md)**: interview them in small batches (offer to extract their details from an existing resume first), then write `data/profile.yml`, replace the `/Users/YOUR_USERNAME` path placeholders with their real paths, and populate `config/portals.yml`. See [SETUP.md](SETUP.md) for the manual equivalent.

## Non-negotiable constraints
- **Drafts/queue only** — this system NEVER submits an application or sends a message. Do not add auto-submit or auto-send.
- **Never fabricate resume content** — tailor only from the user's real master resumes; invent nothing.
- **Never commit** `data/`, `.chrome-prefill/`, `output/`, or `logs/` (already gitignored); never commit a browser profile or personal data.
- **No hardcoded secrets** — use the user's environment/agent auth.

## Entry points
- Config: `data/profile.yml` + `config/*.yml`.
- Run: `run-daily.sh` (parallel) or `run-scan.sh` (serial fallback). Both are draft/queue-only.
