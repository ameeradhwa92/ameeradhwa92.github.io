# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`ameeradhwa92.github.io` — a GitHub Pages **user site**: the one-page portfolio of Ameer Adhwa Bin
Mohamad, written for recruiters and hiring managers. His projects stand as packs on a supermarket shelf
("the shelf", 2026-12), drawn with vendored three.js where the device can and flat where it can't. Below
it: his experience, four projects unpacked, a job-description matcher, and AIMeer, the chatbot. English
and Bahasa Melayu, light and dark. Design of record:
`docs/superpowers/specs/2026-12-26-shelf-redesign-design.md`.

Hand-written HTML/CSS/JS, **no framework, no build step, no package manager**. GitHub Pages publishes the
repo root directly; `.nojekyll` disables Jekyll processing. Pushing to `main` *is* the deploy.

## Running locally

Serve over HTTP — do **not** open `index.html` via `file://`, because the scripts `fetch()` the profile
and the cloud relay validates the request `Origin`:

```bash
python -m http.server 8080     # port 8080 specifically — see below
```

The Cloudflare Worker's `ALLOWED_ORIGINS` only whitelists the live site plus
`http://localhost:8080` and `http://127.0.0.1:8080`. Any other port silently loses the
cloud AI tier during local preview.

Before anything ships, run the test suite from the repo root and confirm 0 failing:

```bash
node --test "tests/*.test.js"
```

`tests/*.test.js` is not the whole verification surface. Run the five harnesses in `tools/` too; a green
tree means the suite **and** all five pass:

```bash
node tools/test_jd_extractor.mjs
node tools/test_jd_matcher.mjs
node tools/test_recruiter_cloud_payload.mjs
powershell -NoProfile -ExecutionPolicy Bypass -File tools/verify_recruiter_profile.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tools/verify_recruiter_ui.ps1
```

`verify_recruiter_ui.ps1` asserts on exact disclaimer and chip copy, so any change to that text must
update the script's expectations in the same change.

There is no `node_modules`. Tests read the browser IIFEs into a `node:vm` context with a hand-rolled
`document` stub (no jsdom); `shelf-core.js` and `aimeer-local-core.js` are UMD and load with plain
`require()`. A new script must stay a plain IIFE that tolerates that stub at load time, or split its pure
half into a UMD file the way the shelf does.

`window.AIMEER_CLOUD_ENDPOINT`, set before `chatbot.js` runs, overrides the Worker URL — point a preview at
a staging Worker without editing `chatbot.js`. An empty string turns the cloud tier off, which is how to
preview the prepared answers.

**A changed profile can't be previewed against the live Worker.** The Worker checks every evidence id
against the *published* `aimeer-profile.json`, so a new id answers `400 jd-evidence-invalid` and the report
stays a keyword estimate until the profile is published and the Worker's hour-long cache has expired.

By eye: 360, 768, 1440 and 1920 px, both themes, both languages, reduced motion, and `curl` every project
URL before publishing a status change. A headless browser has no graphics card, so it shows the flat shelf
unless it is started with one; `#shelf[data-shelf]` says which shelf is shown and why.

### Bump `?v=` on every deploy that touches CSS or JS

GitHub Pages serves assets with `Cache-Control: max-age=600`. The `?v=` tag on the stylesheet and on our
twelve script tags in `index.html` makes a deploy take effect at once — **bump it in `index.html` and
nowhere else.** `chatbot.js` reads the tag off its own `<script src>` and forwards it to the
`aimeer-profile.json` and `aimeer-kb.txt` fetches and to Private mode's Worker URL; `shop.js` forwards it to
`shelf-3d.js`. A stale profile is worse than stale code: the matcher would score against retired evidence.
The vendored libraries under `assets/vendor/` are pinned by path, never by `?v=`.

`verify_recruiter_ui.ps1` fails if the tags disagree with each other or if any CSS/JS asset lacks one, and
names the offending file. While iterating locally, tick **DevTools → Network → Disable cache** instead.

