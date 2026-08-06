#!/usr/bin/env node
// Enumerate every board in config/boards.yml via its public posting API and return the REAL, live,
// in-scope roles (no hallucinated URLs). This is the phase-1 discovery source.
//   node enumerate-boards.mjs [boards.yml] [out-candidates.json]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { urlKey, buildAppliedKeys } from './applied-keys.mjs';

const REG = process.argv[2] || '/Users/YOUR_USERNAME/career-ops/config/boards.yml';
const OUT = process.argv[3] || '/Users/YOUR_USERNAME/career-ops/output/candidates.json';
const EXCLUDE_STAMP = process.argv[4] || null;   // today's stamp: don't dedup against today's own manifest

// role-fit (title) + location filters — same spirit as verify-and-rescue
const FIT = /gtm|go-to-market|go to market|revenue op|revops|rev ops|sales op|demand gen|growth|marketing|pmm|product market|sales development|sdr|bdr|seo|content|founding|business op|bizops|deal desk|monetization|pricing|chief of staff|evangelis|community|partnerships|lifecycle|abm|enablement/i;
const NOFIT = /\bengineer(ing)?\b|software|backend|frontend|infra|research|scientist|designer|recruit|counsel|legal|finance|accountant|\bit\b|support|technician|nurse|clinical/i;
// HARD non-fit terms are NEVER rescued by a GTM word ("Data Scientist, Growth Marketing" is not a GTM seat).
// SOFT terms (engineer/software/…) ARE rescued when the title also says gtm/marketing/growth (keeps "GTM Engineer").
const HARD_NOFIT = /\bscientist\b|\bdesigner\b|recruit|\bcounsel\b|\blegal\b|\bnurse\b|clinical|technician/i;
const SOFT_NOFIT = /\bengineer(ing)?\b|software|backend|back-end|frontend|front-end|infra|research/i;
const GTM_SAVE = /gtm|marketing|growth|revenue|demand|content|revops|sales/i;
const US = /united states|remote|san franc|bay area|new york|austin|california|anywhere|,\s*ca\b|,\s*ny\b|\bus\b|u\.s\./i;
// A bare "remote" match used to let Remote-LATAM/EMEA/APAC roles through. usOK() rejects a location whose
// ONLY signal is non-US: keep if it names a US option, drop if it names a non-US place with no US option.
const US_STRONG = /united states|\bu\.?s\.?a?\.?\b|\busa\b|san franc|bay area|new york|\bnyc\b|austin|california|seattle|boston|chicago|denver|atlanta|miami|portland|nashville|raleigh|dallas|houston|phoenix|salt lake|remote[\s\-–]*(us\b|u\.s|united states|usa|america)|,\s*(AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\b/i;
const NON_US = /\b(argentina|colombia|costa rica|mexico|canada|united kingdom|uk|england|scotland|ireland|germany|france|spain|netherlands|india|singapore|australia|japan|brazil|poland|portugal|philippines|romania|ukraine|nigeria|kenya|uae|israel|china|korea|taiwan|vietnam|indonesia|malaysia|thailand|new zealand|toronto|vancouver|montreal|london|dublin|berlin|munich|paris|madrid|barcelona|amsterdam|bangalore|bengaluru|hyderabad|mumbai|sydney|melbourne|tokyo|warsaw|lisbon|manila|dubai|tel aviv|shanghai|beijing|hong kong|seoul|bangkok|jakarta|emea|apac|latam|latin america|\beurope\b|\basia\b)\b/i;
const usOK = loc => { if (!loc) return true; if (US_STRONG.test(loc)) return true; if (NON_US.test(loc)) return false; return /\b(remote|anywhere)\b/i.test(loc) || US.test(loc); };
// relocation: keep genuine remote + Bay-Area-commutable; drop a specific onsite US location elsewhere (Arlington/Irvine/etc.).
const BAY = /san franc|bay area|santa clara|san jose|palo alto|mountain view|sunnyvale|menlo park|oakland|berkeley|cupertino|redwood city|san mateo|foster city|south san franc|emeryville|milpitas|daly city|hayward|fremont/i;
const REMOTE = /\bremote\b|anywhere|work from home|\bwfh\b|distributed|virtual/i;
const relocOK = loc => {
  if (!loc) return true;
  if (BAY.test(loc) || REMOTE.test(loc)) return true;
  const onsite = /,\s*[a-z]{2}\b/i.test(loc) || /\b(new york|nyc|brooklyn|manhattan|queens|bronx|staten island|boston|austin|seattle|chicago|los angeles|denver|miami|atlanta|philadelphia|dallas|houston|phoenix|nashville|charlotte|columbus|detroit|minneapolis|san diego|arlington|reston|mclean|washington|portland|salt lake|raleigh|pittsburgh|irvine|sacramento|tampa|orlando)\b/i.test(loc);
  return !onsite;
};
const fitTitle = t => FIT.test(t || '') && !HARD_NOFIT.test(t || '') && !(SOFT_NOFIT.test(t || '') && !GTM_SAVE.test(t || ''));
// last URL path segment often carries the real title (big-tech boards) — catches a masked listing title.
const slugText = u => { try { return (new URL(u).pathname.split('/').filter(Boolean).pop() || '').replace(/[-_]+/g, ' '); } catch { return ''; } };

// Parse each registry line as a small object literal. ashby/greenhouse/lever use slug; workday adds
// host + site; amazon/google/meta are singletons (ats only). Extra keys are ignored gracefully.
// Read the CURATED registry (REG) plus an LLM-writable discovered file — the decide step appends there so it
// can never clobber the hand-maintained big-tech host/site entries in boards.yml.
function parseRegistry(file) {
  const out = [];
  let text; try { text = readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!/^-\s*\{/.test(s)) continue;
    const ats = (s.match(/ats:\s*(\w+)/) || [])[1];
    if (!ats) continue;
    const slug = (s.match(/slug:\s*"([^"]+)"/) || [])[1] || '';
    if (slug.includes('{')) continue;               // skip placeholder junk
    const host = (s.match(/host:\s*"([^"]+)"/) || [])[1] || '';
    const site = (s.match(/site:\s*"([^"]+)"/) || [])[1] || '';
    out.push({ ats, slug, host, site });
  }
  return out;
}
const DISCOVERED = REG.replace(/boards\.yml$/, 'boards-discovered.yml');
const seenSlug = new Set();
const boards = [...parseRegistry(REG), ...parseRegistry(DISCOVERED)]
  .filter(b => { const k = `${b.ats}:${b.slug || b.host}`; if (seenSlug.has(k)) return false; seenSlug.add(k); return true; });

// GTM-relevant server-side search terms for the big proprietary boards (they hold thousands of roles,
// so we narrow at the API instead of pulling everything). The FIT/NOFIT title filter still applies after.
const GTM_QUERIES = ['marketing', 'revenue operations', 'growth', 'sales operations', 'partnerships', 'go-to-market', 'demand generation', 'enablement'];

async function getJSON(url, opts) { try { const r = await fetch(url, { signal: AbortSignal.timeout(15000), ...opts }); if (!r.ok) return null; return await r.json(); } catch { return null; } }
async function postJSON(url, body) { return getJSON(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) }); }

