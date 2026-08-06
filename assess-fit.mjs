#!/usr/bin/env node
// Deterministic fit gate (Phase 1 of the auto-assist layer). Pure Node, no deps, no LLM.
// Computes: hard knock-outs + Jobscan-style keyword coverage % from data/profile-truth.json.
// The LLM fit judgment is added later by draft-packet.sh; this module is the fast, explainable floor.
//
//   node assess-fit.mjs --jd <file|-> [--title "..."] [--comp "$160K-$200K"] [--location "San Francisco"] [--resume <md>] [--json]
//   echo "<jd text>" | node assess-fit.mjs --jd -   (read JD from stdin)
//
// CUSTOMIZE: every job-search-specific rule below is read from data/profile-truth.json ("gates" + "gaps").
// Defaults are generic/permissive so a fresh clone doesn't reject your roles. Set the gates to YOUR search.
//
// Exit code 0 always; verdict is in the output. Use --json for machine consumption.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));

// ---- args ----
const args = process.argv.slice(2);
const opt = (name, def = null) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };
const has = name => args.includes(name);
const JD_ARG = opt('--jd');
if (!JD_ARG) { console.error('usage: assess-fit.mjs --jd <file|-> [--title ..] [--comp ..] [--location ..] [--resume ..] [--json]'); process.exit(2); }

const jd = (JD_ARG === '-' ? readFileSync(0, 'utf8') : readFileSync(resolve(JD_ARG), 'utf8')).toLowerCase();
const title = (opt('--title', '') || '').toLowerCase();
const comp = opt('--comp', '') || '';
const location = (opt('--location', '') || '').toLowerCase();
const profile = JSON.parse(readFileSync(resolve(HERE, 'data/profile-truth.json'), 'utf8'));

// ---- config (all customizable; generic defaults if absent) ----
const G = profile.gates || {};
const COMP_FLOOR_K = Number.isFinite(G.comp_floor_k) ? G.comp_floor_k : 0;   // 0 = no comp floor
const COVERAGE_GO = G.coverage_go ?? 0.75;
const COVERAGE_REVIEW = G.coverage_review ?? 0.60;
// location_mode: "remote-anywhere" (default, no location knockouts) | "us-remote" (drop non-US) |
//                "metros" (keep keep_metros + remote, drop other specific-onsite locations)
const LOCATION_MODE = G.location_mode || 'remote-anywhere';
const KEEP_METROS = (G.keep_metros || []).map(s => s.toLowerCase());
const REMOTE_OK = G.remote_ok !== false;
const NONFIT_TITLE_TERMS = (G.nonfit_title_terms || []).map(s => s.toLowerCase()); // knock out these title words
const SWE_KNOCKOUT = !!G.swe_knockout;                                             // treat SWE titles as non-fit
const PROF_YEARS = Number.isFinite(G.years_experience) ? G.years_experience : 0;   // 0 = no seniority knockout
const GAP_LEXICON = profile.gaps || [];   // [{name, type:'hard'|'soft', aliases:[...]}] skills you LACK

// resume text = provided file, else a flattened corpus of everything you can legitimately claim
const resumeText = (opt('--resume')
  ? readFileSync(resolve(opt('--resume')), 'utf8')
  : [
      ...(profile.employment || []).flatMap(e => [e.title, e.company, e.company_desc, ...(e.bullets || [])]),
      ...(profile.skills || []).map(s => `${s.name} ${(s.aliases || []).join(' ')} ${s.evidence || ''}`),
      ...(profile.metrics || []).map(m => m.fact),
      ...(profile.projects || []).flatMap(p => [p.name, p.action, p.result, (p.tech || []).join(' ')])
    ].join(' \n ')
).toLowerCase();

