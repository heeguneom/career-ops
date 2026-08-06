// Meta (metacareers.com) has NO JSON API and renders jobs entirely client-side via a rotating GraphQL
// doc_id, so the only reliable path is a headless render. This runs in Phase 0 (before enumerate-boards.mjs),
// scrapes GTM-relevant roles across a few search queries, and writes output/meta-roles.json — which
// enumerate-boards.mjs's `{ ats: meta }` branch then reads like any other board feed. Isolated here so the
// fast, browser-free enumerate loop stays fast and browser-free.
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = '/Users/YOUR_USERNAME/career-ops/output/meta-roles.json';
const QUERIES = ['marketing', 'revenue operations', 'growth', 'sales operations', 'partnerships', 'go-to-market', 'demand generation'];

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage();
await page.setViewportSize({ width: 1280, height: 2000 });
const byId = new Map();

for (const q of QUERIES) {
  try {
    await page.goto(`https://www.metacareers.com/jobs?q=${encodeURIComponent(q)}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('a[href*="/profile/job_details/"]', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2500);
    // scroll to load a couple more batches (infinite scroll)
    for (let s = 0; s < 3; s++) { await page.mouse.wheel(0, 4000); await page.waitForTimeout(1200); }
    const roles = await page.evaluate(() => {
      const out = [];
      for (const a of document.querySelectorAll('a[href*="/profile/job_details/"]')) {
        const id = (a.getAttribute('href').match(/job_details\/(\d+)/) || [])[1];
        if (!id) continue;
        const lines = [...a.querySelectorAll('*')].map(e => (e.childNodes[0]?.nodeValue || '').trim()).filter(Boolean);
        const title = lines[0] || '';
        const loc = lines.find(l => /,\s*[A-Z]{2}\b|Remote|United States|locations/i.test(l)) || '';
        if (title) out.push({ id, title, location: loc });
      }
      return out;
    });
    for (const r of roles) if (!byId.has(r.id)) byId.set(r.id, { company: 'meta', ats: 'meta', title: r.title, location: r.location, url: `https://www.metacareers.com/jobs/${r.id}/`, comp: '', posted: '' });
  } catch { /* query failed, continue */ }
}

await browser.close();
writeFileSync(OUT, JSON.stringify([...byId.values()], null, 1));
console.log(`meta-fetch: ${byId.size} roles -> ${OUT}`);
