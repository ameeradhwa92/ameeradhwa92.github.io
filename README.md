# ameeradhwa92.github.io

Portfolio of **Ameer Adhwa Bin Mohamad**, Full Stack Web Specialist in Shah Alam, Malaysia.

His newest work is software that finds every product in a photo of a shop shelf, so the portfolio is a
shop shelf and his 22 projects are the products. Pick one up to read its label, pick a skill to see where he
used it, or paste a job description and get a report on what he has done before, what is close and what is
missing. **AIMeer**, a chatbot, answers questions from the same facts. English and Bahasa Melayu, light and dark.

**Live:** https://ameeradhwa92.github.io/

## Structure

```
index.html              The whole page: every section, the English words, the 22 projects
assets/css/style.css    All styling
assets/js/main.js       Language, theme, menu, certificates, headings that fill their line
assets/js/i18n.js       Bahasa Melayu words
assets/js/shelf-core.js, pack-art.js, shop.js, shelf-3d.js
                        The shelf: rules, painter, behaviour, and the 3D version (three.js)
assets/js/demos.js      The four unpacked projects
assets/js/motion.js     GSAP scenes: year blocks, cartons, the receipt
assets/js/jd-*.js       The job matcher: read a posting, match it, check the cloud's answer
assets/js/chatbot.js    AIMeer and the match report
assets/js/aimeer-local-*.js
                        Private mode: a small model in the visitor's own browser
assets/data/            AIMeer's knowledge file and the evidence the matcher may cite
assets/img/             Photos, project screenshots, logos
assets/fonts/           Archivo, self-hosted
assets/vendor/          GSAP, three.js, PDF.js, JSZip, Transformers.js (pins in its README)
assets/resume/          The résumé (PDF)
cloud/                  Cloudflare Worker for AIMeer's AI tier (deployed by hand, see cloud/README.md)
tests/, tools/          node --test suite plus extra harnesses (see CLAUDE.md, "Running locally")
docs/                   Design records and the résumé's source (not part of the published page)
```

Hand-built static HTML, CSS and JavaScript: no framework, no build step, and libraries are vendored, not fetched.
GitHub Pages publishes the repo root (`.nojekyll` disables Jekyll processing). Guidance for contributors and coding
agents is in `CLAUDE.md`.

Logos and product names belong to their owners and are shown only to identify the projects.
