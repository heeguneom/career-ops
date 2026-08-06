#!/usr/bin/env node
// Deterministic backstop dedup for a queue manifest, run AFTER the LLM decide +
// verify/rescue phases. Drops any queued role that was already applied or
// surfaced on a prior day (phase-1.5 board-rescue can re-introduce a role the
// candidate filter never saw), removes in-batch dups, and renumbers ranks.
//
//   node dedup-manifest.mjs <manifest.json> <today-stamp>
//
// today-stamp is required so the manifest isn't deduped against its own file.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { urlKey, buildAppliedKeys } from './applied-keys.mjs';

const MF = process.argv[2];
const STAMP = process.argv[3] || null;
if (!MF || !existsSync(MF)) { console.log('dedup-manifest: no manifest, skipping'); process.exit(0); }

let m;
try { m = JSON.parse(readFileSync(MF, 'utf8')); }
catch { console.log('dedup-manifest: unparseable manifest, skipping'); process.exit(0); }

const applied = buildAppliedKeys({ excludeStamp: STAMP });
const before = (m.queue || []).length;
const seen = new Set();
const kept = [];
let dropApplied = 0, dropDup = 0;
for (const r of (m.queue || [])) {
  const k = urlKey(r.url || '');
  if (applied.has(k)) { dropApplied++; continue; }
  if (seen.has(k))    { dropDup++; continue; }
  seen.add(k);
  kept.push(r);
}
kept.forEach((r, i) => { r.rank = i + 1; });
m.queue = kept;
writeFileSync(MF, JSON.stringify(m, null, 2));
console.log(`dedup-manifest: ${before} -> ${kept.length} net-new (dropped ${dropApplied} already-applied/queued + ${dropDup} in-batch dup).`);