async function fetchBoard(b) {
  const roles = [];
  try {
    if (b.ats === 'ashby') {
      const j = await getJSON(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(b.slug)}?includeCompensation=true`);
      for (const job of (j?.jobs || [])) {
        const loc = [job.location, ...(job.secondaryLocations || []).map(s => s.location)].filter(Boolean).join(' / ');
        roles.push({ company: b.slug, ats: 'ashby', title: job.title, location: loc || (job.isRemote ? 'Remote' : ''), url: job.jobUrl || `https://jobs.ashbyhq.com/${b.slug}/${job.id}`, comp: job.compensation?.compensationTierSummary || '', posted: job.publishedAt || '' });
      }
    } else if (b.ats === 'greenhouse') {
      const j = await getJSON(`https://boards-api.greenhouse.io/v1/boards/${b.slug}/jobs`);
      for (const job of (j?.jobs || []))
        roles.push({ company: b.slug, ats: 'greenhouse', title: job.title, location: job.location?.name || '', url: job.absolute_url, comp: '', posted: job.updated_at || '' });
    } else if (b.ats === 'lever') {
      const j = await getJSON(`https://api.lever.co/v0/postings/${b.slug}?mode=json`);
      for (const job of (Array.isArray(j) ? j : []))
        roles.push({ company: b.slug, ats: 'lever', title: job.text, location: job.categories?.location || job.workplaceType || '', url: job.hostedUrl, comp: job.salaryRange ? `${job.salaryRange.min}-${job.salaryRange.max}` : '', posted: job.createdAt || '' });
    } else if (b.ats === 'amazon') {
      const seen = new Set();
      for (const q of GTM_QUERIES) {
        const j = await getJSON(`https://www.amazon.jobs/en/search.json?base_query=${encodeURIComponent(q)}&normalized_country_code%5B%5D=USA&result_limit=100&offset=0&sort=relevant`);
        for (const job of (j?.jobs || [])) {
          if (seen.has(job.id)) continue; seen.add(job.id);
          const loc = [job.city, job.state].filter(Boolean).join(', ') || job.location || (job.country_code === 'USA' ? 'US' : '');
          roles.push({ company: 'amazon', ats: 'amazon', title: job.title, location: loc, url: `https://www.amazon.jobs${job.job_path}`, comp: '', posted: job.posted_date || '' });
        }
      }
    } else if (b.ats === 'workday') {
      const seen = new Set();
      for (const q of GTM_QUERIES) {
        const j = await postJSON(`https://${b.host}/wday/cxs/${b.slug}/${b.site}/jobs`, { appliedFacets: {}, limit: 20, offset: 0, searchText: q });
        for (const job of (j?.jobPostings || [])) {
          if (seen.has(job.externalPath)) continue; seen.add(job.externalPath);
          roles.push({ company: b.slug, ats: 'workday', title: job.title, location: job.locationsText || '', url: `https://${b.host}/en-US/${b.site}${job.externalPath}`, comp: '', posted: job.postedOn || '' });
        }
      }
    } else if (b.ats === 'google') {
      // Google careers has no JSON API; parse job-result links out of the SSR results HTML.
      const seen = new Set();
      for (const q of GTM_QUERIES) {
        for (let page = 1; page <= 3; page++) {
          const r = await fetch(`https://www.google.com/about/careers/applications/jobs/results/?q=${encodeURIComponent(q)}&location=United%20States&page=${page}`, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'Mozilla/5.0' } }).catch(() => null);
          if (!r || !r.ok) break;
          const t = await r.text();
          const ms = [...t.matchAll(/jobs\/results\/(\d+)-([a-z0-9-]+)/gi)];
          if (!ms.length) break;
          let fresh = 0;
          for (const m of ms) {
            if (seen.has(m[1])) continue; seen.add(m[1]); fresh++;
            const title = m[2].replace(/-/g, ' ').replace(/\s*googl?e?\s*$/, '').trim();
            roles.push({ company: 'google', ats: 'google', title, location: 'United States', url: `https://www.google.com/about/careers/applications/jobs/results/${m[1]}-${m[2]}`, comp: '', posted: '' });
          }
          if (!fresh) break;
        }
      }
    } else if (b.ats === 'meta') {
      // Meta is scraped by the separate headless meta-fetch.mjs (Phase 0) into this cache file.
      try { roles.push(...JSON.parse(readFileSync('/Users/YOUR_USERNAME/career-ops/output/meta-roles.json', 'utf8'))); } catch { /* no cache yet */ }
    } else if (b.ats === 'uber') {
      // Uber's own careers API (jobs.uber.com) — bot-gated; the x-csrf-token header is required. No location
      // facet that matches its schema, so query by GTM term and filter to SF/Remote-US client-side (usOK/relocOK
      // run in the inScope pass below). Thousands of roles, so narrow at the API with GTM_QUERIES like the big boards.
      const seen = new Set();
      for (const q of GTM_QUERIES) {
        const j = await getJSON('https://www.uber.com/api/loadSearchJobsResults?localeCode=en', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json', 'x-csrf-token': 'x', 'user-agent': 'Mozilla/5.0' },
          body: JSON.stringify({ params: { query: q }, page: 0, limit: 100 }),
        });
        for (const job of (j?.data?.results || [])) {
          if (seen.has(job.id)) continue; seen.add(job.id);
          const locs = [job.location, ...(job.allLocations || [])].filter(Boolean)
            .map(l => [l.city, l.region].filter(Boolean).join(', ')).filter(Boolean);
          const loc = [...new Set(locs)].join(' / ');
          roles.push({ company: 'uber', ats: 'uber', title: job.title, location: loc, url: `https://www.uber.com/careers/list/${job.id}/`, comp: '', posted: job.updatedDate || job.creationDate || '' });
        }
      }
    } else if (b.ats === 'smartrecruiters') {
      for (let off = 0; off < 200; off += 100) {
        const j = await getJSON(`https://api.smartrecruiters.com/v1/companies/${b.slug}/postings?limit=100&offset=${off}`);
        const content = j?.content || [];
        for (const job of content) {
          const L = job.location || {};
          const loc = [L.city, L.region].filter(Boolean).join(', ') + (L.remote ? ' (Remote)' : '');
          roles.push({ company: b.slug, ats: 'smartrecruiters', title: job.name, location: loc || (L.remote ? 'Remote' : ''), url: `https://jobs.smartrecruiters.com/${b.slug}/${job.id}`, comp: '', posted: job.releasedDate || '' });
        }
        if (content.length < 100) break;
      }
    } else if (b.ats === 'workable') {
      const j = await getJSON(`https://apply.workable.com/api/v1/widget/accounts/${b.slug}?details=true`);
      for (const job of (j?.jobs || [])) {
        const loc = [job.city, job.state, job.country].filter(Boolean).join(', ') || (job.telecommuting ? 'Remote' : '');
        roles.push({ company: b.slug, ats: 'workable', title: job.title, location: loc, url: job.url || job.shortlink, comp: '', posted: job.published_on || '' });
      }
    }
  } catch { /* dead board */ }
  return roles;
}

