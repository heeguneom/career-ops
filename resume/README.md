# resume/ — your master resumes + the PDF renderer

This folder is `RESUME_DIR` for the pipeline. It contains:
- **`build-pdf.mjs`** — a dependency-free markdown → one-page PDF renderer (uses headless Chrome/Chromium).
- **`Candidate-Resume-Example.md`** — a sample master in the format the renderer expects.
- **Your own masters** — add one per archetype, named `Candidate-Resume-<Archetype>.md`.

## Try it
```bash
node build-pdf.mjs Candidate-Resume-Example.md compact
```
Produces `Candidate-Resume-Example.pdf` (one page). Requires Google Chrome or Chromium installed;
if it can't find yours, set `CHROME_PATH=/path/to/chrome`. Set `RESUME_ACCENT=#0b5cad` (any hex) to
change the accent color.

## Add your own archetypes
1. Copy the example: `cp Candidate-Resume-Example.md Candidate-Resume-GTM-Engineer.md` (name it for a role family).
2. Edit the content to your real experience.
3. List it under `resume_assets.archetypes` in `data/profile.yml` (the label is arbitrary; the file must
   start with `Candidate-Resume-` so the matcher in `find-resume.mjs` recognizes it).

The daily run picks the archetype whose family best matches each role, tailors it to the JD, and renders a PDF.

## Markdown format
```
# Your Name
**Your headline / target title**
email · phone · city · linkedin.com/in/you · github.com/you     <- plain text, no [links](...)

---

## Section (e.g. Summary / Experience / Skills / Education)
### Role — Company
*dates · location*
- bullet with a **bolded** metric
- another bullet

---
```
Rules the renderer follows:
- The first block (up to the first `---`) is the header: `#` name, `**bold**` subtitle, other lines are contact.
- `##` = underlined section, `###` = sub-heading, `*italic*` = a meta line (dates/location), `- ` = bullets.
- `**bold**` works inline. **Markdown links are not rendered** — keep the contact line plain text.
- Add `compact` as the 2nd arg to tighten spacing so a full resume fits one page.

> Generated `*.pdf` files are gitignored. Your real master `.md` files: commit them to your own fork if you like, or keep them local.
