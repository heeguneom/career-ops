#!/usr/bin/env node
// Shared dedup key logic for the daily pipeline.
//
// A job is "seen" (must not be re-queued) if it was EITHER:
//   (a) already applied / marked not-a-fit / dead in the human tracker APPLICATIONS.md,
//   (b) recorded ad-hoc in data/applied-urls.txt, OR
//   (c) surfaced on ANY prior day's queue manifest (output/queue-YYYY-MM-DD.json).
//
// (c) is the piece that makes each day net-new: once a role has been put on an
// apply queue it never comes back, even if it hasn't yet been migrated into
// APPLICATIONS.md. Matching is by normalized ATS job-id so host/query differences
// (boards.greenhouse.io vs job-boards.greenhouse.io, ?gh_jid=..., trailing
// /application) collapse to the same key.

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const CO_DIR = '/Users/YOUR_USERNAME/career-ops';
const OUTPUT_DIR = path.join(CO_DIR, 'output');
const APPLICATIONS_MD = '/Users/YOUR_USERNAME/.claude/reports/sf-ai-gtm-marketing-job-search-2026/APPLICATIONS.md';
const APPLIED_TXT = path.join(CO_DIR, 'data/applied-urls.txt');

// Normalize any job URL to a stable key. ATS job-ids are globally unique, so
// they beat full-URL matching (which breaks across host/query variants).
export function urlKey(u = '') {
  u = u.trim().toLowerCase(); let m;
  if ((m = u.match(/ashbyhq\.com\/[^/]+\/([0-9a-f-]{36})/))) return 'ashby:' + m[1];
  if ((m = u.match(/greenhouse\.io\/[^/]+\/jobs\/(\d+)/)))   return 'gh:' + m[1];
  if ((m = u.match(/lever\.co\/[^/]+\/([0-9a-f-]{36})/)))    return 'lever:' + m[1];
  return u.replace(/[#?].*$/, '').replace(/\/(application)?\/?$/, '');
}

// Build the set of already-seen job keys.
//   excludeStamp: 'YYYY-MM-DD' -> skip that day's own manifest (so today's run
//                 isn't deduped against itself). Pass today's stamp.
export function buildAppliedKeys({ excludeStamp = null } = {}) {
  const keys = new Set();

  // (a)+(b) free-text URL sources: harvest every http(s) URL.
  for (const f of [APPLICATIONS_MD, APPLIED_TXT]) {
    if (!existsSync(f)) continue;
    for (const m of readFileSync(f, 'utf8').matchAll(/https?:\/\/[^\s)"'|>]+/g)) keys.add(urlKey(m[0]));
  }

  // (c) every prior daily queue manifest = already surfaced to apply.
  let manifests = [];
  try {
    manifests = readdirSync(OUTPUT_DIR).filter(f => /^queue-.+\.json$/.test(f));   // incl. suffixed batches (e.g. -batch2)
  } catch { /* no output dir yet */ }
  for (const f of manifests) {
    if (excludeStamp && f === `queue-${excludeStamp}.json`) continue;   // don't dedup today vs itself
    try {
      const m = JSON.parse(readFileSync(path.join(OUTPUT_DIR, f), 'utf8'));
      for (const r of (m.queue || [])) if (r?.url) keys.add(urlKey(r.url));
    } catch { /* skip unparseable manifest */ }
  }

  return keys;
}

// CLI: `node applied-keys.mjs [excludeStamp]` -> print how many keys, from where.
if (import.meta.url === `file://${process.argv[1]}`) {
  const stamp = process.argv[2] || null;
  const keys = buildAppliedKeys({ excludeStamp: stamp });
  console.log(`seen job keys: ${keys.size}${stamp ? ` (excluding queue-${stamp}.json)` : ''}`);
}