## Architecture

| File | Role |
|---|---|
| `index.html` | The whole site — every section, all English copy, the 22 projects, the chat markup |
| `assets/css/style.css` | All styling; paints and theme colours as custom properties at the top |
| `assets/js/i18n.js` | `window.I18N_MS` — Bahasa Melayu strings only |
| `assets/js/main.js` | `window.SITE`: language, theme, menu, certificates, and headings that fill their line (`data-fit`) |
| `assets/js/shelf-core.js` | The shelf, pure half (UMD, `window.SHELF`): each pack's look (`LOOKS`), boards, project names in running text (`mentions`), the sums behind two demos |
| `assets/js/pack-art.js` | `window.PackArt`: paints every pack on canvas, for both shelves |
| `assets/js/shop.js` | The shelf at work: reads the project list, chooses 3D or flat, skill chips, the facts panel, `window.SHOP` for AIMeer |
| `assets/js/shelf-3d.js` | The 3D shelf, an ES module `import()`ed by `shop.js` only where it will be shown (not a script tag) |
| `assets/js/demos.js` | The four unpacked projects and their demos |
| `assets/js/motion.js` | GSAP scenes away from the shelf: year blocks, cartons unfolding, the receipt printing (on `aimeer:jd-report`), Private mode's lock and seal (on `aimeer:private`) |
| `assets/js/jd-extractor.js` | Job matcher: local PDF/DOCX/paste text extraction, sections, terms |
| `assets/js/jd-matcher.js` | Job matcher: deterministic scoring against the published profile |
| `assets/js/jd-reasoning.js` | Job matcher: builds the cloud request (and `buildDecisionInput`, the wider registry a `jd-decide` response is checked against), re-validates the response the Worker relays (must stay in lockstep with the Worker's validator), merges it with the deterministic result |
| `assets/js/chatbot.js` | AIMeer (prepared answers + the cloud Worker with Clef triage), Private mode's switch and consent, and the job matcher's form, `jd-decide` → `jd-scoring` flow and report |
| `assets/js/aimeer-local-core.js` | Private mode, pure half: the WebGPU gate, KB chunking and BM25 retrieval, answers in the file's own words (`plan`), the prompt, and the check on what the model says (`checked`). UMD |
| `assets/js/aimeer-local-worker.js` | Private mode, the model runner: a module Worker that `import()`s the vendored Transformers.js and runs LFM2.5-350M on WebGPU. Loaded by `new Worker()`, not a script tag |
| `assets/img/logos/` | Logos on the packs. Read "Logos" in the shelf spec before adding one |
| `assets/vendor/` | Self-hosted libraries, pins and hashes recorded in `assets/vendor/README.md`: PDF.js, JSZip, GSAP core, three.js r185 with `RoundedBoxGeometry`, Transformers.js with its ONNX Runtime pair |
| `assets/data/aimeer-kb.txt` | AIMeer's knowledge base — read by the Worker (chat prompt and Clef's triage) and by Private mode (retrieved in the browser); the prepared answers are the `TOPICS` table in `chatbot.js` |
| `assets/data/aimeer-profile.json` | Skills with their evidence, and the recruiter evidence registry (`recruiterEvidence`, `privacyExclusions`) — the only evidence the matcher's cloud reasoning may cite |
| `cloud/aimeer-worker.js` | Cloudflare Worker relay (deployed by hand, see below) |
| `docs/superpowers/specs/` | Design records: the shelf (above); `2026-07-24-portfolio-site-design.md` for the project/URL/status registry; `2026-07-30-recruiter-copilot-ai-scoring-design.md` (read before touching either JD validator); `2026-10-02-aimeer-jev-decisions-design.md` for the decision model; `2026-10-03-aimeer-private-mode-design.md` for Private mode |
| `docs/resume-source/resume.html` | Source for the downloadable résumé PDF |
| `tests/`, `tools/` | The suite and the five harnesses — see Running locally. `page.test.js` holds the page's words, links, pictures and knowledge file against each other |

