# The shelf: portfolio redesign

Date: 2026-12-26. Status: built on `feat/shelf`; design of record for the whole page.
It replaces the Monsoon palette and loader (2026-09-05), the route globe (2026-09-05) and the RetailAIM
IR showcase (2026-10). The recruiter matcher and AIMeer keep their own specs, with the changes below.

## Goal

The readers are recruiters, talent acquisition and hiring managers. In the first few seconds they need to
see who this is, what he works on now, and that there is a lot of real work behind it. After that they
want to answer one question: has he done what my job needs?

Decisions by the owner (2026-12-26):

- A fresh look. The globe, the loader and the old palette may go. English and Malay, light and dark
  themes, and AIMeer stay.
- RetailAIM's shelf image recognition is the newest work and may be shown. RetailAIM Plus: former main
  developer, now an occasional consultant. Kastam eCAF is live, on an isolated network, so it has no link.
- The packs carry the real project and client logos (see "Logos").
- AIMeer gets a larger model on free hosting.

## The idea

His current work is software that finds every product in a photo of a shop shelf. So the portfolio is a
shop shelf, and his projects are the products. Every pack is a project, every row an employer, every
price label says whether it is still live. The shape follows the client's world: a milk tin for Abbott,
a water bottle for the water regulator, a bag of cement for the construction board.

- **Light theme:** the shop is open. **Dark theme:** the same shop after hours, lit by the strips over
  each board. It is a different light, not an inverted palette.
- **Opening:** the lights come on, then a blue scan runs over the shelf and finds the packs, as the real
  system does. It plays once and any input ends it.
- **Blue `--mark` is what the detector found.** It is used for detection, selection and focus only.
- One bold thing. Everything around the shelf is plain: one typeface, flat colour, few rules.

## The page, top to bottom

| Section | What it does |
|---|---|
| `#shelf` | Name and role, a short summary, a fact card with a photo, résumé, email. Beside it the shelf. Scrolling turns the shelf to face the reader, next to "What are you hiring for?" and the skill chips. |
| `#list` | The same 22 projects as plain text. This list is the source of every word on the packs. |
| `#years` | Experience, one block per year, drawn to scale. Education and certificates. Skills. |
| `#cases` | Four cartons that unfold: shelf image recognition, Abbott CRM, Check Your Label, RetailAIM Plus. Each has something to try: draw the missing box, follow a registration, scan a label, read a screen up close. |
| `#match` | The job matcher. Its report prints on a receipt. |
| `#contact` | Email, WhatsApp, LinkedIn, GitHub, résumé. |

Picking a pack takes it off the shelf, beside a panel with the facts: what it is, for whom, his part, what
it was made with, status, link. A skill chip frames every pack that used it and names them.

## Type and colour

- **Archivo** (variable, one file, 93 KB) sets everything. Its width axis does the display work: each line of
  a heading is set at the width that makes it end at the same edge, on the page (`SITE.fit`) and on every
  pack (`pack-art.js`).
- Paints are named after what they are: enamel, bottle, butter, tomato, sky, leaf, lilac, rose, kraft, steel.
  `--bottle` is the ink; `--butter` is the main button and the price label of a live project.
- Printed things (packs, labels, cartons, receipts) keep their colours in the dark.
- No capitals eyebrows, no monospace labels, no fade-up on every section.

## 3D where it helps, flat where it doesn't

The 3D shelf (`shelf-3d.js`, three.js) is used only on a screen of at least 860 px, with WebGL2 on a real
graphics card, GSAP loaded, motion allowed and no data saver. Everyone else gets the flat shelf: the same
packs, painted by the same code onto canvases, in rows that scroll sideways on a phone. Without scripts the
project list stands on the page as text. `#shelf[data-shelf]` says which one is shown and why.

Frames are drawn on demand. The material is a plain Lambert with the strip light and two soft boxes added by
hand, because a physically based one took 8 s to compile on an Intel laptop.

## Motion

GSAP core only. Motion either shows how something works (the scan, the pack coming off the shelf, a carton
unfolding, the receipt printing) or answers an action. Each scene plays once. With reduced motion, or without
GSAP, everything is in its final state from the start.

## Logos

The owner asked for real logos so that the packs look familiar. Most of these logos belong to someone else, so
their owners' published rules were checked on 2026-12-26. This is a reading of public pages, not legal advice.

**Shown**, drawn exactly as the owner drew them (`assets/img/logos/`): RetailAIM (five packs), SPAN eCLAPS, the MARii
EEV badge, PKFZ, Service 73, Senai Airport City, Contractor4U. No published rule against it was found for these.

**Also shown since 2026-12-27, by the site owner's decision** after being told the rules below. No written permission is on
file. If an owner objects, remove that one logo (see the end of this section):

