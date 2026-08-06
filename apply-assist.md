# Apply-Assist Drive Runbook (Phase 2)

The browser pre-fill **drive** is an interactive agent action performed with the Playwright MCP tools while the candidate watches his own browser. This runbook is the procedure. It never submits.

## Preconditions
1. **Browser free.** The Playwright MCP browser must not be locked by another Chrome window. If `browser_navigate` returns "Browser is already in use", stop and ask the candidate to close the other Chrome window using the Playwright profile.
2. **Logged in.** the candidate should already be signed into the ATS if the role needs it (usually not for Ashby/Greenhouse/Lever).
3. **Fill spec ready.** Run `./apply-assist.sh --url <url>` (or `node apply-prep.mjs --url <url>`) to get the FILL SPEC: standard fields, resume path, and the grounded answers.
4. **Platform allowed.** Ashby / Greenhouse / Lever / Workday-standard only. **LinkedIn / Indeed = refuse** (apply-prep exits 3).

## Drive steps
1. `browser_navigate` to the apply URL (the `/application` form page for Ashby).
2. `browser_snapshot` — read the live form. Confirm the company + role match the fill spec (guard against a wrong/expired listing).
3. **Fill standard fields** — map each snapshot input to a fill-spec value with `browser_fill_form` (batch) or `browser_type`. Use the exact values from the spec. Skip any field whose value is `NEEDS_HUMAN`.
4. **Upload the resume** — `browser_file_upload` with the fill-spec resume path onto the resume field.
5. **Answer custom questions** — for each question the form shows, paste the matching grounded answer from the spec. If the form's question has no matching drafted answer, or the answer is `NEEDS_HUMAN`, **leave it blank and flag it**.
5b. **Voluntary EEO / demographic self-ID** — fill from the fill spec's EEO values (Gender, Race/Ethnicity, Veteran status). Disability is `NEEDS_HUMAN` (leave). These are the candidate's saved standardized choices — fill them, don't ask again.
5c. **Onsite / Bay Area questions** — "Can you work from our <city> office N days/week?" → answer **Yes** when the office is anywhere in the SF Bay Area (Foster City, San Mateo, Palo Alto, Mountain View, Redwood City, SF, etc.), per profile `onsite_bay_area`. A NON-Bay-Area onsite requirement → leave blank and flag (relocation call).
6. **STOP.** Do not click Submit / Apply / Send. Take a final `browser_snapshot` (or screenshot only if debugging).
7. **Hand off with a review checklist:**
   - ✅ fields filled (list)
   - ⚠️ left blank / needs the candidate (list, with why: NEEDS_HUMAN, unmapped, exotic widget)
   - 🔒 CAPTCHA present? (the candidate solves)
   - "Review the form in your browser, fix the flagged items, then click Submit yourself."

## Hard rules
- **Never** click the final submit/apply button. The human makes that action in his own session — that is the entire safety model.
- **Never** use a CAPTCHA-solving service. If challenged, the human solves it.
- **Real browser, real session.** No headless, no fingerprint/user-agent spoofing, no proxies.
- **Fail loud.** Unknown ATS, exotic widget (custom date picker, conditional multi-step), or a field you can't confidently map → leave it and flag it. Never guess a knockout/screening answer.
- **Truth.** Only fill values from the fill spec (which comes from `profile-truth.json` + the grounded packet). Never invent.

## After the candidate submits (he tells you)
- Append the URL to `data/applied-urls.txt` (or run `./applied.sh <url>`) and flip the queue checkbox — feeds the dedup so it never resurfaces.
