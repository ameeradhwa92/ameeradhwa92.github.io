/* The four unpacked projects: opening a carton on a phone, and the small demo inside each one.
   Mouse, finger and keyboard all work, and none of it needs GSAP: style.css does the moving. */
(function () {
  "use strict";

  const byId = (id) => document.getElementById(id);
  const all = (query, from) => Array.from((from || document).querySelectorAll(query));
  const cases = byId("cases"), { SHELF, PackArt, SITE } = window;
  if (!cases || !SITE) return;

  const T = {
    en: {
      calls: (n) => `This path makes ${n} calls to Salesforce.`,
      again: "Scan again",
      close: (v) => `Good box. It overlaps the real one by ${v}%.`,
      loose: (v) => `That overlaps by ${v}%. The model needs at least 50%. Try again, tighter.`,
      learn: "Once a reviewer accepts a box like this, it can join the dataset that trains the next version of the model."
    },
    ms: {
      calls: (n) => `Laluan ini membuat ${n} panggilan ke Salesforce.`,
      again: "Imbas semula",
      close: (v) => `Kotak yang baik. Pertindihannya ${v}% dengan kotak sebenar.`,
      loose: (v) => `Pertindihannya ${v}%. Model memerlukan sekurang-kurangnya 50%. Cuba lagi, lebih rapat.`,
      learn: "Setelah penyemak menerima kotak seperti ini, kotak itu boleh dimasukkan ke dalam set data yang melatih versi model seterusnya."
    }
  };
  const say = () => T[SITE.lang()];

  /* ---------- cartons: on a phone only the front shows until someone opens it ---------- */
  function open(carton) { if (carton) carton.classList.add("opened"); }
  all(".carton .open").forEach((button) => button.addEventListener("click", function () {
    const carton = button.closest(".carton"), label = carton.querySelector(".label");
    open(carton);
    label.tabIndex = -1;                        /* the button is gone now, so focus moves to what it opened */
    label.focus({ preventScroll: true });
  }));
  document.addEventListener("click", function (e) {
    const link = e.target.closest && e.target.closest('a[href^="#case-"]');
    if (link) open(byId(link.getAttribute("href").slice(1)));
  });
  if (window.location.hash.startsWith("#case-")) open(byId(window.location.hash.slice(1)));

  /* ---------- shelf image recognition: draw the box the model missed ---------- */
  (function drawing() {
    const area = byId("draw"), canvas = byId("draw-c"), says = byId("draw-say");
    if (!area || !SHELF || !PackArt) return;
    const c = canvas.getContext("2d"), scene = document.createElement("canvas");
    const zone = area.appendChild(document.createElement("span"));     /* the part a finger can draw on; the rest still scrolls */
    zone.className = "zone";
    scene.width = canvas.width;
    scene.height = canvas.height;
    let things = [], milk = null, drawn = null, from = null, good = false;

    function paint() {
      const box = function (b, width, fill) {
        c.lineWidth = width + 5;
        c.strokeStyle = "rgba(255,255,255,.9)";
        c.strokeRect(b.x, b.y, b.w, b.h);
        c.lineWidth = width;
        c.strokeStyle = "#2A3CF5";              /* --mark in style.css */
        c.strokeRect(b.x, b.y, b.w, b.h);
        if (fill) { c.fillStyle = "rgba(42,60,245,.16)"; c.fillRect(b.x, b.y, b.w, b.h); }
      };
      c.drawImage(scene, 0, 0);
      things.forEach((b) => { if (b !== milk) box(around(b), 6); });
      if (drawn) box(drawn, 7, !good);
    }
    const around = (b) => ({ x: b.x - 5, y: b.y - 5, w: b.w + 10, h: b.h + 10 });

    function setScene() {
      things = PackArt.groceries(scene.getContext("2d"), SITE.lang(), scene.width, scene.height);
      milk = things.find((b) => b.id === "milk");
      const across = canvas.width / 100, down = canvas.height / 100;
      zone.style.left = (milk.x - milk.w * .35) / across + "%";
      zone.style.top = Math.max(0, milk.y - milk.h * .3) / down + "%";
      zone.style.width = milk.w * 1.7 / across + "%";
      zone.style.height = milk.h * 1.5 / down + "%";
      if (drawn) judge(); else paint();
    }
    function judge() {
      const percent = Math.round(SHELF.overlap(drawn, milk) * 100);
      good = percent >= 50;
      says.textContent = good ? say().close(percent) + " " + say().learn : say().loose(percent);
      paint();
    }
    function where(e) {
      const box = canvas.getBoundingClientRect(), part = (v) => Math.max(0, Math.min(1, v));
      return { x: part((e.clientX - box.left) / box.width) * canvas.width, y: part((e.clientY - box.top) / box.height) * canvas.height };
    }

    area.addEventListener("pointerdown", function (e) {
      if (e.button || (e.pointerType === "touch" && e.target !== zone)) return;
      e.preventDefault();
      from = where(e);
      good = false;
      area.setPointerCapture(e.pointerId);
    });
    area.addEventListener("pointermove", function (e) {
      if (!from) return;
      const to = where(e);
      drawn = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) };
      paint();
    });
    const lift = function () {
      if (!from) return;
      from = null;
      if (drawn && drawn.w > 14 && drawn.h > 14) judge(); else { drawn = null; paint(); }
    };
    area.addEventListener("pointerup", lift);
    area.addEventListener("pointercancel", lift);

    byId("draw-auto").addEventListener("click", function () {
      const goal = around(milk), t0 = performance.now(), time = SITE.calm.matches ? 1 : 800;
      good = false;
      requestAnimationFrame(function step(now) {
        const t = Math.max(0, Math.min(1, (now - t0) / time)), k = t * t * (3 - 2 * t);
        drawn = { x: goal.x, y: goal.y, w: goal.w * k, h: goal.h * k };
        if (t < 1) { paint(); requestAnimationFrame(step); } else judge();
      });
    });

    document.addEventListener("site:lang", setScene);
    /* painted when it comes near, so the first screen does not wait for it */
    const near = new IntersectionObserver(function (entries) {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      near.disconnect();
      PackArt.ready([]).then(setScene);
    }, { rootMargin: "800px" });
    near.observe(area);
  })();

  /* ---------- Abbott CRM: the calls one registration makes ---------- */
  (function registration() {
    const calls = all("#chain li"), total = byId("chain-n"), choices = all(".asks input");
    if (!calls.length || !SHELF) return;
    const chosen = (name) => choices.find((input) => input.name === name && input.checked).value;

    function run() {
      const isNew = chosen("cust") === "new", bought = chosen("buy") === "yes";
      let n = 0;
      calls.forEach((li) => li.classList.remove("on"));
      void calls[0].offsetWidth;                /* so that the run starts again from the first call */
      calls.forEach(function (li) {
        const made = SHELF.salesforceCall(li.dataset.when, isNew, bought);
        li.classList.toggle("miss", !made);
        li.classList.toggle("on", made);
        if (made) li.style.setProperty("--n", n++);
      });
      total.textContent = say().calls(n);
    }
    choices.forEach((input) => input.addEventListener("change", run));
    document.addEventListener("site:lang", run);
    run();
  })();

  /* ---------- Check Your Label: scan, then the result slides up ---------- */
  (function scanning() {
    const phone = byId("phone"), button = byId("scan");
    if (!phone || !button) return;
    let first = button.textContent;             /* the label main.js translates */

    function finish() {
      phone.classList.replace("scanning", "scanned");
      button.textContent = say().again;
    }
    button.addEventListener("click", function () {
      if (phone.classList.contains("scanning")) return;
      if (phone.classList.contains("scanned")) {
        phone.classList.remove("scanned");
        button.textContent = first;
        return;
      }
      phone.classList.add("scanning");
      if (SITE.calm.matches) finish();
    });
    phone.querySelector(".beam").addEventListener("animationend", finish);
    document.addEventListener("site:lang", function () {
      first = button.textContent;               /* main.js has just put the first label back */
      if (phone.classList.contains("scanned")) button.textContent = say().again;
    });
  })();

  /* ---------- RetailAIM Plus: read the real screen through a lens ---------- */
  (function reading() {
    const picture = byId("pic");
    if (!picture) return;
    const img = picture.querySelector("img"), lens = picture.appendChild(document.createElement("span")), zoom = 2.4;
    lens.className = "lens";
    lens.setAttribute("aria-hidden", "true");
    function look(e) {
      const box = img.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
      const over = x > 0 && y > 0 && x < box.width && y < box.height, r = lens.clientWidth / 2;
      lens.classList.toggle("on", over);
      if (!over) return;
      if (!lens.style.backgroundImage) lens.style.backgroundImage = `url("${img.currentSrc || img.src}")`;
      lens.style.left = x + "px";
      lens.style.top = y + "px";
      lens.style.backgroundSize = box.width * zoom + "px auto";
      lens.style.backgroundPosition = `${r - x * zoom}px ${r - y * zoom}px`;
    }
    picture.addEventListener("pointermove", look);
    picture.addEventListener("pointerdown", look);
    ["pointerleave", "pointercancel"].forEach((name) => picture.addEventListener(name, () => lens.classList.remove("on")));
  })();
})();
