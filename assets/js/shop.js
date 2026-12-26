/* The shelf at work. It takes the projects from the list in index.html and stands them on the 3D
   shelf (shelf-3d.js) or the flat one, finds a skill among them, and takes a pack down to show its
   label.

   The page is the only source of words: they are read from the list, and read again when the
   language changes. Without GSAP nothing moves and the flat shelf is used. If anything here fails,
   the list of projects stays on the page as it is. */
(function () {
  "use strict";

  const root = document.documentElement;
  const { SHELF, PackArt, SITE, gsap } = window;
  const byId = (id) => document.getElementById(id);
  const all = (query, from) => Array.from((from || document).querySelectorAll(query));
  const aisle = byId("shelf"), stage = byId("stage"), flat = byId("flat"), facts = byId("facts");
  const giveUp = () => { root.classList.remove("shop", "deep", "held"); root.classList.add("no-shop"); };
  if (!SHELF || !PackArt || !SITE || !stage) { giveUp(); return; }
  const version = new URL(document.currentScript.src).search;          /* ?v=, passed on to the module */

  /* the few strings that depend on a number or a state; everything else is in the page */
  const T = {
    en: {
      found: (skill, n, total) => `${skill}: found in ${n} of ${total} projects.`,
      unpack: "Unpack this project", back: "Put it back", turn: "Drag the pack to turn it.",
      gap: ["this space", "is free"], gapTag: "Your project",
      screen: (title) => `Screen from ${title}`
    },
    ms: {
      found: (skill, n, total) => `${skill}: ditemui dalam ${n} daripada ${total} projek.`,
      unpack: "Buka projek ini", back: "Letak semula", turn: "Seret bungkusan untuk memusingkannya.",
      gap: ["ruang ini", "kosong"], gapTag: "Projek anda",
      screen: (title) => `Paparan daripada ${title}`
    }
  };
  const say = () => T[SITE.lang()];

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  }

  /* ================= what is on the shelf: read from the list ================= */
  const packs = new Map();                      /* id -> its look (shelf-core.js) and its words (the page) */
  const rows = all("#list .shelf-row").map((row) => ({
    gap: row.querySelector(".projects").hasAttribute("data-gap"),
    signs: all(".rail", row).map((heading) => ({ heading, span: Number(heading.dataset.span) || 0 })),
    items: all(".project", row).map(function (li) {
      const { id, status, skills, shot } = li.dataset;
      const pack = { ...SHELF.LOOKS[id], id, li, status, skills: skills.split(" "), shot };
      packs.set(id, pack);
      return pack;
    })
  }));

  function readWords() {
    packs.forEach(function (p) {
      const text = (query) => (p.li.querySelector(query) || { textContent: "" }).textContent.trim();
      const [, part, made, status] = all("dl > div", p.li);
      p.title = text("h4");
      p.tag = text(".p-tag") || p.title;
      p.words = Array.from(p.li.querySelector(".p-pack").childNodes).filter((node) => node.nodeType === 3).map((node) => node.textContent.trim());
      p.part = part.querySelector("dd").textContent;
      p.madeWith = made.querySelector("dt").textContent;
      p.made = made.querySelector("dd").textContent;
      p.statusText = status.querySelector("dd > span").textContent;
    });
    rows.forEach((row) => row.signs.forEach(function (sign) {
      sign.name = sign.heading.querySelector("b").textContent;
      sign.text = sign.heading.querySelector("span").textContent;
    }));
  }

  /* ================= 3D or flat =================
     The reason for a flat shelf is written to #shelf's data-shelf. Read it before guessing. */
  const wide = window.matchMedia("(min-width: 860px)");
  let deep = null;                              /* true: 3D, false: flat, null: not decided yet */
  let broken = "";
  let shelf = null, starting = null;

  let drawable;
  function canDraw() {                          /* a real graphics card: a software one would make scrolling stutter */
    if (drawable !== undefined) return drawable;
    try {
      const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
      drawable = !!gl;
      if (gl) { const lose = gl.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext(); }
    } catch (e) { drawable = false; }
    return drawable;
  }
  function whyFlat() {
    if (broken) return broken;
    if (!gsap) return "no-gsap";
    if (SITE.calm.matches) return "reduced-motion";
    if (!wide.matches) return "narrow";
    if (navigator.connection && navigator.connection.saveData) return "save-data";
    return canDraw() ? "" : "no-webgl2";
  }
  function apply() {
    const why = whyFlat();
    if (deep === !why) return;
    const inHand = held;
    if (held) putBack(true);
    endOpening();
    deep = !why;
    aisle.dataset.shelf = why || "3d";
    root.classList.toggle("deep", deep);
    (deep ? stage : document.body).append(facts);
    flat.hidden = deep || !flat.firstChild;
    if (root.classList.contains("ready")) SITE.fitAll(false);          /* before that main.js will do it anyway */
    if (!deep) {
      if (shelf) shelf.asleep = true;
      art.then(function () {
        if (deep) return;
        buildFlat();
        const now = document.activeElement, same = inHand && (now === document.body || now === facts || stage.contains(now)) && flat.querySelector(`li[data-id="${inHand}"] .good`);
        if (same) same.focus({ preventScroll: true });                 /* its button on the 3D shelf is gone */
      }).catch(giveUp);
    } else if (shelf) {
      besideWords(shelf);
      shelf.resize();
      show();
    } else if (!starting) starting = start3D().catch((e) => fail("failed", e));
  }
  function fail(why, error) {
    if (error) console.warn("The 3D shelf is off: " + error.message);
    broken = why;
    apply();
  }

  /* ================= the 3D shelf ================= */
  const hits = new Map();                       /* id -> the real button that lies over a pack */
  const spot = {};
  const isDark = () => root.dataset.theme === "dark";
  const fullView = () => aisle.offsetTop + window.innerHeight * 1.2;   /* scrolled this far, the shelf is seen whole */
  const progress = () => Math.max(0, Math.min(1, (window.scrollY - aisle.offsetTop) / (window.innerHeight * 1.2)));
  const free = () => ({ gap: say().gap, gapTag: say().gapTag });

  function besideWords(s) {                     /* where the words end, on the first screen and beside the whole shelf */
    s.clear = [".intro", ".ask"].map((query) => document.querySelector(query).getBoundingClientRect().right + 34);
  }
  function place(s) {                           /* after every frame the buttons follow their packs */
    hits.forEach(function (hit) {
      Object.assign(hit, s.box(hit.pack, spot));
      const style = hit.button.style;
      style.transform = `translate(${hit.x.toFixed(1)}px, ${hit.y.toFixed(1)}px)`;
      style.width = hit.w.toFixed(1) + "px";
      style.height = hit.h.toFixed(1) + "px";
    });
  }

  async function start3D() {
    const [{ Shelf }] = await Promise.all([import("./shelf-3d.js" + version), art]);
    const lang = SITE.lang();
    const made = new Shelf(stage, { gsap, dark: isDark(), onFrame: place });
    made.onLost = () => fail("lost-context");
    made.asleep = true;                         /* no frame until everything on it can be drawn */
    made.texts = free();
    besideWords(made);
    await made.build(rows);
    await made.prepare();
    if (lang !== SITE.lang()) { made.texts = free(); made.relabel(false); }
    made.setDark(isDark(), false);
    shelf = made;
    makeHits();

    const view = { v: progress() };
    const turnTo = gsap.quickTo(view, "v", { duration: .35, ease: "power2.out", onUpdate: () => shelf.setView(view.v) });
    window.addEventListener("scroll", () => { if (deep) turnTo(progress()); }, { passive: true });
    new IntersectionObserver(function (entries) {
      shelf.asleep = !deep || !entries[entries.length - 1].isIntersecting;
      if (!shelf.asleep) shelf.invalidate(true);
    }).observe(stage);

    stage.addEventListener("pointermove", function (e) {               /* the camera leans a little with the pointer */
      if (held || !deep || e.pointerType === "touch") return;
      gsap.to(shelf.pointer, { x: e.clientX / window.innerWidth - .5, y: e.clientY / window.innerHeight - .5, duration: .9, ease: "power2.out", overwrite: true, onUpdate: () => shelf.invalidate() });
    });
    let from = null;                            /* a pack in the hand turns when dragged */
    stage.addEventListener("pointerdown", function (e) {
      if (!held || facts.contains(e.target)) return;
      from = [e.clientX, e.clientY];
      stage.setPointerCapture(e.pointerId);
      stage.classList.add("turning");
    });
    stage.addEventListener("pointermove", function (e) {
      if (!from) return;
      shelf.turn(e.clientX - from[0], e.clientY - from[1]);
      from = [e.clientX, e.clientY];
    });
    ["pointerup", "pointercancel"].forEach((name) => stage.addEventListener(name, function () {
      from = null;
      stage.classList.remove("turning");
    }));

    if (deep) show();                           /* else the window became narrow meanwhile, and apply() shows it later */
  }
  /* the shelf comes on, for the first time or again, in the state the page is in by now */
  function show() {
    const first = !stage.classList.contains("live");
    shelf.asleep = false;
    shelf.setView(progress());
    shelf.draw();
    stage.classList.add("live");
    if (first) { if (held) shelf.wake(); else open(); }
    if (held) shelf.pick(held); else find(skill);
  }

  /* one real button per pack, in reading order; the free space links to the contact section */
  function makeHits() {
    const ids = rows.flatMap((row) => row.items.map((p) => p.id).concat(row.gap ? "gap" : []));
    ids.forEach(function (id) {
      const button = el(id === "gap" ? "a" : "button", "hit"), mark = el("i", "mark", el("span"));
      mark.setAttribute("aria-hidden", "true");
      button.append(mark);
      hits.set(id, { button, mark, pack: shelf.packs.get(id) });
      byId("overlay").append(button);
      if (id === "gap") { button.href = "#contact"; return; }
      button.type = "button";
      button.addEventListener("click", () => pick(id));
      button.addEventListener("pointerenter", () => point(id, true));
      button.addEventListener("pointerleave", () => point(id, false));
      button.addEventListener("blur", () => point(id, false));
      button.addEventListener("focus", function () {
        if (!button.matches(":focus-visible")) return;
        point(id, true);
        if (shelf.view < .97) window.scrollTo({ top: fullView() });
      });
    });
    nameHits();
  }
  function nameHits() {
    hits.forEach(function (hit, id) {
      const p = packs.get(id);
      hit.button.setAttribute("aria-label", p ? `${p.title}. ${p.statusText}` : say().gapTag);
      if (p) hit.mark.firstChild.textContent = p.tag;
    });
  }
  function point(id, on) {
    if (held || opening) return;
    const { mark } = hits.get(id), stays = skill && packs.get(id).skills.includes(skill);
    shelf.hover(on ? id : null);
    gsap.to(mark, { "--on": on || stays ? 1 : 0, scale: 1, duration: .16, overwrite: true });
  }

  /* detection brackets: they snap on from left to right */
  const snap = (hit, delay) => gsap.fromTo(hit.mark, { "--on": 0, scale: 1.22 }, { "--on": 1, scale: 1, duration: .3, delay, ease: "back.out(2)" });
  function mark(ids) {
    const found = (ids || []).map((id) => hits.get(id)).filter(Boolean).sort((a, b) => a.x - b.x);
    hits.forEach(function (hit) {
      gsap.killTweensOf(hit.mark);
      if (!found.includes(hit)) gsap.to(hit.mark, { "--on": 0, duration: .18 });
    });
    found.forEach((hit, i) => snap(hit, .12 + i * .035));
  }

  /* The one set piece: the lights come on, then the detector passes over and finds every pack. */
  let opening = null;
  function open() {
    shelf.wake();
    if (window.scrollY > window.innerHeight * .4) return;
    const line = byId("scanline"), start = shelf.clear[0] - 30, end = stage.clientWidth, at = { x: start };
    const waiting = new Set(Array.from(hits.values()).filter((hit) => !hit.pack.p.gap
      && hit.x + hit.w / 2 > start && hit.x + hit.w < end + 60 && hit.y > 40 && hit.y + hit.h < window.innerHeight + 30));
    const marks = Array.from(waiting, (hit) => hit.mark);
    opening = gsap.timeline({ delay: 1.05 })
      .set(line, { opacity: 1 })
      .to(at, {
        x: end + 130, duration: 1.7, ease: "none",
        onUpdate() {
          line.style.transform = `translateX(${at.x}px)`;
          waiting.forEach(function (hit) {
            if (at.x < hit.x + hit.w / 2) return;
            waiting.delete(hit);
            snap(hit, 0);
          });
        }
      })
      .set(line, { opacity: 0 })
      .to(marks, { "--on": 0, duration: .45, stagger: .04 }, "+=1.5")
      .add(() => { opening = null; });
  }
  function endOpening() {
    if (!opening) return;
    opening.kill();
    opening = null;
    gsap.set("#scanline", { opacity: 0 });
    mark(skill ? having(skill) : null);
  }

  /* ================= the flat shelf ================= */
  function paint(canvas, p, width) {            /* width in css px */
    const k = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * k);
    canvas.height = Math.round(width * k * p.h / p.w);
    PackArt.flat(canvas.getContext("2d"), p, canvas.width, canvas.height, canvas.width / p.w);
  }
  function buildFlat(turn) {
    const columns = wide.matches ? 6 : 3, boards = SHELF.boards(rows, columns);
    const room = (p) => Math.max(p.w, 1.18);    /* a slim pack still needs a readable label under it */
    const widest = Math.max(...boards.map((board) => board.items.reduce((sum, p) => sum + room(p), 0)));
    const pictures = [];
    const focused = document.activeElement.closest("#flat li"), keep = focused && focused.dataset.id;
    let employer = "";
    flat.hidden = false;
    flat.replaceChildren();
    boards.forEach(function (board) {
      const signs = board.first ? board.row.signs.filter((sign) => sign.name !== employer) : [];
      if (signs.length) flat.append(el("p", "bay-sign", ...signs.map((sign) => el("span", "", el("b", "", sign.name), " " + sign.text))));
      employer = board.row.signs[board.row.signs.length - 1].name;

      const goods = el("ul", "goods");
      goods.style.gridTemplateColumns = board.items.map((p) => `calc((100% - ${columns * 12 + 12}px) * ${(room(p) / widest).toFixed(4)})`).join(" ");
      board.items.forEach(function (p, i) {
        const li = el("li");
        li.dataset.id = p.id;
        li.style.gridColumn = i + 1;
        li.style.setProperty("--k", (p.w / room(p)).toFixed(3));
        if (p.gap) {
          const { gap, gapTag } = say(), link = el("a", "good space", el("i", "", gap[0], el("br"), gap[1]), el("span", "price live", el("b", "", gapTag)));
          link.href = "#contact";
          li.append(link);
        } else {
          const picture = el("canvas"), button = el("button", "good", picture, el("span", "price " + p.status, el("b", "", p.tag), " " + p.statusText));
          button.type = "button";
          button.addEventListener("click", () => pick(p.id));
          pictures.push([picture, p]);
          li.append(button);
        }
        goods.append(li);
      });
      flat.append(goods);
    });
    const sizes = pictures.map(([picture]) => picture.clientWidth);     /* read them all, then paint them all */
    pictures.forEach(([picture, p], i) => paint(picture, p, sizes[i]));
    if (turn && gsap && !SITE.calm.matches) gsap.from(pictures.map(([picture]) => picture), { rotationY: -90, duration: .34, stagger: .016, ease: "power2.out", clearProps: "transform" });
    if (skill) find(skill);
    if (keep) flat.querySelector(`li[data-id="${keep}"] .good`).focus({ preventScroll: true });     /* a rebuild keeps the keyboard's place */
  }

  /* ================= skills ================= */
  const chips = all("#skill-chips .chip"), found = byId("found");
  let skill = null;
  const having = (id) => Array.from(packs.values()).filter((p) => p.skills.includes(id)).map((p) => p.id);

  /* project names as links that take the pack down; `first` runs before that */
  function names(ids, first) {
    return ids.flatMap(function (id, i) {
      const link = el("a", "link", packs.get(id).title);
      link.href = "#p-" + id;                   /* the same project in the plain list */
      link.addEventListener("click", function (event) {
        event.preventDefault();
        link.focus({ preventScroll: true });    /* Safari doesn't focus what is clicked; putBack() returns here */
        if (first) first();
        pick(id);
      });
      return i ? [", ", link] : [link];
    });
  }
  function find(id, go) {
    endOpening();
    skill = id;
    chips.forEach((chip) => chip.setAttribute("aria-pressed", String(chip.dataset.skill === id)));
    const ids = id ? having(id) : null;
    if (shelf && deep) { shelf.find(ids); mark(ids); }
    all(".goods li", flat).forEach(function (li) {
      const on = !!ids && ids.includes(li.dataset.id);
      li.classList.toggle("on", on);
      li.classList.toggle("off", !!ids && !on);
    });
    found.replaceChildren();
    if (!ids) return;
    const label = chips.find((chip) => chip.dataset.skill === id).textContent;
    found.append(el("b", "", say().found(label, ids.length, packs.size)), " ", ...names(ids));
    const first = go && !deep && flat.querySelector(".goods .on");
    if (first) {                                /* on a phone the finder sticks to the top and the shelf comes up under it */
      const above = wide.matches ? 150 : document.querySelector(".finder").offsetHeight + 90;
      window.scrollTo({ top: first.closest(".goods").getBoundingClientRect().top + window.scrollY - above });
    }
  }
  chips.forEach((chip) => chip.addEventListener("click", () => find(skill === chip.dataset.skill ? null : chip.dataset.skill, true)));

  byId("as-list").addEventListener("click", function () {
    const list = byId("list"), isOpen = list.classList.toggle("open");
    this.setAttribute("aria-expanded", String(isOpen));
    if (isOpen) list.scrollIntoView();
  });

  /* ================= a pack in the hand ================= */
  let held = null, heldAt = 0, opener = null, asked = 0;
  const others = all("body > header, body > main, body > footer, .chat-launcher");

  function fillFacts(id) {
    const p = packs.get(id), t = say();
    const title = el("h2", "", p.title), back = el("button", "btn", t.back);
    title.id = "facts-h";
    back.type = "button";
    back.addEventListener("click", () => putBack());
    const actions = el("p", "actions", ...all(".p-link", p.li).map(function (link, i) {
      const button = link.cloneNode(true);
      button.className = i ? "btn" : "btn btn-main";
      return button;
    }));
    if (byId("case-" + id)) {
      const more = el("a", "btn", t.unpack);
      more.href = "#case-" + id;
      more.addEventListener("click", function () { opener = null; putBack(); });
      actions.append(more);
    }
    actions.append(back);
    facts.replaceChildren(el("canvas"), title, p.li.querySelector(".p-does").cloneNode(true), p.li.querySelector("dl").cloneNode(true), actions, el("p", "turn", t.turn));
    facts.firstChild.setAttribute("aria-hidden", "true");
    if (p.shot) {                               /* data-shot: file, width, height */
      const [file, width, height] = p.shot.split(" "), img = el("img");
      img.width = width;
      img.height = height;
      img.style.width = `min(100%, ${Math.round(Math.min(width, 380 * width / height))}px)`;
      img.alt = t.screen(p.title);
      img.src = "assets/img/projects/" + file;
      facts.append(el("figure", "", img));
    }
    if (deep) return;
    const width = Math.min(150, 150 * p.w / p.h);
    facts.firstChild.style.width = width + "px";
    paint(facts.firstChild, p, width);
  }

  /* the visitor has scrolled past the shelf (a link in a chat answer, say): go back to it first */
  function shelfInView() {
    if (aisle.getBoundingClientRect().bottom > window.innerHeight * .98) return null;
    const top = fullView(), t0 = performance.now();
    window.scrollTo({ top });
    return new Promise(function (done) {
      requestAnimationFrame(function look(now) {
        if (Math.abs(window.scrollY - top) < 3 || now - t0 > 1600) done(); else requestAnimationFrame(look);
      });
    });
  }

  async function pick(id) {
    endOpening();
    if (held === id) return;
    const turn = ++asked, focused = document.activeElement;
    if (held) putBack(true);
    opener = focused && focused.closest(".hit, .good, .link, .chat-launcher");
    if (deep && shelf) {
      await shelfInView();
      if (turn !== asked) return;
      mark(null);
      shelf.pick(id);
    }
    held = id;
    heldAt = window.scrollY;
    root.classList.add("held");
    fillFacts(id);
    facts.hidden = false;
    facts.setAttribute("aria-modal", String(!deep));
    if (!deep) others.forEach((part) => { part.inert = true; });
    facts.scrollTop = 0;
    facts.focus({ preventScroll: true });
    if (!gsap || SITE.calm.matches) return;
    if (deep) {
      gsap.fromTo(facts, { opacity: 0, xPercent: 6, yPercent: -50, y: 0 }, { opacity: 1, xPercent: 0, yPercent: -50, duration: .5, delay: .4, ease: "power3.out" });
      return;
    }
    gsap.from(facts, { opacity: 0, duration: .25 });
    const from = flat.querySelector(`li[data-id="${id}"] canvas`), picture = facts.firstChild;
    if (!from) return;                          /* the pack flies from the shelf into the panel, turning once */
    const a = from.getBoundingClientRect(), b = picture.getBoundingClientRect();
    gsap.from(picture, { x: a.left - b.left, y: a.top - b.top, scale: a.width / b.width, transformOrigin: "0 0", rotationY: -360, duration: .8, ease: "power3.out" });
  }

  function putBack(fast) {
    if (!held) return;
    const id = held;
    held = null;
    root.classList.remove("held");
    others.forEach((part) => { part.inert = false; });
    if (gsap) { gsap.killTweensOf([facts, facts.firstChild]); gsap.set(facts, { clearProps: "all" }); }
    facts.hidden = true;
    if (shelf && deep) {
      shelf.putBack(fast);
      if (skill) mark(having(skill));
    }
    if (!opener) return;
    if (!opener.isConnected) opener = flat.querySelector(`li[data-id="${id}"] .good`);     /* the shelf was rebuilt meanwhile */
    if (opener) opener.focus({ preventScroll: true });
    opener = null;
  }

  document.addEventListener("keydown", function (e) {
    if (!held) return;
    if (e.key === "Escape") putBack();
    else if (deep && shelf && (e.key === "ArrowLeft" || e.key === "ArrowRight")) shelf.turn(e.key === "ArrowLeft" ? -30 : 30, 0);
  });
  /* A tap beside the panel closes it and does nothing else. On the way down, so that it neither reaches
     what lies under it nor is taken for the click that opened the panel. */
  document.addEventListener("click", function (e) {
    if (!held || deep || facts.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    putBack();
  }, true);
  window.addEventListener("scroll", function () {
    if (held && deep && Math.abs(window.scrollY - heldAt) > 140) { opener = null; putBack(); }
    if (opening && window.scrollY > window.innerHeight * .25) endOpening();
  }, { passive: true });

  /* ================= language, theme, size ================= */
  document.addEventListener("site:lang", function () {
    endOpening();
    readWords();
    if (shelf) {
      shelf.texts = free();
      nameHits();
      shelf.relabel(deep);
    }
    if (!deep) buildFlat(true);
    else if (skill) find(skill);
    if (held) fillFacts(held);
  });
  document.addEventListener("site:theme", () => { if (shelf) shelf.setDark(isDark(), deep); });
  SITE.calm.addEventListener("change", apply);

  /* a phone's address bar sliding away is not a new size */
  const size = () => window.innerWidth + "x" + (wide.matches ? window.innerHeight : "");
  let known = size(), wait = 0;
  window.addEventListener("resize", function () {
    if (size() === known) return;
    clearTimeout(wait);
    wait = setTimeout(function () {
      const was = deep;
      known = size();
      apply();
      if (was !== deep) return;
      if (!deep) { buildFlat(); return; }
      SITE.fitAll(false);                       /* the title depends on the height as well */
      if (shelf) { besideWords(shelf); shelf.resize(); }
    }, 140);
  });

  /* ================= start ================= */
  readWords();
  const art = PackArt.ready(Array.from(new Set(Array.from(packs.values(), (p) => p.logo).filter(Boolean))));
  root.classList.add("shop");
  try { apply(); } catch (e) { giveUp(); throw e; }
  window.SHOP = { pick, names };                /* for AIMeer's answers */

  /* a link straight to a project (#p-ir) takes its pack down; other targets have moved by now */
  Promise.all([art, starting]).then(function () {
    const id = window.location.hash.slice(1), target = id && byId(id);
    if (!target) return;
    if (id.startsWith("p-") && packs.has(id.slice(2))) pick(id.slice(2));
    else target.scrollIntoView({ behavior: "instant" });
  });
})();
