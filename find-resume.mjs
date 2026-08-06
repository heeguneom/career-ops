#!/usr/bin/env node
// Locate the best tailored resume PDF for a company across known resume dirs. Prints the path (or "").
//   node find-resume.mjs <company-or-slug>
// Match is by normalized name against Candidate-Resume-<X>.pdf; prefers an exact match, then most recent.
import { readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';

const q = (process.argv[2] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
if (!q) { process.stdout.write(''); process.exit(0); }

const DIRS = [
  '/Users/YOUR_USERNAME/career-ops/output',                 // freshly built this session
  '/Users/YOUR_USERNAME/.claude/reports/resume-2026',       // master + tailored archive
];
// include every per-day vault resumes folder (gtm-job-scans/*-resumes)
const scans = '/Users/YOUR_USERNAME/.claude/reports/gtm-job-scans';
try { for (const d of readdirSync(scans)) if (/-resumes$/.test(d)) DIRS.push(path.join(scans, d)); } catch {}

const cands = [];
for (const dir of DIRS) {
  if (!existsSync(dir)) continue;
  let files = []; try { files = readdirSync(dir); } catch { continue; }
  for (const f of files) {
    if (!/^Candidate-Resume-.*\.pdf$/i.test(f)) continue;
    const key = f.replace(/Candidate-Resume-|\.pdf/gi, '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (key === q || (q.length >= 4 && (key.includes(q) || q.includes(key)))) {
      const p = path.join(dir, f);
      cands.push({ p, m: statSync(p).mtimeMs, exact: key === q });
    }
  }
}
cands.sort((a, b) => (b.exact - a.exact) || (b.m - a.m));   // exact first, then most recent
process.stdout.write(cands[0] ? cands[0].p : '');
