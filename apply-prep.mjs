#!/usr/bin/env node
// Phase-2 prep: assemble the FILL SPEC for a role — everything the browser pre-fill drive needs, in one place.
//   node apply-prep.mjs --url <apply-url> [--packet <path>]
// Deterministic (no LLM, no browser). Prints a markdown fill-spec to stdout.
// Enforces the platform allowlist: Ashby/Greenhouse/Lever/Workday OK; LinkedIn/Indeed => hands-off (exit 3).
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, d = null) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const URL_ = opt('--url');
if (!URL_) { console.error('usage: apply-prep.mjs --url <apply-url> [--packet <path>]'); process.exit(2); }

const host = new URL(URL_).hostname;
const ats = /ashbyhq\.com/.test(host) ? 'ashby'
  : /greenhouse\.io/.test(host) ? 'greenhouse'
  : /lever\.co/.test(host) ? 'lever'
  : /myworkdayjobs\.com/.test(host) ? 'workday'
  : /linkedin\.com/.test(host) ? 'linkedin'
  : /indeed\.com/.test(host) ? 'indeed' : 'unknown';

if (ats === 'linkedin' || ats === 'indeed') {
  console.error(`HANDS-OFF: ${ats} is on the do-not-automate list (ToS + heavy bot detection). Apply here manually.`);
  process.exit(3);
}

// JD + metadata (reuse fetch-jd.mjs)
let jd = {};
try { jd = JSON.parse(execFileSync('node', [join(HERE, 'fetch-jd.mjs'), URL_], { encoding: 'utf8' })); } catch (e) { jd = { error: String(e) }; }
const company = jd.company || host, title = jd.title || '', comp = jd.comp || '', location = jd.location || '';

// standard fields from ground truth
const P = JSON.parse(readFileSync(join(HERE, 'data/profile-truth.json'), 'utf8'));
const id = P.identity, sa = P.standard_answers;

// resolve the salary rule to a concrete, form-ready value using the posting's range (floor-safe)
function resolveSalary(compStr) {
  const nums = [...String(compStr).matchAll(/\$?\s*(\d{2,3})(?:,\d{3}|000)?\s*k?/gi)]
    .map(m => Number(m[1])).filter(n => n >= 50 && n <= 900);
  const top = nums.length ? Math.max(...nums) : 0;
  if (top >= 160) return `$160K - $${top}K (aligned to posting range)`;
  if (top > 0) return `$160K - $200K (posting tops at ~$${top}K, below target — state target)`;
  return '$160K - $200K (posting: not stated)';
}
const std = [
  ['Full name', id.name], ['Email', id.email], ['Phone', id.phone], ['Location', id.location],
  ['LinkedIn', id.linkedin], ['Portfolio / GitHub', id.portfolio],
  ['Work authorization', id.work_authorization], ['US citizen / status', id.us_citizen],
  ['Require sponsorship?', sa.sponsorship_required], ['Willing to relocate?', id.willing_to_relocate],
  ['Salary expectation', resolveSalary(comp)],
  ['Notice period', sa.notice_period], ['Security clearance', id.security_clearance],
  ['Can work from a Bay Area office (onsite/hybrid)', 'Yes'],
  ['EEO — Gender', sa.eeo_gender], ['EEO — Race/Ethnicity', sa.eeo_race_ethnicity],
  ['EEO — Veteran status', sa.eeo_veteran_status], ['EEO — Disability', sa.eeo_disability]
];

// resume (reuse find-resume.mjs)
let resume = '';
try { resume = execFileSync('node', [join(HERE, 'find-resume.mjs'), company], { encoding: 'utf8' }).trim(); } catch {}

// packet answers: use --packet, else most-recent output/packets/*/<slug>*.md
function findPacket() {
  if (opt('--packet') && existsSync(opt('--packet'))) return opt('--packet');
  const base = join(HERE, 'output/packets');
  if (!existsSync(base)) return null;
  const slug = company.toLowerCase().replace(/[^a-z0-9]/g, '');
  let best = null;
  for (const day of readdirSync(base)) {
    const dd = join(base, day); let files = []; try { files = readdirSync(dd); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.md')) continue;
      const k = f.replace(/\.md$/, '').replace(/-[0-9a-f]{6,8}$/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (k === slug || (slug.length >= 4 && (k.includes(slug) || slug.includes(k)))) {
        const p = join(dd, f), m = statSync(p).mtimeMs;
        if (!best || m > best.m) best = { p, m };
      }
    }
  }
  return best ? best.p : null;
}
const packetPath = findPacket();
let answers = '';
if (packetPath) {
  const c = readFileSync(packetPath, 'utf8');
  const s = c.indexOf('## Answers'); const e = c.indexOf('## Resume');
  if (s >= 0) answers = c.slice(s, e > s ? e : undefined).trim();
}

// ---- emit fill spec ----
const L = [];
L.push(`# FILL SPEC — ${company}: ${title}`);
L.push(`ATS: **${ats}**  |  Location: ${location || 'n/a'}  |  Posted comp: ${comp || 'not stated'}`);
L.push(`Apply URL: ${URL_}`);
if (ats === 'workday') L.push(`\n> Workday: multi-step + usually requires account creation. Pre-fill standard fields only; expect to hand off the long tail.`);
if (ats === 'unknown') L.push(`\n> Unknown ATS host — no field map. Drive with snapshot-first mapping and hand off anything ambiguous.`);
if (!resume) L.push(`\n> ⚠️ No tailored resume PDF found for "${company}" — run draft-packet/resume build, or upload manually.`);
if (!packetPath) L.push(`\n> ⚠️ No packet found for "${company}" — run ./draft-packet.sh --url "${URL_}" first to get grounded answers.`);

L.push(`\n## Standard fields (fill these)`);
L.push(`| Field | Value |`); L.push(`| --- | --- |`);
for (const [k, v] of std) L.push(`| ${k} | ${String(v || 'NEEDS_HUMAN').replace(/\n/g, ' ')} |`);

L.push(`\n## Resume to upload`);
L.push(resume || 'NEEDS_HUMAN - no resume found');

L.push(`\n## Answers to custom questions`);
L.push(answers || '(no packet — generate one with draft-packet.sh first)');

L.push(`\n## Drive rules (reminder)`);
L.push(`- Fill fields + upload resume. **Do NOT click Submit/Apply-final.** Human reviews and submits.`);
L.push(`- Skip/flag any field whose value is NEEDS_HUMAN. If a CAPTCHA appears, stop and let the human solve it.`);
L.push(`- If a field can't be confidently mapped, leave it and flag it in the review checklist.`);

process.stdout.write(L.join('\n') + '\n');