// ---- keyword coverage (Jobscan-style, hard-skill weighted) ----
// A skill is "JD-relevant" if any alias appears in the JD. It's "matched" if it also appears in the resume corpus.
// GAP_LEXICON entries are skills you LACK: when the JD asks for one it lands in the denominator as "relevant but
// missing", lowering coverage and surfacing a real gap.
const hit = (text, terms) => terms.some(t => text.includes(t.toLowerCase()));
const relevant = [], matched = [], missing = [];
for (const s of [...(profile.skills || []), ...GAP_LEXICON]) {
  const terms = [s.name, ...(s.aliases || [])];
  if (!hit(jd, terms)) continue;                 // JD doesn't ask for this skill
  relevant.push(s);
  (hit(resumeText, terms) ? matched : missing).push(s);
}
const w = s => (s.type === 'hard' ? 2 : 1);
const denom = relevant.reduce((a, s) => a + w(s), 0);
const numer = matched.reduce((a, s) => a + w(s), 0);
const coverage = denom ? +(numer / denom).toFixed(3) : null;   // null = JD had no skills in our dictionary

// ---- deterministic knock-outs ----
const knockouts = [], flags = [];

// comp below floor (only if a floor is configured). Handles "$160K", "160k", "160000", ranges "100000-125000".
// Knock out only when the WHOLE range is below floor (max < floor); a range crossing the floor is kept.
if (COMP_FLOOR_K > 0) {
  const compKs = [...comp.replace(/,/g, '').matchAll(/\$?\s*(\d+(?:\.\d+)?)\s*(k)?/gi)]
    .map(m => { const n = parseFloat(m[1]); return m[2] ? n : (n >= 1000 ? n / 1000 : n); })
    .filter(n => n >= 20 && n <= 2000);
  const compMaxK = compKs.length ? Math.max(...compKs) : null;
  if (compMaxK !== null && compMaxK < COMP_FLOOR_K) knockouts.push(`comp_below_floor (max $${compMaxK}K < $${COMP_FLOOR_K}K)`);
}
const compKsAll = [...comp.replace(/,/g, '').matchAll(/\$?\s*(\d+(?:\.\d+)?)\s*(k)?/gi)]
  .map(m => { const n = parseFloat(m[1]); return m[2] ? n : (n >= 1000 ? n / 1000 : n); })
  .filter(n => n >= 20 && n <= 2000);
const compMinK = compKsAll.length ? Math.min(...compKsAll) : null;

// location knock-outs (only in us-remote / metros modes)
const US_STRONG = /united states|\bu\.?s\.?a?\.?\b|remote[\s\-–]*(us\b|u\.s|united states|usa|america)|,\s*(al|ak|az|ar|ca|co|ct|de|dc|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy)\b/i;
const NON_US = /\b(argentina|colombia|costa rica|mexico|canada|united kingdom|uk|england|scotland|ireland|germany|france|spain|netherlands|india|singapore|australia|japan|brazil|poland|portugal|philippines|romania|ukraine|nigeria|kenya|uae|israel|china|korea|taiwan|vietnam|indonesia|malaysia|thailand|new zealand|toronto|vancouver|montreal|london|dublin|berlin|munich|paris|madrid|barcelona|amsterdam|bangalore|bengaluru|hyderabad|mumbai|sydney|melbourne|tokyo|warsaw|lisbon|manila|dubai|tel aviv|shanghai|beijing|hong kong|seoul|bangkok|jakarta|emea|apac|latam|latin america|europe|asia)\b/i;
const REMOTE = /\bremote\b|anywhere|work from home|\bwfh\b|distributed|virtual/i;
if (location && (LOCATION_MODE === 'us-remote' || LOCATION_MODE === 'metros')) {
  if (NON_US.test(location) && !US_STRONG.test(location)) knockouts.push(`non_us_location (${location})`);
}
if (location && LOCATION_MODE === 'metros') {
  const inKeepMetro = KEEP_METROS.some(m => location.includes(m));
  const isSpecificOnsite = /,\s*[a-z]{2}\b/i.test(location) || /\b(new york|nyc|boston|austin|seattle|chicago|los angeles|denver|miami|atlanta|philadelphia|dallas|houston|phoenix|san diego|washington|portland)\b/i.test(location);
  if (isSpecificOnsite && !inKeepMetro && !(REMOTE_OK && REMOTE.test(location))) knockouts.push(`relocation_required (${location})`);
}

