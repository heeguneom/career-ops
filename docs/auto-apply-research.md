---
title: "Auto-Assist Job Application Layer for career-ops — Research + Build Plan"
description: "Evidence-based research on automated/assisted job-application systems (ATS submission APIs, anti-bot landscape, existing tools, quality gating, grounded answer drafting) and a concrete plan to build a human-in-the-loop auto-assist layer on top of the ~/career-ops pipeline."
createdAt: 2026-07-07
updatedAt: 2026-07-07
subjects:
  - Ashby
  - Greenhouse
  - Lever
  - Workday
  - Playwright
  - career-ops
topics:
  - job application automation
  - ATS integration
  - bot detection
  - LLM-as-judge
  - resume matching
---

# Auto-Assist Job Application Layer for career-ops

**Purpose:** Decide whether and how to automatically apply to jobs from the career-ops pipeline, and produce a concrete build plan. Research first; plan second.

**Bottom line up front:** Build a **human-in-the-loop pre-fill assistant**, not a stealth auto-submit bot. The system should score fit, draft grounded answers, drive the *real* browser to fill the form and upload the resume, then **stop and let the candidate review and click Submit**. This is the only design that is simultaneously (a) technically reliable, (b) ToS-defensible, (c) safe for a real identity, and (d) higher-quality than manual. Every finding below converges on it.

---

## Executive Summary

**Key findings:**

- **No candidate-side submission API exists.** Ashby, Greenhouse, and Lever each expose a *documented* application-submission endpoint, but all three are gated by the **employer's** write-scoped API key and are meant for employers hosting their own careers page. None lets a third party submit into another company's board. Workday has no public submission API at all. **So for a candidate, the only path is driving the browser form.** (CONFIRMED)
- **Stealth automation is negative expected value for a real-identity job seeker.** Bot detection (Cloudflare, reCAPTCHA/Turnstile/hCaptcha, honeypots, timing checks, CDP-signal detection, fingerprinting) is a proxy for "is a real human doing this?" Because the candidate's real name + email are on every application, a flagged submission risks account suspension (LinkedIn recovery <20%), employer blacklisting, and spam-reputation harm — with no upside. (CONFIRMED)
- **The winning tools keep a human on the submit button.** Simplify and Careerflow (autofill + manual submit) avoid bans and spam-flagging; bulk auto-submitters (LazyApply) get ~0.4% interview rates, ~23% account-restriction rates, and are on LinkedIn's blacklist. (CONFIRMED)
- **A human-in-the-loop pre-fill model dissolves the anti-bot problem entirely.** When a real person reviews the filled form, solves any CAPTCHA, and clicks Submit in their own logged-in session, the detection signals measure the truth (a human did it) — there is no adversarial gap to detect and no CAPTCHA to defeat. (CONFIRMED as a design principle)
- **Quality must be gated deterministically first, then by an LLM judge.** Hard knock-outs (comp, location, must-haves, seniority) as code booleans; keyword coverage % (Jobscan-style, target ~75-80%); then an isolated-per-dimension LLM-as-judge composite. Proceed only if all pass. (CONFIRMED methodology)
- **Custom-question answers must be grounded in a structured profile-as-ground-truth, with derived facts computed in code and an explicit `NEEDS_HUMAN` escape.** Never let the LLM invent metrics, skills, or years-of-experience. (CONFIRMED)

**What to build:** a fit-gate module, a profile-as-ground-truth store, a grounded answer-drafter, and a Playwright-driven pre-fill driver that stops before submit — layered onto career-ops's existing manifest → resume → publish flow.

---

## Research Rubric

| # | Dimension | Priority | Verdict |
|---|-----------|----------|---------|
| A | ATS submission surfaces / official APIs (Ashby, Greenhouse, Lever, Workday) | P0 | No candidate-callable submit API; browser form is the only path |
| B | Anti-automation landscape + browser-automation detectability + risk | P0 | Evasion is negative-EV; human-in-the-loop sidesteps it |
| C | How existing auto-apply tools work and where they fail | P1 | Autofill+review wins; bulk auto-submit fails |
| D | Quality gating (keyword match + LLM-as-judge) + grounded Q-answering | P0 | Hybrid deterministic + LLM gate; profile-grounded answers |
| — | Build plan extending career-ops | P0 | See Part 2 |

