#!/usr/bin/env node
// Fetch a job's full description + metadata from an apply URL via the ATS read APIs (no auth, no login).
//   node fetch-jd.mjs <apply-url>  ->  prints JSON { company, slug, title, location, comp, url, jd }
// Supports Ashby, Greenhouse, Lever. Exits non-zero (with {error}) if the JD can't be fetched.
const url = process.argv[2];
if (!url) { console.error('usage: fetch-jd.mjs <apply-url>'); process.exit(2); }

const strip = h => (h || '').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim();
const getJSON = async u => { const r = await fetch(u, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json(); };

function parse(u) {
  const x = new URL(u); const p = x.pathname.replace(/\/(application)?\/?$/, '').split('/').filter(Boolean);
  if (x.hostname.includes('ashbyhq.com')) return { ats: 'ashby', slug: p[0], id: p[1] };
  if (x.hostname.includes('greenhouse.io')) return { ats: 'greenhouse', slug: p[0], id: p[p.indexOf('jobs') + 1] || p[p.length - 1] };
  if (x.hostname.includes('lever.co')) return { ats: 'lever', slug: p[0], id: p[1] };
  // big-tech / proprietary boards
  if (x.hostname.includes('amazon.jobs')) return { ats: 'amazon', id: p[p.indexOf('jobs') + 1] || p[1] };
  if (x.hostname.includes('myworkdayjobs.com')) { const j = p.indexOf('job'); return { ats: 'workday', host: x.hostname, tenant: x.hostname.split('.')[0], site: p[j - 1], path: '/' + p.slice(j).join('/') }; }
  if (x.hostname.includes('google.com') && u.includes('careers')) return { ats: 'google' };
  if (x.hostname.includes('metacareers.com')) return { ats: 'meta' };
  return { ats: 'unknown' };
}

// Generic JD extractor for HTML boards. keepScripts=true when the JD is embedded in a <script> JSON blob (Meta).
const title = t => ((t.match(/<title>([^<]+)<\/title>/i) || [])[1] || '').replace(/\s*[|–-].*$/, '').trim();
function htmlJD(t, keepScripts = false) {
  const base = keepScripts ? t : t.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const s = strip(base).replace(/\\u[0-9a-f]{4}/gi, ' ').replace(/\\[nt/]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = s.search(/job summary|about the (job|role|team)|responsibilities|minimum qualifications|what you.ll do|preferred qualifications/i);
  return (m >= 0 ? s.slice(m) : s).slice(0, 9000);
}

(async () => {
  try {
    const { ats, slug, id } = parse(url);
    let out;
    if (ats === 'ashby') {
      const j = await getJSON(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=true`);
      const job = (j.jobs || []).find(x => x.id === id || (x.jobUrl || '').includes(id)) || (j.jobs || []).find(x => (x.applyUrl || '').includes(id));
      if (!job) throw new Error('ashby job id not found on board');
      const loc = [job.location, ...(job.secondaryLocations || []).map(s => s.location)].filter(Boolean).join(' / ');
      out = { company: slug, slug, title: job.title, location: loc || (job.isRemote ? 'Remote' : ''), comp: job.compensation?.compensationTierSummary || '', jd: strip(job.descriptionHtml) || job.descriptionPlain || '' };
    } else if (ats === 'greenhouse') {
      const j = await getJSON(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs/${id}`);
      out = { company: slug, slug, title: j.title, location: j.location?.name || '', comp: '', jd: strip(j.content) };
    } else if (ats === 'lever') {
      const j = await getJSON(`https://api.lever.co/v0/postings/${slug}/${id}?mode=json`);
      const body = [j.descriptionPlain, ...(j.lists || []).map(l => `${l.text}: ${strip(l.content)}`)].filter(Boolean).join('\n');
      out = { company: slug, slug, title: j.text, location: j.categories?.location || j.workplaceType || '', comp: j.salaryRange ? `${j.salaryRange.min}-${j.salaryRange.max}` : '', jd: body };
    } else if (ats === 'amazon') {
      const r = await fetch(`https://www.amazon.jobs/en/jobs/${id}`, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
      const t = await r.text();
      out = { company: 'amazon', slug: 'amazon', title: title(t), location: '', comp: '', jd: htmlJD(t) };
    } else if (ats === 'workday') {
      const { host, tenant, site, path } = parse(url);
      const j = await getJSON(`https://${host}/wday/cxs/${tenant}/${site}${path}`);
      const info = j.jobPostingInfo || {};
      out = { company: tenant, slug: tenant, title: info.title || '', location: info.location || '', comp: '', jd: strip(info.jobDescription) };
    } else if (ats === 'google') {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
      const t = await r.text();
      out = { company: 'google', slug: 'google', title: title(t), location: 'United States', comp: '', jd: htmlJD(t) };
    } else if (ats === 'meta') {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
      const t = await r.text();
      out = { company: 'meta', slug: 'meta', title: title(t), location: '', comp: '', jd: htmlJD(t, true) };
    } else {
      throw new Error(`unsupported ATS host: ${new URL(url).hostname}`);
    }
    out.url = url;
    process.stdout.write(JSON.stringify(out));
  } catch (e) {
    process.stdout.write(JSON.stringify({ error: String(e.message || e), url }));
    process.exit(1);
  }
})();