// clearance / citizenship must-haves (universal)
if (/security clearance|ts\/sci|secret clearance|polygraph/i.test(jd)) knockouts.push('security_clearance_required');
if (/u\.s\.?\s*citizen(ship)?\s*(required|only)|must be a u\.s\.? citizen/i.test(jd)) flags.push('us_citizenship_required (NEEDS_HUMAN)');

// years-of-experience must-have vs profile (only if years_experience configured > 0)
if (PROF_YEARS > 0) {
  const yearsReq = [...jd.matchAll(/(\d{1,2})\+?\s*(?:years|yrs)/g)].map(m => Number(m[1])).filter(n => n <= 25);
  const maxYears = yearsReq.length ? Math.max(...yearsReq) : 0;
  if (maxYears >= PROF_YEARS + 3) knockouts.push(`seniority_years (JD wants ${maxYears}+ yrs, profile ~${PROF_YEARS})`);
  else if (maxYears > PROF_YEARS) flags.push(`years_stretch (JD ${maxYears}+ vs ~${PROF_YEARS})`);
}

// junior-role knock-out (universal; almost nobody targeting a real role wants these)
if (/\bintern\b|internship|new grad|entry level/i.test(title + ' ' + jd)) knockouts.push('junior_role');

// optional: treat traditional software-engineering titles as non-fit (set gates.swe_knockout: true)
if (SWE_KNOCKOUT && /\b(product|software|platform|systems|infrastructure|backend|back-end|frontend|front-end|full.?stack)\s+engineer\b/i.test(title))
  knockouts.push('swe_role (gates.swe_knockout is on)');

// optional: knock out titles containing your configured non-fit terms (e.g. adjacent roles a listing title can mask)
if (NONFIT_TITLE_TERMS.length) {
  const hitTerm = NONFIT_TITLE_TERMS.find(t => title.includes(t));
  if (hitTerm) knockouts.push(`nonfit_role (title contains "${hitTerm}" — in gates.nonfit_title_terms)`);
}

// ---- verdict ----
let verdict;
if (knockouts.length) verdict = 'NO-GO';
else if (coverage === null) verdict = 'REVIEW';                       // couldn't score; needs a human/LLM look
else if (coverage >= COVERAGE_GO && !flags.length) verdict = 'GO';
else if (coverage >= COVERAGE_REVIEW) verdict = 'REVIEW';
else verdict = 'NO-GO';

const missingHard = missing.filter(s => s.type === 'hard').map(s => s.name);
const result = {
  verdict,
  coverage,
  coverage_pct: coverage === null ? null : Math.round(coverage * 100),
  matched: matched.map(s => s.name),
  missing_hard_skills: missingHard,
  knockouts,
  flags,
  comp_min_k: compMinK,
  reasons: [
    coverage === null ? 'no recognized skills in JD (dictionary miss)' : `keyword coverage ${Math.round(coverage * 100)}% (GO>=${COVERAGE_GO * 100}%, REVIEW>=${COVERAGE_REVIEW * 100}%)`,
    ...knockouts.map(k => `KNOCKOUT: ${k}`),
    ...flags.map(f => `flag: ${f}`),
    missingHard.length ? `missing hard skills the JD asks for: ${missingHard.join(', ')}` : 'no hard-skill gaps vs JD'
  ]
};

if (has('--json')) { console.log(JSON.stringify(result, null, 2)); }
else {
  console.log(`VERDICT: ${result.verdict}   coverage: ${result.coverage_pct === null ? 'n/a' : result.coverage_pct + '%'}`);
  result.reasons.forEach(r => console.log('  - ' + r));
  if (matched.length) console.log('  matched: ' + result.matched.join(', '));
}