Scripts are plain IIFEs loaded with `defer`, in this order: `i18n` → `main` → `jd-extractor` → `jd-matcher` →
`jd-reasoning` → `chatbot` → `aimeer-local-core` → vendored `gsap` → `shelf-core` → `pack-art` → `shop` → `demos` →
`motion`. `chatbot.js` runs before the shelf on purpose: AIMeer must work when the shelf fails. It reads
`window.SHOP`, `window.SHELF` and `window.AIMEER_LOCAL` lazily and does without them.

An inline script in `<head>` applies the saved theme and language to `documentElement.dataset` before first
paint, swaps `no-js` for `js`, and adds `deep` where the 3D shelf will probably fit, so that the page
doesn't jump. The state classes on `<html>` are listed at the top of `style.css`.

### i18n model

English is the source of truth **in the DOM**. On load, `main.js` snapshots every `[data-i18n]` element's
`innerHTML`; switching to `ms` swaps in `window.I18N_MS[key]`. `data-i18n-aria` does the same for an
accessible name and `data-i18n-alt` for a picture's description. Then `site:lang` fires on `document`.

- **Any new user-visible copy needs both** the attribute in `index.html` *and* the key in `i18n.js`.
- Values are injected via `innerHTML`, so inline markup (`<b>`, `<br>`, `&nbsp;`) must be mirrored.
- Bahasa Melayu follows **Dewan Bahasa dan Pustaka** conventions — formal register, DBP istilah
  (*pemberitahuan tolak*, *hujung belakang*, *penyenggaraan*, *berbilang penyewa*).
- Strings that a script composes (with a number or a state in them) live in a small `T` table with `en` and
  `ms` branches at the top of that script: `chatbot.js`, `shop.js`, `demos.js`.

### The shelf

**The list in `#list` is the source.** Each `<li class="project" id="p-<id>" data-status data-skills data-shot>`
holds the project's words: name, what it is, For / My part / Made with / Status, links, and,
hidden, the words on the pack (`.p-pack`) and a shorter name for its label (`.p-tag`). `shop.js` reads them, and reads them again after a language switch; nothing is
typed twice. To add a project: the list item with its keys, the Malay strings, a look in `LOOKS`
(`shelf-core.js`), the other places under "When a fact changes", and a screenshot if there is one.
`data-shot` carries the picture's real width and height.

- **3D or flat.** 3D needs 860 px, WebGL2 on a real graphics card, GSAP, motion allowed and no data saver.
  `#shelf[data-shelf]` reads `3d`, or why not: `no-gsap`, `reduced-motion`, `narrow`, `save-data`, `no-webgl2`,
  `failed`, `lost-context`. Read it before guessing. Both shelves use the same painter, so a change to a pack
  shows on both; check both.
- **Frames are drawn on demand** (scroll, pointer, a tween, theme, language). There is no render loop; call
  `invalidate()` after changing something in the scene.
- **Don't swap the material for a physically based one.** It took 8 s to compile on an Intel laptop.
- The buttons over the packs are real buttons, placed after every frame, in reading order. Keyboard focus
  turns the shelf to the front.
- `window.SHOP.pick(id)` takes a pack down; `SHOP.names(ids, first)` returns the names as links that do. AIMeer's
  answers and the match report use them. `SHELF.mentions(text)` finds project names in running text; a project
  people call by other names gets them in `NAMED`.
- `data-fit` headings are set line by line to end at the same edge, with Archivo's width axis. `<br>` marks the
  lines, in both languages. Don't add `letter-spacing` or a `transition` to them.
- `pack-art.js` and `style.css` hold the same list of paints; change both. So do `main.js` and `style.css` for the
  wall colour in `theme-color`.
