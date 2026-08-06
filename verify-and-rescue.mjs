#!/usr/bin/env node
// Phase 1.5: verify every queued role is actually LIVE, and when a posting is dead but its company
// board still exists, harvest the board's OTHER fitting roles as rescue candidates.
//   node verify-and-rescue.mjs <manifest.json> <out-verified.json>
// Output: { live:[...manifest rows confirmed live], dropped:[{company,role,url,reason}],
//           unverifiable:[...rows on non-API hosts, kept but flagged], rescue:[{company,board,candidates:[{title,location,url}]}] }
import { readFileSync, writeFileSync } from 'node:fs';

const [, , manifestPath, outPath] = process.argv;
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const queue = manifest.queue || [];

// role-fit filter for rescue harvest (title-level)
const FIT = /gtm|go-to-market|revenue op|revops|rev ops|demand gen|growth|marketing|sales development|sdr|bdr|seo|content|founding|business op|bizops|evangelis|community|partnerships/i;
const NOFIT = /\bengineer(ing)?\b|software|backend|frontend|infra|research|scientist|designer|recruit|counsel|legal|finance|accountant|\bit\b|support|technician/i;
const US = /united states|remote|san franc|bay area|new york|austin|california|anywhere|us[\s-]|,\s*ca\b|,\s*ny\b/i;
const fitTitle = (t = '') => FIT.test(t) && !(NOFIT.test(t) && !/gtm|marketing|growth|revenue|demand/i.test(t));

function parse(url = '') {
  let m;
  if ((m = url.match(/jobs\.ashbyhq\.com\/([^/]+)\/([0-9a-f-]{36})/i))) return { ats: 'ashby', board: decodeURIComponent(m[1]), id: m[2] };
  if ((m = url.match(/(?:job-boards|boards)\.greenhouse\.io\/([^/]+)\/jobs\/(\d+)/i))) return { ats: 'greenhouse', board: m[1], id: m[2] };
  if ((m = url.match(/jobs\.lever\.co\/([^/]+)\/([0-9a-f-]{36})/i))) return { ats: 'lever', board: m[1], id: m[2] };
  return { ats: 'other' };
}

async function getJSON(url) { try { const r = await fetch(url); if (!r.ok) return null; return await r.json(); } catch { return null; } }
async function status(url) { try { const r = await fetch(url); return r.status; } catch { return 0; } }

const ashbyBoardCache = new Map();
async function ashbyBoard(board) {
  for (const s of [board, board.toLowerCase()]) {
    if (ashbyBoardCache.has(s)) return ashbyBoardCache.get(s);
    const j = await getJSON(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(s)}?includeCompensation=true`);
    if (j && j.jobs) { ashbyBoardCache.set(s, j); return j; }
  }
  return null;
}

const live = [], dropped = [], unverifiable = [], rescueMap = new Map();

for (const row of queue) {
  const p = parse(row.url);
  if (p.ats === 'ashby') {
    const board = await ashbyBoard(p.board);
    if (!board) { dropped.push({ ...slim(row), reason: 'no Ashby board (fabricated slug/closed)' }); continue; }
    if (board.jobs.some(j => j.id === p.id)) { live.push(row); continue; }
    dropped.push({ ...slim(row), reason: 'board live but posting gone' });
    harvest(row.company, p.board, board.jobs);
  } else if (p.ats === 'greenhouse') {
    const st = await status(`https://boards-api.greenhouse.io/v1/boards/${p.board}/jobs/${p.id}`);
    st === 200 ? live.push(row) : dropped.push({ ...slim(row), reason: `greenhouse ${st}` });
  } else if (p.ats === 'lever') {
    const st = await status(`https://api.lever.co/v0/postings/${p.board}/${p.id}`);
    st === 200 ? live.push(row) : dropped.push({ ...slim(row), reason: `lever ${st}` });
  } else {
    unverifiable.push({ ...slim(row), note: 'non-API host — verify by clicking' });
  }
}

function slim(r) { return { company: r.company, role: r.role, url: r.url, fit: r.fit }; }
function harvest(company, board, jobs) {
  const cands = jobs
    .filter(j => fitTitle(j.title))
    .map(j => ({ title: j.title, location: j.location || '', url: j.jobUrl || `https://jobs.ashbyhq.com/${board}/${j.id}` }))
    .filter(c => US.test(c.location) || !c.location);
  if (cands.length) rescueMap.set(company, { company, board, candidates: cands });
}

const out = { date: manifest.date, live, dropped, unverifiable, rescue: [...rescueMap.values()] };
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(`verify: ${live.length} live, ${dropped.length} dropped, ${unverifiable.length} unverifiable(non-API), ` +
            `${out.rescue.length} companies with rescue candidates (${out.rescue.reduce((n, r) => n + r.candidates.length, 0)} roles)`);