**Non-goals:** detection-evasion techniques (fingerprint spoofing, CAPTCHA-solving services, proxy rotation); LinkedIn/Indeed automation (explicit ToS bans); fully unattended submission.

---

# Part 1 — Findings

## A. ATS submission surfaces: is programmatic submission even possible?

**Finding:** Three of four ATSs have a documented submit endpoint, but all are **employer-key-gated**, not candidate-facing. Workday has none.

| ATS | Official submit API | Auth | Candidate-callable? |
|-----|--------------------|------|---------------------|
| **Ashby** | `POST api.ashbyhq.com/applicationForm.submit` (also `application.create`) | Employer API key, `candidatesWrite` perm | **No** — public posting API is read-only |
| **Greenhouse** | `POST boards-api.greenhouse.io/v1/boards/{token}/jobs/{id}` | Employer Job Board API key (Basic auth) | **No** — write key is employer-only |
| **Lever** | `POST api.lever.co/v0/postings/{site}/{id}?key=` | Employer API key (Super Admin) | **No** — rate-limited ~2/s, employer-owned key |
| **Workday** | None public | Tenant OAuth + ISU (employer-internal) | **No** — session/CSRF `/wday/cxs/` flow, usually forces candidate account |

Notable details (CONFIRMED):
- **Greenhouse does not server-side-validate required fields** ("validation must be done client-side... Greenhouse will not reject applications missing required fields"). Custom questions map to field IDs from the GET job endpoint.
- **Lever's apply endpoint is rate-limited to ~2 POST/s** (429 above), and resume upload requires multipart.
- **Ashby** resume upload uses a `file.createFileUploadHandle` (context `ApplicationForm`) for JSON, or a multipart part.
- **Workday** forces candidate-account creation per employer tenant for most flows; the only sanctioned "apply from outside" is the contracted **ATSi Apply / StepStone** partner channel.
- Aggregator "apply on my behalf" APIs (**Indeed Apply**, **LinkedIn Apply Connect**) exist only under **signed partner agreements** — not open/self-serve.

**Implication:** There is no legitimate API path for a candidate to submit programmatically. The build must drive the **browser form**. (This is not a limitation to route around — it is the design constraint that makes human-in-the-loop the correct architecture.)

