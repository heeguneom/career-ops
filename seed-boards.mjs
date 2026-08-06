#!/usr/bin/env node
// Seed/refresh the DISCOVERED board registry (config/boards-discovered.yml) by harvesting every
// Ashby/Greenhouse/Lever board slug from the files where companies have appeared. Idempotent + additive.
//
// IMPORTANT: this NEVER writes config/boards.yml. That file is hand-curated and holds the big-tech adapter
// entries (amazon/google/meta singletons + workday host/site) that a {ats,slug}-only rewrite would silently
// destroy. All auto-harvested slugs go to boards-discovered.yml; enumerate-boards.mjs reads BOTH files.
//   node seed-boards.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const SOURCES = [
  '/Users/YOUR_USERNAME/career-ops/config/portals.yml',
  '/Users/YOUR_USERNAME/career-ops/data/scan-history.md',
  '/Users/YOUR_USERNAME/.claude/reports/sf-ai-gtm-marketing-job-search-2026/APPLICATIONS.md',
  '/Users/YOUR_USERNAME/.claude/reports/gtm-job-scans/2026-07-02-APPLY-TODAY.md',
  '/Users/YOUR_USERNAME/.claude/reports/gtm-job-scans/2026-07-03-APPLY-TODAY.md',
  '/Users/YOUR_USERNAME/career-ops/output/discovered-boards.txt',  // Path B: URLs harvested by the discovery sweep
];
const CURATED = '/Users/YOUR_USERNAME/career-ops/config/boards.yml';               // hand-curated — read only, never written
const DISCOVERED = '/Users/YOUR_USERNAME/career-ops/config/boards-discovered.yml'; // auto-grown — this is what we write

const PATTERNS = [
  { ats: 'ashby',      re: /jobs\.ashbyhq\.com\/([^/\s)"'|>]+)/g },
  { ats: 'greenhouse', re: /(?:job-boards|boards)\.greenhouse\.io\/([^/\s)"'|>]+)/g },
  { ats: 'lever',      re: /jobs\.lever\.co\/([^/\s)"'|>]+)/g },
];
const BAD = new Set(['jobs', 'job', '', 'careers']);

// slugs already present in the curated registry — never duplicate them into the discovered file
const curated = new Set();
if (existsSync(CURATED))
  for (const m of readFileSync(CURATED, 'utf8').matchAll(/ats:\s*(\w+),\s*slug:\s*"([^"]+)"/g))
    curated.add(`${m[1]}|${m[2]}`);

const reg = new Map(); // discovered entries: key "ats|slug" -> {ats, slug}
if (existsSync(DISCOVERED))
  for (const m of readFileSync(DISCOVERED, 'utf8').matchAll(/ats:\s*(\w+),\s*slug:\s*"([^"]+)"/g))
    reg.set(`${m[1]}|${m[2]}`, { ats: m[1], slug: m[2] });
const before = reg.size;

for (const f of SOURCES) {
  if (!existsSync(f)) continue;
  const txt = readFileSync(f, 'utf8');
  for (const { ats, re } of PATTERNS) {
    for (const m of txt.matchAll(re)) {
      let slug = decodeURIComponent(m[1]).trim();
      if (BAD.has(slug.toLowerCase()) || slug.includes('{') || slug.includes('}') || /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(slug)) continue; // skip placeholders + jobid-as-slug
      const key = `${ats}|${slug}`;
      if (curated.has(key)) continue;      // already in boards.yml — leave it there
      reg.set(key, { ats, slug });
    }
  }
}

const rows = [...reg.values()].sort((a, b) => (a.ats + a.slug).localeCompare(b.ats + b.slug));
const out = `# DISCOVERED board registry — auto-grown by seed-boards.mjs + the daily decide step (append-only, {ats,slug} rows).
# The hand-curated registry (big-tech amazon/google/meta + workday host/site) is config/boards.yml — NEVER written by scripts.
# enumerate-boards.mjs reads BOTH files (deduped). ${rows.length} discovered boards.
boards:
${rows.map(r => `  - { ats: ${r.ats}, slug: "${r.slug}" }`).join('\n')}
`;
writeFileSync(DISCOVERED, out);
console.log(`boards-discovered.yml: ${rows.length} boards (${before} existing + ${rows.length - before} new). boards.yml left untouched.`);
