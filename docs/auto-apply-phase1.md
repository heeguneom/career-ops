# Auto-Assist — Phase 1 (content-only) — USAGE

Built 2026-07-07. See `auto-apply-research.md` for the why. Phase 1 is **content-only, zero browser automation**:
it scores fit and drafts grounded, ready-to-paste application answers. You still open the listing and submit yourself.

## What it does
1. **Fetch** a role's full JD from the ATS read API (no login) — Ashby / Greenhouse / Lever.
2. **Gate** deterministically: hard knock-outs (comp floor $130K, relocation, clearance, seniority-years) + Jobscan-style keyword coverage %.
3. **Draft** an application packet with an LLM: a 5-dimension fit judgment + grounded answers to the questions, every claim traceable to `data/profile-truth.json`, with `NEEDS_HUMAN` for anything unsupported.

## Files
| File | Role |
|------|------|
| `data/profile-truth.json` | **Ground truth.** Answers may only draw from here. Keep it accurate — it is the anti-hallucination substrate. |
| `assess-fit.mjs` | Deterministic gate (pure Node). `node assess-fit.mjs --jd <file\|-> [--title][--comp][--location][--json]` |
| `fetch-jd.mjs` | JD fetcher. `node fetch-jd.mjs <apply-url>` → JSON `{company,title,location,comp,jd}` |
| `draft-packet.sh` | One role → grounded packet. `./draft-packet.sh --url <url> [--questions <file>] [--resume <path>]` |
| `make-packets.sh` | Batch over a queue. `./make-packets.sh --manifest output/queue-<stamp>.json [--max 4]` (gates first, drafts GO/REVIEW only) |

## Typical use
```bash
# one role, with the real custom questions pasted into a file (one per line)
./draft-packet.sh --url https://jobs.ashbyhq.com/goldsky/<id> --questions q.txt --resume 2026-07-07-resumes/Candidate-Resume-goldsky.pdf

# a whole day's queue at once
./make-packets.sh --manifest output/queue-2026-07-07-batch2.json
```
Packets land in `output/packets/<date>/<slug>.md`. Open each, copy the answers into the form, upload the resume, submit.

## Rules baked in (do not weaken)
- **Grounded only.** Every answer claim traces to `profile-truth.json`; no invented metrics/skills/dates. Company facts come only from the JD.
- **`NEEDS_HUMAN`** for anything the profile can't support (LinkedIn URL, salary expectation, citizenship, notice period).
- **Derived facts in code**, never LLM arithmetic (years-of-experience live in the profile).
- **No em dashes** (matches the candidate's copy preference).

## Maintenance
- When the candidate's record changes (new role, new metric, new skill), edit `data/profile-truth.json` — everything else reads from it.
- Gate thresholds (`COVERAGE_GO=0.75`, `COMP_FLOOR_K=130`) and the `GAP_LEXICON` (skills he lacks) live at the top of `assess-fit.mjs`; recalibrate against real apply→response outcomes.

## Not in Phase 1 (see research doc)
- Browser pre-fill / upload (Phase 2 — Playwright, stop-before-submit).
- Workday support + threshold calibration (Phase 3).
- LinkedIn/Indeed automation — intentionally never (ToS + detection).
