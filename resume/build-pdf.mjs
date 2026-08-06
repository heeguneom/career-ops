// Reusable resume PDF builder: reads a resume .md, renders styled HTML, prints to PDF via headless Chrome.
//
// Usage:  node build-pdf.mjs <resume.md> [compact]
//   e.g.  node build-pdf.mjs Candidate-Resume-Example.md compact
//
// Requires Google Chrome or Chromium installed. Auto-detects the binary on macOS/Linux/Windows;
// override with the CHROME_PATH env var if it can't find yours:
//   CHROME_PATH="/path/to/chrome" node build-pdf.mjs resume.md compact
//
// Markdown format it expects (see Candidate-Resume-Example.md):
//   # Name                     -> h1
//   **Title / headline**       -> subtitle
//   plain lines                -> contact line(s)
//   ---                        -> ends the header block; separates sections
//   ## Section                 -> section heading (underlined)
//   ### Role @ Company         -> sub-heading
//   *dates / location*         -> italic meta line
//   - bullet                   -> list item
//   **bold** is supported inline. Links [text](url) are NOT rendered — keep the contact line plain text.

import { readFileSync, writeFileSync, unlinkSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

// --- locate a Chrome/Chromium binary ---
function detectChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",       // macOS
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
    "/usr/bin/google-chrome",                                             // Linux
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",              // Windows
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  ];
  for (const p of candidates) { try { if (existsSync(p)) return p; } catch {} }
  return null;
}

const CHROME = detectChrome();
if (!CHROME) {
  console.error("Could not find Google Chrome or Chromium. Install it, or set CHROME_PATH to the binary, e.g.\n  CHROME_PATH=\"/path/to/chrome\" node build-pdf.mjs <resume.md>");
  process.exit(1);
}

const mdPath = process.argv[2];
if (!mdPath) { console.error("usage: node build-pdf.mjs <resume.md> [compact]"); process.exit(1); }

const md = readFileSync(mdPath, "utf8");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

const lines = md.split(/\r?\n/);
let i = 0, html = [], inList = false;
const closeList = () => { if (inList) { html.push("</ul>"); inList = false; } };

// --- header block (everything up to first horizontal rule) ---
for (; i < lines.length; i++) {
  const t = lines[i].trim();
  if (t === "---") { i++; break; }
  if (!t) continue;
  if (t.startsWith("# ")) html.push(`<h1>${inline(t.slice(2))}</h1>`);
  else if (/^\*\*.+\*\*$/.test(t)) html.push(`<div class="subtitle">${inline(t.slice(2, -2))}</div>`);
  else html.push(`<div class="contact">${inline(t)}</div>`);
}

// --- body ---
for (; i < lines.length; i++) {
  const t = lines[i].trim();
  if (!t) continue;
  if (t === "---") { closeList(); continue; }
  if (t.startsWith("## ")) { closeList(); html.push(`<h2>${inline(t.slice(3))}</h2>`); }
  else if (t.startsWith("### ")) { closeList(); html.push(`<h3>${inline(t.slice(4))}</h3>`); }
  else if (/^\*[^*].*\*$/.test(t)) { closeList(); html.push(`<div class="meta">${inline(t.slice(1, -1))}</div>`); }
  else if (t.startsWith("- ")) { if (!inList) { html.push("<ul>"); inList = true; } html.push(`<li>${inline(t.slice(2))}</li>`); }
  else { closeList(); html.push(`<p>${inline(t)}</p>`); }
}
closeList();

// compact mode tightens spacing/type to fit one page: `node build-pdf.mjs <md> compact`
const compact = process.argv.includes("compact");
const S = compact
  ? { pm: "0.4in 0.62in", body: "9.05pt", lh: "1.2", h1: "19pt", h1mb: "1pt", sub: "9.7pt", submb: "3pt", contact: "8.9pt", h2: "11pt", h2m: "7.5pt 0 3pt", h3: "10.3pt", h3m: "6pt 0 1pt", meta: "8.9pt", metamb: "2pt", ulm: "1pt", ulp: "14pt", li: "2.4pt", p: "3pt" }
  : { pm: "0.55in 0.7in", body: "9.7pt", lh: "1.33", h1: "22pt", h1mb: "2pt", sub: "10.5pt", submb: "5pt", contact: "9.6pt", h2: "12.5pt", h2m: "13pt 0 5pt", h3: "11.5pt", h3m: "9pt 0 1pt", meta: "9.4pt", metamb: "3pt", ulm: "2pt", ulp: "15pt", li: "3.5pt", p: "4pt" };

// Accent color: override with RESUME_ACCENT (hex) if you want your own brand color.
const ACCENT = process.env.RESUME_ACCENT || "#2E3A4F";

const page = `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: letter; margin: ${S.pm}; }
* { box-sizing: border-box; }
body { font-family: Calibri, "Segoe UI", Helvetica, Arial, sans-serif; color: #1a1a1a; font-size: ${S.body}; line-height: ${S.lh}; margin: 0; }
h1 { color: ${ACCENT}; font-size: ${S.h1}; margin: 0 0 ${S.h1mb}; letter-spacing: .2px; }
.subtitle { color: ${ACCENT}; font-weight: 700; font-size: ${S.sub}; margin: 0 0 ${S.submb}; }
.contact { color: #666; font-size: ${S.contact}; margin: 0 0 1pt; }
h2 { color: ${ACCENT}; font-size: ${S.h2}; border-bottom: 1px solid ${ACCENT}; padding-bottom: 2pt; margin: ${S.h2m}; }
h3 { font-size: ${S.h3}; margin: ${S.h3m}; }
.meta { color: #666; font-style: italic; font-size: ${S.meta}; margin: 0 0 ${S.metamb}; }
ul { margin: ${S.ulm} 0 0; padding-left: ${S.ulp}; }
li { margin: 0 0 ${S.li}; }
p { margin: 0 0 ${S.p}; }
strong { font-weight: 700; }
</style></head><body>${html.join("\n")}</body></html>`;

const base = mdPath.replace(/\.md$/, "");
const tmpHtml = `${base}.__tmp.html`;
const outPdf = `${base}.pdf`;
writeFileSync(tmpHtml, page);
try {
  execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--print-to-pdf=${outPdf}`, `file://${process.cwd()}/${tmpHtml}`], { stdio: "ignore" });
} finally {
  try { unlinkSync(tmpHtml); } catch {}
}
console.log("wrote " + outPdf);
