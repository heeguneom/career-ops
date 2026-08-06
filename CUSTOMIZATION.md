# Customization

This tool ships with **generic, permissive defaults** so a fresh clone doesn't reject your roles. Everything about *what* you're searching for and *how* the daily run behaves is driven by two config files, not hardcoded. Nothing below assumes any particular field or industry.

> If you ran the agent-guided setup ([ONBOARDING.md](ONBOARDING.md)), most of this is already filled in for you. This doc is the reference for changing it later.

## The two config files
| File | Drives | Format |
|---|---|---|
| `data/profile.yml` | The scan + scoring + queue behavior (target roles, signal terms, location rules, comp, search behavior) | YAML, human-facing |
| `data/profile-truth.json` | The deterministic fit gate, application-answer drafting, and form pre-fill | JSON, "ground truth" |

Both have templates: `cp data/profile.example.yml data/profile.yml` and `cp data/profile-truth.example.json data/profile-truth.json`, then edit. Your real `data/profile.yml` / `data/profile-truth.json` are gitignored, so your details never get committed.

## Change what kind of job you're searching for
Edit **`data/profile.yml`**:
- `target.secondary_roles` — every job title family you'd take. This is the aperture. A nurse would list nursing titles; a data engineer would list data-engineering titles.
- `target.industries`, `target.seniority` — narrow or widen.
- `signal_boost.strong` / `moderate` — the keywords that make a role *more* attractive to you (your edge). These are ranking **bonuses, never hard filters** — a great role with none of them is still queued.
- `target.exclude_keywords` / `drop_if` / `soft_negatives` — hard drops and keep-but-caveat rules.
- `resume_assets.archetypes` — the archetype labels are arbitrary; name them for your own resume variants. The DECIDE step picks whichever archetype best matches each role.

## Tune the fit gate (assess-fit.mjs)
Edit the **`gates`** and **`gaps`** blocks in **`data/profile-truth.json`**:
- `comp_floor_k` — knock out roles whose whole comp range is below this (in $K). `0` = no floor.
- `location_mode` — `"remote-anywhere"` (default, no location knockouts), `"us-remote"` (drop non-US), or `"metros"` (keep `keep_metros` + remote, drop other specific-onsite cities).
- `keep_metros` / `remote_ok` — for `metros` mode.
- `nonfit_title_terms` — title words that should knock a role out (e.g. an adjacent role a listing title can mask). Empty by default, so nothing is wrongly rejected.
- `swe_knockout` — set true only if you want software-engineering titles auto-rejected.
- `years_experience` — knock out roles asking for far more years than you have. `0` = off.
- `gaps` — hard skills you *lack*; when a JD asks for one, it lowers your coverage score and surfaces the gap honestly (used in application answers). Empty by default.

## Adjust the daily-run / cron behavior
- **Queue size:** `data/profile.yml` `search.queue_size`, or the `QUEUE_SIZE` env var, or `run-scan.sh`.
- **Parallelism:** `MAX_PARALLEL` in `run-daily.sh` (concurrent resume builders).
- **Schedule:** the launchd plist (`com.example.career-ops-scan.plist.example`) `StartCalendarInterval`, or your crontab. Change the days/times there.
- **Optional queueing behaviors** (all in `data/profile.yml` `search`):
  - `learn_from_interviews` — bias the queue toward roles resembling ones that landed you interviews.
  - `large_company_quota` — reserve N slots for big-company roles even without a signal.
  - `priority_pins` + `priority_pin_slots` — always surface specific companies when they have in-target roles.
  - `application_caps` — respect per-company application limits.

## Companies you scan
- `config/portals.yml` — your hand-curated watchlist (`{ ats, slug }`).
- `config/boards.yml` / `boards-discovered.yml` — the auto-grown board registry the daily run enumerates.

## The LLM prompts
The DECIDE step (`run-daily.sh`) and the serial scan (`run-scan.sh`) now read all rules from `data/profile.yml` rather than embedding a specific search. If you want to change the *judgment* (how it weighs fit, what it emphasizes), edit those prompt heredocs directly, they're plain text. The onboarding agent can also adapt them to your domain on request.