// concurrency pool
const N = 8, all = [];
let i = 0, boardsHit = 0, boardsLive = 0;
async function worker() {
  while (i < boards.length) {
    const b = boards[i++];
    const roles = await fetchBoard(b);
    boardsHit++;
    if (roles.length) boardsLive++;
    all.push(...roles);
  }
}
await Promise.all(Array.from({ length: N }, worker));

const inScope = all.filter(r => fitTitle(r.title) && usOK(r.location) && relocOK(r.location) && !HARD_NOFIT.test(slugText(r.url)));
// --- deterministic dedup vs already-applied AND every prior day's queue (shared lib) ---
// Sources: APPLICATIONS.md (human tracker) + data/applied-urls.txt (ad-hoc) + every
// output/queue-*.json (each prior day's queue = already surfaced -> never re-queue).
const appliedKeys = buildAppliedKeys({ excludeStamp: EXCLUDE_STAMP });

// dedupe by job-id, and drop anything already applied to
const seen = new Set(), deduped = [];
let removedApplied = 0;
for (const r of inScope) {
  const k = urlKey(r.url);
  if (seen.has(k)) continue;
  seen.add(k);
  if (appliedKeys.has(k)) { removedApplied++; continue; }
  deduped.push(r);
}

// priority-rank so the decide step gets the strongest shortlist, then cap
const STRONG = /gtm engineer|go-to-market engineer|revenue operations|\brevops\b|demand gen|growth marketing|marketing operations|marketing engineer|growth engineer|founding gtm|founding growth|head of growth/i;
const SIGNAL = /vibe|ai-native|founding|\bai\b|growth/i;
const score = r => (STRONG.test(r.title) ? 3 : 0) + (SIGNAL.test(r.title) ? 1 : 0) + (r.comp ? 1 : 0) + (/san franc|bay area|remote/i.test(r.location) ? 1 : 0);
deduped.sort((a, b) => score(b) - score(a));
const CAP = 600, BIGTECH_RESERVE = 80;
// Big-tech roles (Amazon/Workday/Google/Meta) rarely show comp and rarely match the STRONG title list,
// so pure score-ranking buries them past the cap. Reserve a block of slots so they reach the decide step.
const isBig = r => ['amazon', 'workday', 'google', 'meta'].includes(r.ats);
const bigtech = deduped.filter(isBig).slice(0, BIGTECH_RESERVE);
const bigSet = new Set(bigtech);
const others = deduped.filter(r => !bigSet.has(r)).slice(0, CAP - bigtech.length);
const candidates = [...others, ...bigtech].sort((a, b) => score(b) - score(a));

writeFileSync(OUT, JSON.stringify({ totalInScope: deduped.length, appliedDeduped: removedApplied, written: candidates.length, candidates }, null, 2));
console.log(`enumerated ${boardsHit} boards (${boardsLive} live) -> ${all.length} live roles; dropped ${removedApplied} already-applied; ${deduped.length} in-scope; wrote top ${candidates.length} (priority-ranked).`);
console.log(`sample in-scope roles:`);
for (const c of candidates.slice(0, 15)) console.log(`  [${c.company}] ${c.title}  ::  ${c.location}  ::  ${c.comp || ''}`);