- `motion.js` hides nothing: without GSAP, or with reduced motion, it stops at the top and the page is complete.

### AIMeer chatbot (two tiers, a decision layer, and opt-in Private mode)

`chatbot.js` has two tiers and degrades gracefully:

1. **Prepared answers** — a regex `TOPICS` table, zero download, works offline, and the fallback for every AI
   failure.
2. **Cloud** — POSTs to the Cloudflare Worker (`CLOUD_ENDPOINT`). The Worker first asks **Clef-flash**
   (`@cf/cloudflare/clef-flash`, a decision model) what the message is about and whether the KB can answer it,
   then lets `@cf/openai/gpt-oss-120b` answer. A confident salary question comes back as `action: "salary"` and
   a confidently unanswerable one as `action: "handoff"`, both with an empty reply and no LLM call; the
   browser answers them from `TOPICS` and the handoff card. `action: "jd"` adds a one-time offer of the job
   matcher. A Worker with no `action` reads as `"answer"`.

`aiState` is `"cloud"` when `CLOUD_ENDPOINT` is set and `"off"` otherwise. A cloud reply goes through
`plainText()`, because a bubble shows text as it is, and the projects it names become links to their packs.

**`aimeer-kb.txt` follows the page.** One line per project ("- Name — what it is. For: … His part: … Made with: …
Status: …") and an index of projects by skill and by status. The index is what makes "which projects used
Flutter?" come back complete, from the big model and from Private mode's retrieval alike;
`tests/page.test.js` holds it against the page's own tags. Every chat answer pays for the file's length, so add
facts, not prose.

**Private mode** (2026-10-03) runs **LFM2.5-350M** (`onnx-community/LFM2.5-350M-ONNX`) in the visitor's browser
through the vendored Transformers.js, in a module Worker (`aimeer-local-worker.js`). It is opt-in: the
"Private" switch in the chat head shows the download size for this GPU (q4f16 ≈ 259 MB with `shader-f16`, q4 ≈
297 MB without) and nothing loads before the visitor accepts. Rules that are easy to break:

- **While it is on, chat never calls the Worker** — not for answers, triage or the handoff summary
  (`mechanicalSummary` instead). Until the model is ready, the knowledge file and the prepared answers do without
  it. `tests/chat-panel.test.js` asserts zero relay requests.
- **WebGPU only.** No browser LLM runtime runs on WebGL, and the 4-bit builds' `GatherBlockQuantized` embedding
  has no kernel in ONNX Runtime's WASM CPU build (tried 2026-10-03: session creation fails). `evaluateGate`
  refuses a browser without WebGPU and says why.
- **The file answers first, the model last.** `plan()` in `aimeer-local-core.js` settles most questions before any
  model runs: a `SALARY_KEYS` match gets the curated salary answer, a question about several projects gets complete
  lists from the file, and any other question gets the one line it is about, quoted. The model is asked only when no
  line covers the question and it wants neither a list nor a yes or no. Asked more, a 350M model made up experience
  (Kubernetes) and ran two projects together. What the file does not know goes to a prepared answer on the topic,
  or to the handoff.
- **`checked()` decides what may be shown of the model's words**: a finished sentence, only if every word in it that
  matters stands in *one* sentence of the file that is not about the past, and never a denial. Nothing is shown word
  by word as it comes. The model sees four retrieved chunks and the Identity line, never the whole file.
- **Retrieval has two weights that matter.** A word in a line's own name counts again, and the index lines count in
  full only for questions about several projects. Without both, the short index lines crowd out the one project that
  was asked about. After a change to the retrieval, the word lists or the file's wording, run
  `tests/aimeer-local-core.test.js`: it asks real questions of the real file.
- Once a load has succeeded (`aimeer-local-ready` in `localStorage`), the cached model also answers when the
  **cloud** fails, before the prepared answers do.
- The model answers in English only; a Bahasa Melayu visitor gets one note saying so. The job matcher is
  unchanged and cloud-only.
- **Motion has two beats: consent closes the lock, ready seals the chat.** The padlock's pose is two registered
  custom properties (`--lk-tilt`, `--lk-lift`) that `.is-on` sets to closed, so it swings with no GSAP at all.
  `renderPrivate()` fires `aimeer:private` `{from: {sw, view}, to: {sw, view}}` **before** it touches the DOM
  (motion.js snapshots the download box it is about to lose), and only when that pair changes. Keep that order.
- **The progress view repaints in place** (`paintProgress`).

The site's only external network dependencies are the Worker and, after a visitor opts in, Hugging Face for the
model weights; everything else, fonts and runtimes included, is self-hosted.

Clef is a decision model, not a text model: it can only pick from the labels it is offered and reports
calibrated probabilities. The chat gates (`CLEF_TRIAGE_*` in the Worker) were set for its predecessor and have
not been re-measured on Clef, so they stay strict. Don't lower them without evidence.

The text model is a **reasoning model**: its hidden reasoning tokens come out of `max_tokens`. Every call goes
through `runText`, which asks for `reasoning_effort: "low"` and adds `TEXT_REASONING_HEADROOM` on top of each
caller's visible-answer budget; a budget spent entirely on reasoning comes back as empty content, which every
caller already treats as a miss. `{"mode":"text-probe"}` and `{"mode":"clef-probe"}` report on the two models.
`gpt-oss-120b` replaced the 20B model on 2026-12-26 for accuracy; the free 10,000 neurons a day cover roughly 55
answers on it (`cloud/README.md` has the sums). After that the prepared answers take over.

The Worker assembles its system prompt from `PERSONA_HEAD` plus `aimeer-kb.txt` (Private mode's `PERSONA` is a
shorter cousin for the small model; keep their rules in step). It does so server-side on purpose — that's what
stops the endpoint being used as a generic LLM proxy; don't let client-supplied `system` messages through.

Unanswered questions **and** any salary-matching question (`SALARY_KEYS`) trigger the handoff card, which
summarizes the chat and pre-fills WhatsApp or mailto for the *visitor* to send.

**The Worker is not deployed from this repo.** `cloud/aimeer-worker.js` is a copy of what is pasted into the
Cloudflare dashboard editor by hand. Editing the file here changes nothing live — say so explicitly when
handing back Worker changes. `cloud/README.md` has the setup steps; the `AI` binding variable name must be
exactly `AI`.

The Worker edge-caches `aimeer-kb.txt` and `aimeer-profile.json` for an hour (`loadCachedText`, tags
`aimeer-kb-cache=v2` / `aimeer-profile-cache=v2`). A pushed KB change reaches the cloud tier up to an hour
later. Bumping a cache tag forces it, and that is a Worker change and a redeploy.

**Bump `WORKER_REVISION` on every Worker change, and confirm the paste landed before believing any live
behaviour.** `POST {"mode":"version"}` returns `{revision, aiBinding}`. A paste that silently didn't take
effect is indistinguishable from a fix that didn't work.

### The job matcher

The form and the report are the page's `#match` section; `chatbot.js` runs both. While the AI works, only the
status line and progress bar move — no provisional score. The report prints on the receipt: fit band, a short
paragraph, score, **Done before / Close, but not the same / Missing or not shown**, questions for an interview,
each requirement, how it was scored.

- **Every requirement shows its proof and stands in exactly one list** (`sectionOf` in `jd-reasoning.js`), in the
  posting's order (`addAt` in `jd-matcher.js`). Project names become links; any other evidence sentence
  needs a Malay version in `PROOF_MS` (`chatbot.js`), which a test checks for every entry in the profile.
- **What the profile proves keeps the level of its proof, whatever the AI says** (`contradictsProof` in
  `jd-reasoning.js`); the AI's doubt shows only in the confidence, which such a requirement never pulls below
  medium in the report's headline. The Worker does the same with a denial (`provenByKeywords`) and writes the
  paragraph from the same lists (`levelForNarrative` there and `sectionOf` in
  `jd-reasoning.js` are one rule). What counts as proven is one rule in two files too, and tests compare both. Years of experience are arithmetic on published dates and cite `professional.career-tenure`, but only years of
  his own trade: "8 years of Python" is close and "5 years of nursing" is not shown (`subjectOfYears`). What the
  profile does not prove is at most close, whatever the AI says; the browser and the Worker both hold that rule.
- **The AI writes what he has done; code names what is missing.** The brief holds only what is done or close:
  technologies and years first, communication and studies last (`inNarrativeOrder`), with the projects behind each
  skill from the profile (`skillEvidence`). `gapSentence` adds the gaps, those beyond the twelve included
  (`gapsNotJudged`), and `onlyWhatHeHas` drops a sentence that denies something or states unproven years. Left to the
  model, live reports had an empty gap list, vague gaps and years he never claimed.
- **A degree line is one requirement** (`joinQualifications`): the commas list the fields that would do. Of a choice
  of levels the lower one is enough, and a degree in another field is close, not done.
- `OTHER_TECHNOLOGIES` in `jd-matcher.js` names common technologies the profile lacks, so that a gap is reported
  by name instead of vanishing. Move an entry to the profile when he has used it, with real evidence. Everything he
  has, languages and qualifications included, is in the profile and nowhere else.
- The posting's own words stay in the browser where they differ from the profile's (`said`), and a line with somebody's
  identity number, or one that asks for a home address or date of birth, is not sent (`screenRequirements`). A phone
  number or e-mail address doesn't hold a line back, but such a line is no requirement (`isContactLine`).
- **Evidence must be published first.** A skill's `evidence` names projects or facts that the page, the résumé or the
  knowledge file already states.
- In the fallback (no cloud) the same lists come from the keyword pass, headed "Keyword estimate".

**Two cloud modes.** The browser sends every analysis to `jd-decide` first. One Clef call answers, per
requirement, a `level_i` choice over the seven match levels and an `evidence_i` choice over every citable record
(plus `none`), and one `overall_fit` score; gpt-oss then writes only the narrative, as plain text, from the
decisions. The response has the `jd-scoring` shape plus `engine: "clef"` and a per-requirement `probability`, so
**one validator serves both modes**. Because Clef is offered the whole citable registry, the browser validates
and merges a `jd-decide` response against `JDReasoning.buildDecisionInput(input, profile)`.

Any `jd-decide` failure falls through to `jd-scoring`, retry rules included — except a 4xx naming a `jd-` rule,
because `jd-scoring` validates the identical body and would refuse it too. Never make the browser depend on
`jd-decide` succeeding.

The probability on a requirement card is Clef's weight on the level it chose — "how sure the decision model was",
never the odds that Ameer can do the job. Below `CLEF_DECISION_MIN` (0.4) Clef's decision does not stand: the
Worker uses the keyword pass's verdict and reports low confidence with no probability, so the card shows no bar.

`jd-scoring` calls Workers AI **twice**: the per-requirement reasoning (no JD prose), then the overall score (full
JD prose, three-key schema). A single call failed every live request for six revisions on an 8B model; the split
has not been re-tested on the current one, so don't recombine them without evidence.

**A JD reaches the model only if three layers agree on how many requirements it has.** `jd-extractor.js`'s
`HEADING_ALIASES` decides which sections exist; `jd-matcher.js` harvests generic lines only from
requirement-bearing sections and only when `looksLikeProse` says the line names something rather than describes
it; `jd-reasoning.js` then selects `REQUIREMENT_BUDGET` (12) of whatever survived, and lists the rest as unjudged
(`buildUnjudged`). Break the first and an ordinary prose posting collapses into one anonymous section where every
sentence becomes a phantom requirement. Adding a heading wording is safe; adding a new *canonical* heading value
means also teaching `isRequirementBearingSection`/`isAdministrativeSection` what to do with it.

Two rules that are easy to break when editing the JD validators:

- `assets/js/jd-reasoning.js` re-validates everything the Worker relays. The two files run on the same payload in
  separate deployment targets, so **a rule made stricter on either side rejects what the other just accepted.**
- The relayed response is rebuilt field by field from validated values. That rebuild — not the key checks — is
  what stops model-invented content reaching the browser, which is why unknown keys are ignored rather than fatal.

A `502` carries `{stage, reason, revision}` and the browser folds the reason into a `console.warn`. If the matcher
is falling back, open DevTools and read it rather than guessing — the specific rule is named.

## Content rules

These carry real-world consequences — the site makes verifiable claims about live systems.

- **Every project says whether it is live** (`data-status`: `live`, `private`, `dev`, `retired`, `study`) and in words. A
  live project links to a verified address; a private one or one in development has no link; a retired one shows
  its former address struck through, never as a link. Verify by `curl` before changing one.
- **Logos and names of others.** Read "Logos" in the shelf spec first. Never the coat of arms, the flag or the
  customs crest, in a logo, a screenshot or redrawn. No "partners" or "trusted by". The footer line about whose
  marks they are stays.
- **RetailAIM's image-recognition platform:** never publish its address, its internals beyond what the page says, or a
  real outlet, merchandiser or client name in a screenshot.
- **Blue `--mark` is for what the detector found, selection and focus**, and nothing else. `--butter` is the main button
  and the label of a live project. A new colour needs a name that is a paint.
- Plain words. No capitals eyebrows, no "WORD — fragment" labels, no arrows on links, no fade-up on every section.
- Theme colours live in two blocks at the top of `style.css`: `:root` (light) and `:root[data-theme="dark"]`. The head
  script always sets `data-theme`, so there is no media-query copy to keep in step. Printed things keep their
  colours in the dark (third block).
- Pictures are `loading="lazy"` except on the first screen, with explicit `width`/`height`.
- `prefers-reduced-motion: reduce` gives the flat shelf and no movement; nothing may depend on an animation having run.
- Town-level locations only, and none of the profile's `privacyExclusions`, anywhere.

### When a fact changes, it changes in four places

A change to a URL, job title, project status or education detail must be propagated to:

1. `index.html` (English) **and** `assets/js/i18n.js` (Bahasa Melayu)
2. `assets/data/aimeer-kb.txt`, and `assets/data/aimeer-profile.json` when a skill or its evidence is concerned
   (then set a new `profileVersion`, which `verify_recruiter_profile.ps1` pins)
3. `docs/resume-source/resume.html`, then re-render the PDF (below)
4. The project registry table in `docs/superpowers/specs/2026-07-24-portfolio-site-design.md`

Hard-coded facts also live in the `TOPICS` answers in `chatbot.js` — grep there too. The share picture
(`assets/img/og.jpg`, 1200×630, a capture of the first screen) shows the name, the role and the first two rows.

### Regenerating the résumé PDF

`assets/resume/Ameer_Adhwa_Resume_2026.pdf` is rendered from `docs/resume-source/resume.html`
via headless Edge (A4, no header/footer):

```bash
msedge --headless --disable-gpu --no-pdf-header-footer \
  --print-to-pdf="assets/resume/Ameer_Adhwa_Resume_2026.pdf" \
  "docs/resume-source/resume.html"
```

The page has no photo. It loads Archivo from `assets/fonts/archivo-latin.woff2` by a relative path, so
render it from inside the repo. After rendering, check that the PDF is still two full pages and that its text
copies out in reading order with its spaces (kerning is off because it swallowed them; `pdftotext` shows it): applicant-tracking systems read the text layer, not the layout.