| Owner | Its published rule |
|---|---|
| CIDB | [Logo guideline](https://www.cidb.gov.my/eng/corporate-logo-guideline/): written permission needed |
| LPPEH (LPEPH) | [Circular on unauthorised use of the Board's crest](https://lpeph.gov.my/storage/circular-2016/circular-26-unauthorized-use-of-the-boards-crest.pdf) |
| SIRIM and the Check Your Label icon | [SIRIM marks](https://www.sirim-qas.com.my/about/sirim-marks-labels/): use needs approval |
| Motorola Solutions | [Terms of use](https://www.motorolasolutions.com/en_xp/about/terms-use.html): no use of its marks without permission, and no link made from its name |
| UiTM | [Copyright notice](https://uitm.edu.my/en/others/disclaimer-and-copyright) |
| Abbott | [Site terms](https://www.abbott.com/en-my/homepage). Its [supplier terms for Malaysia](https://www.abbott.com/content/dam/corp/abbott/en-my/documents/pdfs/PO-Terms-and-Conditions-MY.pdf) also cover using its *name* on a website, which may bind RetailAIM |
| Port Klang Authority | Not clear |

**Still in plain type:** ClinicPlus, MyEMRO (no usable logo is public) and Kastam eCAF (its owner's crest is under "Never").

**Never:** the national coat of arms, the flag, or the Royal Malaysian Customs crest, also not redrawn or
simplified. [Act 414](https://lom.agc.gov.my/ilims/upload/portal/akta/LOM/EN/Act%20414%20(7_3_2018).pdf) forbids using them for a trade or
profession without the Minister's written permission. Four project screenshots were cropped so that they no longer show
an emblem.

**To remove a logo:** take `logo:` out of the project in `LOOKS` in `shelf-core.js` and delete its file; the pack then shows
`name`. Abbott and Motorola Solutions are white logos on a dark label. SIRIM's stands on the unpacked carton in `index.html`.

**To add a logo:** save it as `assets/img/logos/<name>.webp` (transparent, about 900 px wide),
add `logo: "<name>"` to the project in `LOOKS` in `shelf-core.js`, and add it here. A white
logo needs a dark label. A logo is never recoloured, cropped, tilted against its pack or combined with other marks.
The page never says "partners" or "trusted by", and the footer says whose the marks are.

## The job matcher

The matcher moved out of the chat into the page. `2026-07-30-recruiter-copilot-ai-scoring-design.md` still holds
for how a score is made. New:

- Every requirement shows its proof: the projects it was done in, as links to the packs, or the published fact.
- Each requirement is in exactly one list: done before, close, missing or not shown. They follow the posting's order.
- What the profile proves keeps the level of its proof, whatever the AI says (`contradictsProof` in the browser). The
  AI's doubt shows only in the confidence. The Worker does the same with a denial (`provenByKeywords`).
- Postings are read as people write them: WhatsApp and Markdown marks, "Requirements & Skills", number words, "between
  3 and 5 years", a degree with its list of fields, "is a plus" inside a line, Malay headings and durations.
- English and Malay count as met. They used to be left out, which cost points on nearly every Malaysian posting.
- Common technologies the profile lacks are named, so that a gap is as visible as a match.
- The report ends with up to five questions worth asking. While the AI works, no provisional score is shown.
- Without the cloud, the keyword report has the same lists and says what it is.

## AIMeer

The Worker's text model is `@cf/openai/gpt-oss-120b`, still on Cloudflare's free allowance. The knowledge file has one
line per project, taken from the page's own list, and an index of projects by skill and by status; both are
checked against the page by `tests/page.test.js`. Answers name projects, and the names are links to the packs.

Measured on 2026-12-26 with eight visitor questions: the 20B model said "roughly three years" of .NET (it is
since 2015) and invented billing in RetailAIM Plus. Cost: an answer reads about 4,000 tokens, so the free allowance
covers about 55 answers a day on the larger model, against about 90 on the smaller one. After that AIMeer falls back to its prepared answers.

## Weight

First view on a phone: page, styles, scripts, font, photo and the logos of the first packs, about 540 KB compressed. The 3D shelf adds three.js (190 KB
compressed), only where it is shown. PDF.js, JSZip and the on-device model load only when used.

## Checked by

`tests/page.test.js` (words in both languages, links and status, picture sizes, script order, knowledge file against page),
`tests/shelf-core.test.js` (boards, names, demo sums), `tests/chat-panel.test.js`, the `jd-*` tests and the harnesses in
`tools/`. By eye: 360 to 1920 px, both themes, both languages, reduced motion, no WebGL, keyboard only.
