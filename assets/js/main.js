/* The words, the theme, the menu, the certificates, and the headings that fill their line.
   No dependencies: with GSAP, WebGL or every other script missing, all of this still works.
   shop.js builds the shelf on top of it and listens for site:lang and site:theme. */
(function () {
  "use strict";

  const root = document.documentElement;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  const byId = (id) => document.getElementById(id);
  const all = (query) => Array.from(document.querySelectorAll(query));
  const save = (key, value) => { try { localStorage.setItem(key, value); } catch (e) { /* private window */ } };
  const announce = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail: detail }));

  /* ---------- theme: a shop with the lights on, or after hours ----------
     The head script has already chosen; until the visitor picks one, the device's setting leads. */
  const WALL = { light: "#DDE6E3", dark: "#0F2823" }; /* --wall in style.css */
  const themeBtn = byId("theme-toggle");
  const themeMeta = document.querySelector('meta[name="theme-color"]');

  function setTheme(theme) {
    root.dataset.theme = theme;
    if (themeMeta) themeMeta.content = WALL[theme];
    if (themeBtn) themeBtn.setAttribute("aria-pressed", String(theme === "dark"));
    announce("site:theme", { theme: theme });
  }
  setTheme(root.dataset.theme === "dark" ? "dark" : "light");
  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      setTheme(next);
      save("theme", next);
    });
  }
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function (e) {
    let chosen = null;
    try { chosen = localStorage.getItem("theme"); } catch (err) { /* private window */ }
    if (!chosen) setTheme(e.matches ? "dark" : "light");
  });

  /* ---------- language: English is the page itself, Malay comes from i18n.js ----------
     data-i18n swaps the markup inside, data-i18n-aria the accessible name, data-i18n-alt the
     description of a picture. A name or description can borrow the key of some visible text. */
  const langBtn = byId("lang-toggle");
  const metaDesc = document.querySelector('meta[name="description"]');
  const EN = { "meta.title": document.title, "meta.desc": metaDesc ? metaDesc.content : "" };
  const keep = (key, text) => { if (!(key in EN)) EN[key] = text; };
  all("[data-i18n]").forEach((el) => keep(el.dataset.i18n, el.innerHTML));
  all("[data-i18n-aria]").forEach((el) => keep(el.dataset.i18nAria, el.getAttribute("aria-label")));
  all("[data-i18n-alt]").forEach((el) => keep(el.dataset.i18nAlt, el.alt));
  const plain = (html) => String(html).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "");

  function setLang(lang) {
    const dict = lang === "ms" ? window.I18N_MS || {} : EN;
    all("[data-i18n]").forEach(function (el) {
      const text = dict[el.dataset.i18n];
      if (text == null) return;
      el.innerHTML = text;
      if ("fit" in el.dataset) lines.delete(el);
    });
    all("[data-i18n-aria]").forEach(function (el) {
      const text = dict[el.dataset.i18nAria];
      if (text != null) el.setAttribute("aria-label", plain(text));
    });
    all("[data-i18n-alt]").forEach(function (el) {
      const text = dict[el.dataset.i18nAlt];
      if (text != null) el.alt = plain(text);
    });
    document.title = dict["meta.title"] || EN["meta.title"];
    if (metaDesc) metaDesc.content = dict["meta.desc"] || EN["meta.desc"];
    root.lang = lang;
    root.dataset.lang = lang;
    nameLangButton(lang);
  }
  function nameLangButton(lang) {
    if (!langBtn) return;
    langBtn.innerHTML = lang === "ms" ? '<span lang="en">EN</span>' : '<span lang="ms">BM</span>';
    langBtn.setAttribute("aria-label", lang === "ms" ? "Read this page in English" : "Baca halaman ini dalam Bahasa Melayu");
  }
  const lang = () => (root.dataset.lang === "ms" ? "ms" : "en");

  /* ---------- headings that fill their line ----------
     Archivo has a width axis, so every line of a [data-fit] heading is set at the size and width
     that make it end exactly at the edge, like the name on the front of a pack. <br> marks the
     lines. Without this script the heading is plain text at the size style.css gives it. */
  const lines = new WeakMap();   /* heading -> its lines of text */
  const widths = new Map();      /* line -> its measurements at 100px */
  let meter = null, pen = null;

  function measure(text) {
    if (widths.has(text)) return widths.get(text);
    if (!meter) {
      meter = document.body.appendChild(document.createElement("span"));
      meter.className = "meter";
      pen = document.createElement("canvas").getContext("2d");
    }
    const at = [62, 100, 125].map(function (stretch) {
      meter.style.fontStretch = stretch + "%";
      meter.textContent = text;
      return meter.getBoundingClientRect().width;
    });
    pen.font = "830 100px Archivo";
    if ("letterSpacing" in pen) pen.letterSpacing = "-3px";
    const box = pen.measureText(text);
    const found = {
      narrow: at[0], normal: at[1], wide: at[2],
      left: -box.actualBoundingBoxLeft, right: at[1] - box.actualBoundingBoxRight, /* empty space either side of the ink */
      up: box.actualBoundingBoxAscent / 100, down: Math.max(0, box.actualBoundingBoxDescent) / 100,
      base: (box.fontBoundingBoxAscent - box.fontBoundingBoxDescent) / 200
    };
    widths.set(text, found);
    return found;
  }
  /* width of the ink at 100px, for a stretch between 62% and 125% */
  function ink(m, stretch) {
    const width = stretch <= 100
      ? m.narrow + (m.normal - m.narrow) * (stretch - 62) / 38
      : m.normal + (m.wide - m.normal) * (stretch - 100) / 25;
    return width - (m.left + m.right) * stretch / 100;
  }
  /* one long line becomes two on a narrow screen, split where the halves are closest in length */
  function halve(text) {
    const words = text.split(" ");
    let best = [text], least = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
      const gap = Math.abs(a.length - b.length);
      if (gap < least) { least = gap; best = [a, b]; }
    }
    return best;
  }

  function fit(el, move) {
    if (!lines.has(el)) lines.set(el, el.innerHTML.split(/<br\s*\/?>/i).map((part) => plain(part).replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim()).filter(Boolean));
    const width = el.clientWidth;
    if (!width) return;
    let text = lines.get(el);
    if (text.length === 1 && width < 640) text = halve(text[0]);
    const m = text.map(measure);
    const longest = m.reduce((a, b) => (b.normal > a.normal ? b : a));
    const size0 = 100 * width / ink(longest, 86);          /* the longest line sits a little condensed */
    let below = 0;
    const spans = text.map(function (line, i) {
      const q = m[i], need = width * 100 / size0;
      let stretch = 62, size = size0;
      if (need >= ink(q, 125)) { stretch = 125; size = 100 * width / ink(q, 125); }
      else if (need <= ink(q, 62)) size = 100 * width / ink(q, 62);
      else {
        let lo = 62, hi = 125;
        for (let k = 0; k < 14; k++) { stretch = (lo + hi) / 2; if (ink(q, stretch) < need) lo = stretch; else hi = stretch; }
      }
      const span = document.createElement("span");
      span.textContent = line;
      span.style.fontSize = size.toFixed(2) + "px";
      span.style.fontStretch = stretch.toFixed(2) + "%";
      span.style.marginLeft = (-q.left * stretch / 1e4 * size).toFixed(2) + "px";
      /* lines are spaced by their real letter heights, so a line with no tails sits close to the next */
      const above = (.5 + q.base - q.up) * size;
      span.style.marginTop = (i ? Math.max(size0 * .13, 5) - below - above : -above).toFixed(2) + "px";
      below = (.5 - q.base - q.down) * size;
      return span;
    });
    el.replaceChildren.apply(el, spans.reduce((out, span, i) => out.concat(i ? [" ", span] : [span]), []));
    el.style.setProperty("--trim", (-below).toFixed(2) + "px"); /* so the gap below is counted from the letters */
    if (!move || calm.matches) return;
    spans.forEach(function (span, i) {                     /* condensed letters widen until they reach the edge */
      const end = span.style.fontStretch;
      if (parseFloat(end) < 66) return;
      span.style.fontStretch = "62%";
      void span.offsetWidth;
      span.style.transition = "font-stretch .75s cubic-bezier(.16, 1, .3, 1) " + i * .07 + "s";
      span.style.fontStretch = end;
    });
  }
  function fitAll(move) {
    all("[data-fit]").forEach(function (el) {
      const box = el.getBoundingClientRect();
      fit(el, move && box.bottom > 0 && box.top < window.innerHeight);
    });
  }

  window.SITE = { lang: lang, calm: calm, fit: fit, fitAll: fitAll };

  /* ---------- first paint: words in place, then headings, then show the page ---------- */
  if (lang() === "ms") setLang("ms"); else nameLangButton("en");
  const font = document.fonts && document.fonts.load ? document.fonts.load("830 100px Archivo") : Promise.resolve();
  let late = false;
  Promise.race([font, new Promise((done) => setTimeout(done, 1500))]).catch(() => {}).then(function () {
    late = !document.fonts || !document.fonts.check("830 100px Archivo");
    fitAll(true);
    root.classList.add("ready");
  });
  font.then(function () {                                  /* it came after the page was shown: measure again */
    if (!late) return;
    widths.clear();
    fitAll(false);
  }, () => {});
  if (langBtn) {
    langBtn.addEventListener("click", function () {
      const next = lang() === "ms" ? "en" : "ms";
      setLang(next);
      save("lang", next);
      fitAll(true);
      announce("site:lang", { lang: next });
    });
  }
  let lastWidth = window.innerWidth, wait = 0;
  window.addEventListener("resize", function () {
    if (window.innerWidth === lastWidth) return;            /* a phone's address bar sliding away */
    clearTimeout(wait);
    wait = setTimeout(function () { lastWidth = window.innerWidth; fitAll(false); }, 120);
  });

  /* on a phone AIMeer's button waits until the first screen, which has its own buttons, is past */
  const past = () => root.classList.toggle("past", window.scrollY > window.innerHeight * .75);
  window.addEventListener("scroll", past, { passive: true });
  past();

  /* ---------- menu, on screens too narrow for the links ---------- */
  const menuBtn = byId("menu-toggle");
  function setMenu(open) {
    root.classList.toggle("menu-open", open);
    menuBtn.setAttribute("aria-expanded", String(open));
  }
  if (menuBtn) {
    menuBtn.addEventListener("click", () => setMenu(!root.classList.contains("menu-open")));
    all("#nav a").forEach((a) => a.addEventListener("click", () => setMenu(false)));
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !root.classList.contains("menu-open")) return;
      setMenu(false);
      menuBtn.focus();
    });
  }

  /* ---------- certificates: scans in a dialog; without it the link opens the PDF ---------- */
  const viewer = byId("cert-modal");
  if (viewer && viewer.showModal) {
    const body = viewer.querySelector(".cert-modal-body");
    all("[data-cert]").forEach(function (link) {
      link.addEventListener("click", function (e) {
        e.preventDefault();
        const job = link.closest(".job");
        const title = link.dataset.title || (job && job.querySelector(".r").textContent) || link.textContent;
        const pages = Number(link.dataset.pages) || 1;
        byId("cert-modal-title").textContent = title;
        byId("cert-modal-download").href = link.href;
        body.replaceChildren.apply(body, Array.from({ length: pages }, function (_, i) {
          const img = document.createElement("img");
          img.src = "assets/certs/img/" + link.dataset.cert + "-" + (i + 1) + ".jpg";
          img.alt = title + " (" + (i + 1) + "/" + pages + ")";
          return img;
        }));
        viewer.showModal();
        body.scrollTop = 0;
      });
    });
    viewer.addEventListener("click", function (e) {
      if (e.target === viewer || e.target.closest("[data-close]")) viewer.close();
    });
  }
})();