**Sources:** [Ashby applicationForm.submit](https://developers.ashbyhq.com/reference/applicationformsubmit) · [Ashby posting API](https://developers.ashbyhq.com/docs/public-job-posting-api) · [Greenhouse job-board applications](https://github.com/grnhse/greenhouse-api-docs/blob/master/source/includes/job-board/_applications.md) · [Lever postings-api](https://github.com/lever/postings-api) · [Workday CXS shape](https://jobspipe.dev/blog/workday-api-guide) · [Greenhouse StepStone ATSi Apply](https://support.greenhouse.io/hc/en-us/articles/360024351872-StepStone-ATSi-Apply-integration) · [Indeed Apply for third parties](https://docs.indeed.com/indeed-apply/agencies-and-third-party-platforms)

## B. Anti-automation landscape + why evasion is the wrong objective

**Finding:** Detection is multi-signal and probabilistic (CAPTCHA family, honeypots, sub-3s timing checks, Cloudflare bot management, fingerprinting, rate limits, CDP-signal detection). Pure ATSs (Lever/Greenhouse/Ashby) are **light**; aggregators (LinkedIn/Indeed) are **heavy**; Workday's barrier is **friction** (account-gating + multi-step wizards), not active bot-hunting.

**The risk calculus for a real identity (the crux):**
- The usual scraper playbook (burner accounts, rotating IPs) **does not apply** — the candidate's real name + email are on every submission.
- **LinkedIn** explicitly bans bots; it restricts before banning, and permanent-ban recovery succeeds in **<20% of cases**. Losing LinkedIn = losing the primary job-search channel.
- Employer/ATS-side **flagging** (tripped honeypot, failed timing, machine velocity) can silently discard an application or deprioritize the candidate — invisibly.
- **CAPTCHA-solving services** (2Captcha etc.) to bypass a control violate ToS and can implicate CFAA/Computer Misuse Act; also leak session data to a third party.
- Detection is an **active arms race** (CDP-signal detection emerged 2025); any evasion is perishable and unwinnable for a solo actor.

**Why human-in-the-loop dissolves the problem:** the anti-bot signals are proxies for "was a real person doing this?" When the candidate reviews the filled form, solves any challenge, and clicks Submit in his own accepted session, the proxies measure the truth. No deception → nothing to detect → no CAPTCHA to defeat → defensible ToS posture (it's assistive autofill, a tolerated category alongside password managers). Pre-filling text at human pace under review is low-signal work; the load-bearing action is the human's manual submit.

**Recommended posture:** pre-fill only, never auto-submit; use the candidate's own real logged-in browser (no headless, no spoofing, no proxies); no CAPTCHA-solving services ever; human-paced; **LinkedIn/Indeed are hands-off** for automation; confine pre-fill to Lever/Greenhouse/Ashby + Workday standard fields.

**Sources:** [Castle: detecting Playwright bots](https://blog.castle.io/how-to-detect-headless-chrome-bots-instrumented-with-playwright/) · [DataDome: CDP signal](https://datadome.co/threat-research/how-new-headless-chrome-the-cdp-signal-are-impacting-bot-detection/) · [LinkedIn automated-activity policy](https://www.linkedin.com/help/linkedin/answer/a1340567) · [LinkedNav: LinkedIn bans 2026](https://www.linkednav.com/blog/will-linkedin-ban-me-for-using-automation) · [2Captcha ToS/legality](https://www.radware.com/cyberpedia/bot-management/how-2captcha-works/) · [Cloudflare Turnstile](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/turnstile/)

## C. How existing tools work — and where they fail

**Finding:** Three architectures. The pattern that produces interviews keeps a human on submit.

| Pattern | Auto-submits? | Tools | Outcome |
|---------|--------------|-------|---------|
| **A. Extension autofill (client-side)** | No — human clicks | Simplify, Careerflow | Low ban risk, low spam signal; ~85-90% field accuracy on startup ATS, degrades on Workday/iCIMS |
| **B. Cloud/scripted bot** | Yes — bulk | LazyApply, Sonara, JobRight Agent, AIApply, LoopCV, Massive | Bans, spam-flagging, ~0.4% interview rate, hallucinated resume content |
| **C. Human VA** | Yes — human-executed | scale.jobs | Highest callback rates, but slow (12-24h) and labor-cost-bound |

Concrete failure modes of bulk auto-submit (CONFIRMED): LazyApply is on LinkedIn's blacklist (~23% restricted in 90 days), sends the same resume everywhere, and one review reports ~90% form-fill failure; a cited user sent 5,000 applications for ~20 interviews. JobRight/AIApply produce **hallucinated metrics/invented skills** (interview-integrity liability). Recruiters report ~2,000 apps in 24h, claim to spot AI content in <20s, and are shifting to semantic matching + liveness checks — **volume is now a negative signal.**

**Lessons for the build:**
1. Keep the human on the submit button.
2. Never let the LLM free-answer knockout/custom questions — escalate ambiguous ones.
3. Optimize for fit, not volume (fewer, better).
4. Tailor per role; never fabricate.
5. Don't build on detection evasion.
6. Be ATS-honest: publish coverage, degrade to human handoff instead of mis-filling.

**Sources:** [Simplify Copilot](https://simplify.jobs/copilot) · [scale.jobs: LazyApply ban risk](https://scale.jobs/blog/lazyapply-risk-profile-banned-linkedin) · [JobRight review](https://jobhire.ai/blog/jobright-ai-review-and-decision-guide-2026) · [Careerflow autofill (allowlist, no bot)](https://help.careerflow.ai/en/articles/10008754-using-the-autofill-feature) · [Hirewell: AI hiring arms race](https://talentinsights.hirewell.com/blog/ai-hiring-arms-race-workslop-resume-fraud-2026)

## D. Quality gating + grounded answer drafting

**Finding:** Gate deterministically first, then with an LLM judge; ground answers in a structured profile.

**Fit gate (compute in order):**
1. **Deterministic knock-outs** (booleans → NO-GO): unmet must-have (e.g., "5+ yrs X", clearance), comp below floor, location/work-mode mismatch, gross seniority/title-family mismatch. Much of this already exists in career-ops's location/comp filters.
2. **Keyword coverage %** (Jobscan-style): extract JD skills (NER + synonym/taxonomy expansion), hard-skill-weighted match vs. resume. Target **75-80%**; flag **>88%** as keyword-stuffing. Explainable number.
3. **LLM-as-judge composite:** isolated per-dimension calls (must-haves met, seniority match, domain relevance, title-family, evidence strength), 1-5 anchored, **low temperature, structured JSON, "Unknown" escape** to prevent score inflation. Judge from a **different model family** than the resume drafter.

**Go/no-go rule:** proceed only if passes knock-outs **AND** coverage ≥ ~75% **AND** LLM composite ≥ ~70/100 **AND** resume already tailored. Requiring both a lexical floor and a semantic floor guards each method's blind spot (stuffing fools lexical; hallucinated relevance fools the judge). Borderline (within ~5-10 pts) → flag for human.

**Grounded answer drafting:**
- **Profile-as-ground-truth** the LLM may quote from but never exceed: employment history (with dates), skills ledger (skill → evidence pointer → years/level), canonical metrics table (atomic citable facts), projects (problem/action/result/tech), positioning (motivations, target themes).
- **Compute derived facts in code** (years of experience, tenure) and inject values — never let the model do arithmetic.
- Prompt rule: "use ONLY facts in the profile block; if a required fact is missing, output `NEEDS_HUMAN` with the missing fact." Require **per-sentence source tags**; run a **second-pass groundedness check** before surfacing.
- Respect per-field length limits; first-person, plain tone, no clichés.

**Sources:** [Jobscan match-rate calc](https://support.jobscan.co/hc/en-us/articles/360055995534-How-is-the-resume-match-rate-calculated) · [Jobscan target band](https://www.jobscan.co/blog/what-jobscan-match-rate-should-i-aim-for/) · [Anthropic: demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) · [futureagi: LLM-as-judge 2026](https://futureagi.com/blog/llm-as-judge-best-practices-2026) · [DeepMind FACTS Grounding](https://deepmind.google/blog/facts-grounding-a-new-benchmark-for-evaluating-the-factuality-of-large-language-models/) · [conSultantBERT (semantic match)](https://arxiv.org/pdf/2109.06501)

---

# Part 2 — Build Plan: extending career-ops

## Design principles (non-negotiable)

1. **Pre-fill only. Never auto-submit.** Human reviews, solves CAPTCHAs, clicks Submit.
2. **Real browser, real session.** No headless, no fingerprint spoofing, no proxies, no CAPTCHA solvers.
3. **LinkedIn/Indeed are hands-off.** Automate pre-fill only on Ashby/Greenhouse/Lever + Workday standard fields.
4. **Truthful by construction.** Profile-as-ground-truth; code-computed derived facts; `NEEDS_HUMAN` for anything unsupported; groundedness check before surfacing.
5. **Fit over volume.** The gate files fewer, better applications.
6. **Fail loud, not silent.** Unknown ATS / exotic widget / low-confidence answer → hand off to human, never mis-fill.

## How it layers onto the existing pipeline

Today's flow (in `run-daily.sh`): `enumerate → decide (manifest) → verify/rescue → dedup (1.6) → resume fan-out → assemble APPLY-TODAY.md`. The manifest row already carries `{company, slug, role, url, fit, archetype, master_path, existing_pdf}`. We extend it:

```
Phase 1.6  dedup (existing)
Phase 1.7  FIT-GATE (new)        → annotate each row with gate:{knockouts, coverage, llm_fit, verdict}
Phase 2    resume fan-out         → build only for GO/REVIEW rows (saves resume-build cost)
Phase 3    assemble APPLY-TODAY   → existing
Phase 3.5  ANSWER-DRAFT (new)     → per GO role: fetch form questions, draft grounded answers → application packet
                                     (nightly, headless-safe: only reads forms + drafts text, no submission)
--- interactive, on-demand (NOT in the nightly headless run) ---
apply-assist <role>  PRE-FILL DRIVER (new, Playwright MCP) → drives the candidate's real browser, fills fields,
                                     uploads resume, fills drafted answers, STOPS. Human reviews + submits.
```

## New modules

### 1. `data/profile-truth.yml` — profile-as-ground-truth
Machine-readable, the only source answers may draw from. Extends the existing `data/profile.yml`.
- `employment[]`: {company, title, start, end, bullets[]} — dates enable code-computed tenure.
- `skills[]`: {name, aliases[], evidence_role, years, level}.
- `metrics[]`: atomic quantified facts ("+35% sessions from homepage redesign", "re-attributed ~40% of Direct deals", "11,600+ lifecycle emails").
- `projects[]`: {name, problem, action, result, tech[]}.
- `positioning`: motivations, target themes, "why AI-native" narrative seeds.
- **Seed it from the candidate's real record** (the resume masters in `resume-2026/` + this conversation's Q&A answers are already good raw material).

### 2. `assess-fit.mjs` — the fit gate (Phase 1.7)
Input: manifest + JD text (fetch from `url`) + tailored resume + `profile-truth.yml`.
- Deterministic knock-outs (reuse career-ops's comp-floor/location logic; add must-have parser + seniority/title-family map).
- Keyword coverage %: JD skill extraction (NER + `skills[].aliases` synonym expansion) vs. resume tokens; hard-skill-weighted.
- LLM judge: 5 isolated per-dimension calls via a `claude -p` child (same `nest()` helper as `run-daily.sh`), JSON out, low temp, "Unknown" escape, judge model ≠ drafter model family.
- Writes `gate:{coverage, llm_fit, verdict: GO|REVIEW|NO-GO, reasons[]}` back into the manifest. NO-GO rows drop out before resume-building.

### 3. `draft-answers.mjs` — grounded question drafting (Phase 3.5)
For each GO/REVIEW role:
- Get the form's questions. **Two sources:** (a) for Ashby/Greenhouse/Lever, the read APIs already return the application form's custom questions/field IDs (no login needed); (b) fallback — a Playwright read-only pass on the apply URL to snapshot the form fields.
- Draft each answer grounded in `profile-truth.yml`; derived facts (years-of-X) computed in code and injected; per-sentence source tags; `NEEDS_HUMAN` for anything unsupported.
- Second-pass groundedness check (a separate `claude -p` verifier flags any claim not traceable to the profile).
- Emit an **application packet**: `output/packets/<stamp>/<slug>.md` (or extend the APPLY-TODAY note) containing: gate summary (scores + reasons), resume path, standard field map (name/email/phone/links from profile), and each question → drafted answer → source facts → flags.

### 4. `apply-assist.mjs` — the pre-fill driver (interactive, Playwright MCP)
Runs on-demand during the candidate's apply session, driving his **real, logged-in browser** via the Playwright MCP already available:
- `browser_navigate` to the apply URL → `browser_snapshot` to read the form.
- Detect ATS (URL pattern) → load the per-ATS **field-map profile** (Ashby/Greenhouse/Lever have stable form structures).
- Fill standard fields (`browser_fill_form` / `browser_type`), upload the resume (`browser_file_upload`), fill drafted answers into matching questions.
- **STOP.** Surface a review checklist (filled fields, flagged `NEEDS_HUMAN` questions at top, gate rationale). the candidate verifies, solves any CAPTCHA, clicks Submit himself.
- On his submit, prompt him to confirm → append the URL to `applied-urls.txt` (and flip the APPLY-TODAY checkbox) so the existing dedup records it.
- Unknown ATS / exotic widget → stop and hand off with a clear "fill this manually" note.

### 5. Safety rails module (shared)
- Platform allowlist: `{ashby, greenhouse, lever, workday-standard}`; hard deny `{linkedin, indeed}`.
- No-submit assertion in the driver (the code path that would click a submit button is absent by design).
- Volume is naturally human-paced (manual submit). Optionally a soft daily cap warning.
- Groundedness gate: any answer failing the second-pass check is withheld and flagged, never pre-filled silently.

## Phased rollout (each phase independently useful)

- **Phase 1 — Content only (zero browser risk, ~fastest ROI).** `profile-truth.yml` + `assess-fit.mjs` + `draft-answers.mjs`. Output: per-role packets with fit scores and ready-to-paste, grounded answers. This automates exactly what we did by hand for Goldsky / GC AI / Exa this session. the candidate copies answers into forms manually. **Recommend starting here.**
- **Phase 2 — Pre-fill driver for light ATS.** `apply-assist.mjs` on Ashby/Greenhouse/Lever, stop-before-submit, real browser. Removes the typing/upload drudgery; human still submits.
- **Phase 3 — Workday standard fields + calibration.** Add Workday's stable fields; stand up a small labeled gold-set of apply→response outcomes and recalibrate the gate thresholds (Cohen's kappa ≥ 0.6, re-check ~every 60 days for judge drift).

## Integration touchpoints (concrete)

- **Manifest** (`output/queue-<stamp>.json`): +`gate` object per row; NO-GO rows filtered before Phase 2.
- **`run-daily.sh`**: insert Phase 1.7 (assess-fit) after 1.6; Phase 3.5 (draft-answers) after assemble. Both use the existing `nest()` `claude -p` helper and honor `RUN_STAMP`.
- **`applied-urls.txt` / dedup**: the driver appends applied URLs on confirmed submit — same ledger the existing `applied-keys.mjs` reads, so applied roles never resurface.
- **Playwright MCP**: already connected this session; the driver uses `browser_navigate/snapshot/fill_form/type/file_upload`. Runs interactively, not in the headless nightly.
- **Resumes**: unchanged — the gate just decides which roles reach the resume fan-out.

---

## Limitations & Open Questions

- **Jobscan's exact weighting is proprietary** — coverage % is an approximation of a Jobscan-style number, not a replica. (UNCERTAIN)
- **Gate thresholds (75-80% coverage, 70/100 fit) are INFERRED starting points** — must be recalibrated against the candidate's real apply→response data.
- **Ashby/Greenhouse/Lever read APIs expose the form's custom questions**, but coverage of *every* question type (file, multi-select, conditional) via the read API vs. a Playwright form-read needs a spike. (UNCERTAIN)
- **Per-ATS field-map maintenance** is real ongoing work; ATS UI changes break selectors. Mitigate with the snapshot-first approach (read the live form each time) rather than hard-coded selectors.
- **ToS caveat:** even assistive pre-fill may exceed some sites' ToS; the human-submits-in-own-session posture is the defensible line, and LinkedIn/Indeed stay fully hands-off.

## References (external)

Ashby: [applicationForm.submit](https://developers.ashbyhq.com/reference/applicationformsubmit) · [posting API](https://developers.ashbyhq.com/docs/public-job-posting-api) — Greenhouse: [job-board applications](https://github.com/grnhse/greenhouse-api-docs/blob/master/source/includes/job-board/_applications.md) — Lever: [postings-api](https://github.com/lever/postings-api) — Workday: [CXS shape](https://jobspipe.dev/blog/workday-api-guide) · [StepStone ATSi Apply](https://support.greenhouse.io/hc/en-us/articles/360024351872-StepStone-ATSi-Apply-integration) — Detection: [Castle](https://blog.castle.io/how-to-detect-headless-chrome-bots-instrumented-with-playwright/) · [DataDome CDP](https://datadome.co/threat-research/how-new-headless-chrome-the-cdp-signal-are-impacting-bot-detection/) — LinkedIn ToS: [policy](https://www.linkedin.com/help/linkedin/answer/a1340567) — Tools: [Simplify](https://simplify.jobs/copilot) · [LazyApply ban risk](https://scale.jobs/blog/lazyapply-risk-profile-banned-linkedin) · [Careerflow](https://help.careerflow.ai/en/articles/10008754-using-the-autofill-feature) — Gating/eval: [Anthropic evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) · [futureagi LLM-as-judge](https://futureagi.com/blog/llm-as-judge-best-practices-2026) · [Jobscan match rate](https://www.jobscan.co/blog/what-jobscan-match-rate-should-i-aim-for/) · [FACTS Grounding](https://deepmind.google/blog/facts-grounding-a-new-benchmark-for-evaluating-the-factuality-of-large-language-models/)
