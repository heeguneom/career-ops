#!/usr/bin/env node
// Overnight deterministic pre-fill. For each GO role in a manifest, opens a tab in the persistent Chrome and
// fills standard fields + resume + EEO + Bay-Area + grounded packet answers, leaving the tab OPEN (no submit).
// Near-zero tokens: pure Playwright, no LLM at drive time. Writes a REVIEW-NOTES.md of what it left for the candidate.
//   node prefill.mjs <manifest.json> [--cap 30]
// Skips NO-GO gate rows, non-{ashby,greenhouse,lever} hosts, and never clicks submit or legal-acknowledgment boxes.
import { getContext } from './browser.mjs';
import { readFileSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MF = process.argv[2];
const CAP = Number((process.argv.includes('--cap') ? process.argv[process.argv.indexOf('--cap') + 1] : 30)) || 30;
if (!MF || !existsSync(MF)) { console.error('usage: prefill.mjs <manifest.json> [--cap N]'); process.exit(2); }

const P = JSON.parse(readFileSync(path.join(HERE, 'data/profile-truth.json'), 'utf8'));
const id = P.identity, sa = P.standard_answers;
const nameParts = id.name.split(' '); const FIRST = nameParts[0]; const LAST = nameParts.slice(1).join(' ');

function resolveSalary(comp) {
  const nums = [...String(comp || '').matchAll(/\$?\s*(\d{2,3})(?:,\d{3}|000)?\s*k?/gi)].map(m => Number(m[1])).filter(n => n >= 50 && n <= 900);
  const top = nums.length ? Math.max(...nums) : 0;
  return top >= 160 ? `$160K - $${top}K` : '$160K - $200K';
}
function findResume(company) { try { return execFileSync('node', [path.join(HERE, 'find-resume.mjs'), company], { encoding: 'utf8' }).trim(); } catch { return ''; } }
// Resolve the resume the MANIFEST assigned this role — critical now that 🟡 roles reuse an archetype PDF
// (named by archetype, not company), which the company-name search would miss.
//   1) role.existing_pdf (🟡 archetype or a reused tailored PDF)
//   2) the fresh build this run: output/Candidate-Resume-<slug>.pdf  (slug = company sans non-alnum)
//   3) fall back to the company-name library search
function resolveResume(role) {
  if (role.existing_pdf && existsSync(role.existing_pdf)) return role.existing_pdf;
  const slug = String(role.company || role.slug || '').replace(/[^A-Za-z0-9]/g, '');
  if (slug) { const built = path.join(HERE, 'output', `Candidate-Resume-${slug}.pdf`); if (existsSync(built)) return built; }
  return findResume(role.company || role.slug);
}

// parse a packet's grounded answers into {why, project, ai, years}
function packetAnswers(company) {
  const base = path.join(HERE, 'output/packets');
  if (!existsSync(base)) return {};
  const slug = company.toLowerCase().replace(/[^a-z0-9]/g, '');
  let best = null;
  for (const day of readdirSync(base)) {
    const dd = path.join(base, day); let files = []; try { files = readdirSync(dd); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.md')) continue;
      const k = f.replace(/\.md$/, '').replace(/-[0-9a-f]{6,8}$/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (k === slug || (slug.length >= 4 && (k.includes(slug) || slug.includes(k)))) {
        const p = path.join(dd, f), m = statSync(p).mtimeMs; if (!best || m > best.m) best = { p, m };
      }
    }
  }
  if (!best) return {};
  const c = readFileSync(best.p, 'utf8');
  const seg = c.slice(c.indexOf('## Answers'), c.indexOf('## Resume') >= 0 ? c.indexOf('## Resume') : undefined);
  const out = {};
  for (const m of seg.matchAll(/\*\*(.+?)\*\*\s*\n([\s\S]*?)(?=\n\s*(?:\[?sources|\*\*|##|$))/g)) {
    const q = m[1].toLowerCase(), a = m[2].trim();
    if (!a) continue;
    if (/why|excite|interest|motivat/.test(q)) out.why = a;
    else if (/project|proud|built|accomplish/.test(q)) out.project = a;
    else if (/using ai|use ai|ai in your/.test(q)) out.ai = a;
    else if (/years|experience/.test(q)) out.years = a;
  }
  return out;
}

const atsOf = h => /ashbyhq\.com/.test(h) ? 'ashby' : /greenhouse\.io/.test(h) ? 'greenhouse' : /lever\.co/.test(h) ? 'lever' : 'other';

// ---- generic fillers (label-based, defensive) ----
async function fillText(page, re, value, notes, label) {
  if (!value || value === 'NEEDS_HUMAN') return;
  for (const loc of [page.getByLabel(re), page.getByRole('textbox', { name: re })]) {
    try { const el = loc.first(); if (await el.count() && await el.isVisible()) { await el.fill(String(value)); return; } } catch {}
  }
}
async function selectCombo(page, labelRe, optionText, notes, label) {
  try {
    const combo = page.getByRole('combobox', { name: labelRe }).first();
    if (!(await combo.count())) return;
    await combo.click(); await page.waitForTimeout(250);
    let opt = page.getByRole('option', { name: optionText, exact: false }).first();
    if (await opt.count()) { await opt.click(); return; }
    await combo.fill(optionText); await page.waitForTimeout(250);
    opt = page.getByRole('option').first();
    if (await opt.count()) { await opt.click(); return; }
    notes.push(`could not select "${label}" = ${optionText}`);
  } catch { notes.push(`error selecting "${label}"`); }
}
async function clickYesNo(page, questionRe, answer, notes, label) {
  try {
    // smallest field wrapper that contains BOTH the question text and a Yes/No button (most specific)
    const wrap = page.locator('div').filter({ has: page.getByText(questionRe) }).filter({ has: page.getByRole('button', { name: /^(Yes|No)$/ }) }).last();
    let btn = wrap.getByRole('button', { name: new RegExp(`^${answer}$`, 'i') }).first();
    if (!(await btn.count())) { const g = page.getByRole('group', { name: questionRe }).first(); if (await g.count()) btn = g.getByRole('button', { name: new RegExp(`^${answer}$`, 'i') }).first(); }
    if (await btn.count()) { await btn.click(); return true; }
    notes.push(`could not set "${label}" = ${answer} (set it manually)`);
  } catch { notes.push(`error on "${label}" (set ${answer} manually)`); }
  return false;
}

async function fillRole(context, role) {
  const notes = [];
  const url = role.url + (atsOf(new URL(role.url).hostname) === 'ashby' ? '/application' : '');
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    // wait for the application form to actually render — Ashby is a SPA and loads fields late; without this
    // some forms get only partially filled (race). Wait for a real form input, then settle.
    try { await page.getByRole('textbox').first().waitFor({ state: 'visible', timeout: 20000 }); } catch {}
    // wait for the Submit button = the WHOLE form (incl. slow-rendering fields like location) has mounted.
    // This fixes forms that were only partially filled because fields appeared after the initial fill pass.
    try { await page.getByRole('button', { name: /submit application|^submit$/i }).first().waitFor({ state: 'visible', timeout: 15000 }); } catch {}
    await page.waitForTimeout(1200);
    const ats = atsOf(new URL(role.url).hostname);
    const resume = resolveResume(role);
    const ans = packetAnswers(role.company || role.slug);

    // standard text fields (name is ATS-shaped: Ashby uses one Full/Legal Name; Greenhouse uses First/Last)
    if (ats === 'ashby') {
      // Ashby exposes stable system-field names — far more reliable than label matching across form variants
      try { const n = page.locator('input[name="_systemfield_name"]').first(); if (await n.count()) await n.fill(id.name); } catch {}
      try { const e = page.locator('input[name="_systemfield_email"]').first(); if (await e.count()) await e.fill(id.email); } catch {}
      await fillText(page, /legal name|full name|^name$|your name/i, id.name, notes);
      await fillText(page, /preferred first name|^first name/i, FIRST, notes);
      await fillText(page, /preferred last name|^last name/i, LAST, notes);
      await fillText(page, /preferred name/i, FIRST, notes);
    } else {
      await fillText(page, /first name/i, FIRST, notes);
      await fillText(page, /last name/i, LAST, notes);
    }
    await fillText(page, /^email/i, id.email, notes);
    await fillText(page, /phone/i, id.phone, notes);
    await fillText(page, /linkedin/i, id.linkedin, notes);
    await fillText(page, /portfolio|website|personal (site|website)/i, id.portfolio, notes);
    await fillText(page, /github/i, 'https://github.com/candidateeom', notes);
    await fillText(page, /desired salary|salary (range|expectation)|compensation expectation/i, resolveSalary(role.comp), notes);
    await fillText(page, /legal address|current address|street address|mailing address/i, sa.legal_address, notes);
    await fillText(page, /current.*employer|most recent employer|current company/i, sa.current_employer, notes);
    await fillText(page, /university|school attended|college attended/i, sa.university, notes);
    await fillText(page, /pronoun/i, sa.pronouns, notes);
    await fillText(page, /how did you hear|where did you hear|hear about|referral source/i, sa.referral_source, notes);
    await fillText(page, /twitter|x \/ twitter|x profile/i, sa.twitter, notes);

    // resume upload (works for Greenhouse hidden input + Ashby)
    if (resume) {
      try { const fi = page.locator('input[type=file]').first(); if (await fi.count()) await fi.setInputFiles(resume); else notes.push('resume: no file input found (attach manually)'); }
      catch { notes.push('resume: upload failed (attach manually)'); }
    } else notes.push('resume: none found for this company');

    // work-auth / sponsorship / Bay-Area (Ashby buttons; Greenhouse dropdowns)
    if (ats === 'ashby') {   // Ashby Yes/No are buttons
      await clickYesNo(page, /authorized to work/i, 'Yes', notes, 'work authorization');
      await clickYesNo(page, /at least 18/i, 'Yes', notes, 'age 18+');
      await clickYesNo(page, /require (work )?sponsorship|sponsorship.*visa/i, 'No', notes, 'sponsorship');
      await clickYesNo(page, /located in.*(san francisco|nyc|bay area)|willing to relocat/i, 'Yes', notes, 'located / relocate');
      await clickYesNo(page, /(work on-?site|work from|hybrid|commit to).*(office|san francisco|bay area|nyc|mountain view)/i, 'Yes', notes, 'onsite / hybrid Bay Area');
      notes.push('start-date picker + arbitration/legal checkboxes: LEFT FOR YOU');
    } else {   // Greenhouse/Lever Yes/No are react-select dropdowns
      await selectCombo(page, /require (work )?sponsorship|sponsorship.*visa/i, 'No', notes, 'sponsorship');
      await selectCombo(page, /(hybrid|work on-?site|commit to|work from).*(office|bay area|san francisco|mountain view)/i, 'Yes', notes, 'onsite / hybrid Bay Area');
      await selectCombo(page, /located in.*(san francisco|nyc|bay area)|willing to relocat/i, 'Yes', notes, 'located / relocate');
    }

    // EEO (react-select on Greenhouse; radios on Ashby handled below)
    await selectCombo(page, /^gender/i, sa.eeo_gender, notes, 'gender');
    await selectCombo(page, /hispanic|latino/i, 'No', notes, 'hispanic/latino');
    await selectCombo(page, /veteran/i, 'I am not a protected veteran', notes, 'veteran');
    // Ashby EEO uses radios
    if (ats === 'ashby') {
      for (const [re, val] of [[/gender/i, 'Male'], [/race/i, 'Asian (Not Hispanic or Latino)'], [/veteran/i, 'I am not a protected veteran']]) {
        try { const r = page.getByRole('radio', { name: val, exact: false }).first(); if (await r.count()) await r.click(); } catch {}
      }
    }
    notes.push('disability status: LEFT FOR YOU (voluntary)');

    // location (autocomplete — best effort, usually needs manual pick)
    try {
      const loc = page.getByRole('combobox', { name: /location|currently located|where are you/i }).first();
      await loc.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
      if (await loc.count()) {
        await loc.click(); await loc.fill('San Francisco'); await page.waitForTimeout(1600);
        let opt = page.getByRole('option', { name: /san francisco, (california|ca)/i }).first();
        if (!(await opt.count())) opt = page.getByRole('option').first();
        if (await opt.count()) await opt.click();
        else { await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); }
      }
    } catch {}
    notes.push('location: verify it locked to San Francisco (autocomplete is finicky)');

    // custom-question answers (textareas), keyword-matched to packet answers
    try {
      const areas = await page.getByRole('textbox').all();
      for (const a of areas) {
        let name = ''; try { name = (await a.getAttribute('aria-label')) || (await a.getAttribute('name')) || ''; } catch {}
        const q = name.toLowerCase();
        const val = /why|excite|interest|motivat/.test(q) ? ans.why
          : /project|proud|built/.test(q) ? ans.project
          : /ai tool|what ai|use ai|using ai|ai in your|ai you|ai.*(using|use)/.test(q) ? ans.ai : null;
        if (val) { try { if (!(await a.inputValue())) await a.fill(val); } catch {} }
      }
    } catch {}

    notes.push('DO NOT auto-submitted — review and submit yourself.');
  } catch (e) {
    notes.push('PAGE ERROR: ' + String(e.message || e).slice(0, 120));
  }
  return { company: role.company || role.slug, role: role.role, url: role.url, notes };
}

// ---- main ----
const m = JSON.parse(readFileSync(MF, 'utf8'));
let queue = (m.queue || []).filter(r => r?.url && (r.gate?.verdict !== 'NO-GO'));
queue = queue.filter(r => ['ashby', 'greenhouse', 'lever'].includes(atsOf(new URL(r.url).hostname))).slice(0, CAP);
console.log(`prefill: ${queue.length} roles (cap ${CAP}), leaving tabs open`);

const { context } = await getContext();
const report = [];
for (const [i, role] of queue.entries()) {
  console.log(`  [${i + 1}/${queue.length}] ${role.company} — ${role.role}`);
  report.push(await fillRole(context, role));
}

// write review notes
const stamp = m.date || 'run';
const lines = [`# Pre-fill Review Notes — ${stamp}`, '', `${report.length} tabs pre-filled and left open. Review each, fix the flagged items, and Submit yourself.`, ''];
for (const r of report) { lines.push(`## ${r.company} — ${r.role}`, r.url, ...r.notes.map(n => `- ${n}`), ''); }
const out = path.join(HERE, `output/prefill-notes-${stamp}.md`);
writeFileSync(out, lines.join('\n'));
console.log(`done. notes -> ${out}. Chrome left running with ${report.length} tabs.`);
process.exit(0);
