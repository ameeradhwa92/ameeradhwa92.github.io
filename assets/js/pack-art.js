/* Paints the packs: fronts, backs and sides for the 3D shelf, and whole packs as flat pictures for
   phones and for browsers without WebGL. Canvas only, no dependencies. How a pack looks comes from
   shelf-core.js; its words come from the project list in the page (shop.js reads them).

   Two rules hold the range together. A logo is drawn exactly as its owner drew it. And every line
   of type is set at the width that makes it end at the edge, which Archivo's width axis allows. */
(function () {
  "use strict";

  /* the paints. style.css has the same list: change both. `ink`, for words, is --bottle there; `bottle` here is a green
     of its own, light enough to be seen as green beside the words. */
  const INK = {
    tomato: "#E2523A", sky: "#79C0E6", butter: "#FFD23F", leaf: "#62BD87", lilac: "#B7A4EC", rose: "#F3A3B8",
    kraft: "#D6AC7B", steel: "#B4C3C8", bottle: "#17463C", enamel: "#F7FAF8", ink: "#15302B"
  };
  const TAU = Math.PI * 2;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  function mix(a, b, t) {
    const from = rgb(a), to = rgb(b);
    return "#" + from.map((v, i) => Math.round(v + (to[i] - v) * t).toString(16).padStart(2, "0")).join("");
  }
  const paint = (p) => INK[p.ink];
  const wordsColour = (p) => (p.ink === "tomato" || p.ink === "bottle" ? INK.enamel : INK.ink);

  /* ================= type ================= */
  const FAMILY = "Archivo", WEIGHT = 850, TRACK = -.03;
  /* a canvas font takes width keywords only, so it gets six steps of Archivo's 62-125% axis */
  const STRETCH = ["extra-condensed", "condensed", "semi-condensed", "normal", "semi-expanded", "expanded"];

  /* Sizes for lines of text that all end at `width` and together stand no taller than `maxHeight`.
     Lines are stacked by their real letter heights, so a tail never touches the line below. */
  function fitLines(c, lines, width, maxHeight) {
    const options = lines.map((text) => STRETCH.map(function (stretch) {
      c.font = WEIGHT + " " + stretch + " 100px " + FAMILY;
      c.letterSpacing = TRACK * 100 + "px";
      const box = c.measureText(text);
      return {
        text: text, stretch: stretch, size: 100 * width / (box.actualBoundingBoxLeft + box.actualBoundingBoxRight),
        left: box.actualBoundingBoxLeft / 100, up: box.actualBoundingBoxAscent / 100, down: Math.max(0, box.actualBoundingBoxDescent) / 100
      };
    }));
    c.letterSpacing = "0px";
    let set = [], height = 0;
    for (let target = maxHeight; target > 6; target *= .94) {
      height = 0;
      set = options.map(function (widths, i) {
        const best = widths.reduce((a, b) => (Math.abs(b.size - target) < Math.abs(a.size - target) ? b : a));
        if (i) height += Math.max(best.size * .055, width * .022);
        height += best.up * best.size;
        const line = { text: best.text, stretch: best.stretch, size: best.size, x: best.left * best.size, y: height };
        height += best.down * best.size;
        return line;
      });
      if (height <= maxHeight) break;
    }
    const scale = Math.min(1, maxHeight / height);
    return { lines: set, scale: scale, width: width * scale, height: height * scale };
  }
  /* the given lines, or all of them on one line where the space is too flat for two */
  function fitWords(c, words, width, maxHeight) {
    const fit = fitLines(c, words, width, maxHeight);
    if (words.length < 2 || fit.scale > .97) return fit;
    const single = fitLines(c, [words.join(" ")], width, maxHeight);
    return single.scale > fit.scale ? single : fit;
  }
  function paintLines(c, fit, x, y, colour) {
    c.save();
    c.translate(x, y);
    c.scale(fit.scale, fit.scale);
    c.fillStyle = colour;
    c.textBaseline = "alphabetic";
    c.textAlign = "left";
    fit.lines.forEach(function (line) {
      c.font = WEIGHT + " " + line.stretch + " " + line.size + "px " + FAMILY;
      c.letterSpacing = TRACK * line.size + "px";
      c.fillText(line.text, line.x, line.y);
    });
    c.restore();
  }

  /* ================= patterns =================
     Each fills a box of W x H edge to edge, so it can also run round a tin. a and b are its two
     colours, u is px per shelf unit (so line weights match between packs), base the pack's colour. */
  function box(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); }
  function dot(c, x, y, r) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }
  function shape(c, points) { c.beginPath(); points.forEach((q, i) => c[i ? "lineTo" : "moveTo"](q[0], q[1])); c.closePath(); c.fill(); }
  function corners(c, x, y, w, h, q) {           /* four corner marks, as a detector draws them */
    c.beginPath();
    [[1, 1, x, y], [-1, 1, x + w, y], [1, -1, x, y + h], [-1, -1, x + w, y + h]].forEach(function (k) {
      c.moveTo(k[2] + k[0] * q, k[3]);
      c.lineTo(k[2], k[3]);
      c.lineTo(k[2], k[3] + k[1] * q);
    });
    c.stroke();
  }

  const MOTIF = {
    detect: function (c, W, H, a, b, u, base) {  /* a shelf in miniature, one product found */
      const rows = H / W > .3 ? 2 : 1, row = H / rows;
      const bays = Math.max(4, Math.round(W / Math.max(u * .26, row * .62))), s = W / bays;
      for (let r = 0; r < rows; r++) {
        const floor = (r + 1) * row - row * .1;
        c.fillStyle = b;
        c.fillRect(0, floor, W, row * .1);
        for (let i = 0; i < bays; i++) {
          const kind = (i * 7 + r * 3) % 3, found = r === 0 && i === Math.floor(bays * .62);
          const x = i * s + s * .16, w = s * .68, h = row * (.46 + .13 * kind);
          c.fillStyle = found ? a : mix(base, b, .42);
          if (kind === 0) box(c, x, floor - h, w, h, w * .08);
          if (kind === 1) { box(c, x + w * .3, floor - h, w * .4, h * .3, w * .06); box(c, x + w * .06, floor - h * .78, w * .88, h * .78, w * .24); }
          if (kind === 2) box(c, x, floor - h, w, h, w * .22);
          if (found) {
            c.strokeStyle = a;
            c.lineWidth = u * .018;
            corners(c, i * s + s * .03, floor - h - s * .16, s * .94, h + s * .22, s * .24);
          }
        }
      }
    },
    chain: function (c, W, H, a, b) {            /* one call after another */
      const rows = H / W > .3 ? 2 : 1, n = 7, s = W / n, r = Math.min(s * .66, H * (rows > 1 ? .27 : .4));
      c.lineWidth = r * .34;
      for (let k = 0; k < rows; k++) {
        for (let i = 0; i <= n; i++) {
          c.strokeStyle = (i + k) % 2 ? a : b;
          c.beginPath();
          c.arc((i + .5 * k) * s, H * (rows > 1 ? .3 + .44 * k : .5), r, 0, TAU);
          c.stroke();
        }
      }
    },
    layers: function (c, W, H, a, b) {           /* five modules, one stack */
      const n = 5, h = H / n;
      for (let i = 0; i < n; i++) {
        c.fillStyle = i % 2 ? a : b;
        shape(c, [[0, i * h + h * .55], [W / 2, i * h], [W, i * h + h * .55], [W, (i + 1) * h + h * .55], [W / 2, (i + 1) * h], [0, (i + 1) * h + h * .55]]);
      }
    },
    route: function (c, W, H, a, b) {            /* a day of shop visits */
      const h = H / 3, turn = Math.PI / 2;
      c.lineWidth = h * .3;
      c.lineCap = c.lineJoin = "round";
      c.strokeStyle = b;
      c.beginPath();
      c.moveTo(-h, h * .5);
      c.lineTo(W * .7, h * .5);
      c.arc(W * .7, h, h * .5, -turn, turn);
      c.lineTo(W * .3, h * 1.5);
      c.arc(W * .3, h * 2, h * .5, -turn, turn, true);
      c.lineTo(W + h, h * 2.5);
      c.stroke();
      [[.16, .5], [.56, .5], [.62, 1.5], [.34, 1.5], [.46, 2.5], [.82, 2.5]].forEach(function (stop) {
        c.fillStyle = a;
        dot(c, W * stop[0], h * stop[1], h * .26);
        c.fillStyle = b;
        dot(c, W * stop[0], h * stop[1], h * .1);
      });
    },
    coins: function (c, W, H, a, b, u, base) {   /* rows of coins, each overlapping the next */
      const rows = Math.max(1, Math.min(3, Math.round(H / W * 9))), h = H / rows, r = h * .47, s = r * 1.24;
      c.lineWidth = r * .16;
      c.strokeStyle = base;
      for (let k = 0; k < rows; k++) {
        for (let i = Math.ceil(W / s) + 1; i >= -1; i--) {
          const x = i * s + (k % 2) * s * .5, y = k * h + h * .5;
          c.fillStyle = (i + k) % 3 ? a : b;
          c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); c.stroke();
          c.fillStyle = base;
          box(c, x - r * .1, y - r * .42, r * .2, r * .84, r * .1);
        }
      }
    },
    grid: function (c, W, H, a, b) {             /* a page of records */
      const n = Math.max(5, Math.round(W / Math.max(H * .3, W * .1))), s = W / n, on = [1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 1, 1];
      for (let k = 0; k * s < H; k++) {
        for (let i = 0; i < n; i++) { c.fillStyle = on[(i * 5 + k * 3) % 13] ? a : b; box(c, i * s + s * .07, k * s + s * .07, s * .86, s * .86, s * .14); }
      }
    },
    seal: function (c, W, H, a, b) {             /* checked, and the tick to prove it */
      const R = Math.min(W * .42, H * .82), x = W / 2, y = H * .94;
      c.fillStyle = a;
      c.beginPath();
      for (let i = 0; i <= 160; i++) { const t = i / 160 * TAU, q = R * (1 + .055 * Math.cos(t * 18)); c[i ? "lineTo" : "moveTo"](x + Math.cos(t) * q, y + Math.sin(t) * q); }
      c.fill();
      c.strokeStyle = b;
      c.lineWidth = R * .05;
      c.beginPath(); c.arc(x, y, R * .8, 0, TAU); c.stroke();
      c.lineWidth = R * .2;
      c.lineCap = c.lineJoin = "round";
      c.beginPath(); c.moveTo(x - R * .34, y - R * .28); c.lineTo(x - R * .08, y - R * .04); c.lineTo(x + R * .38, y - R * .54); c.stroke();
    },
    waves: function (c, W, H, a, b) {
      const n = 4, h = H / n;
      for (let k = 0; k <= n; k++) {
        c.fillStyle = k % 2 ? a : b;
        c.beginPath();
        c.moveTo(0, H);
        for (let i = 0; i <= 60; i++) c.lineTo(W * i / 60, k * h + h * .32 * Math.sin(i / 60 * TAU * 2 + k * 1.2) + h * .32);
        c.lineTo(W, H);
        c.fill();
      }
    },
    bricks: function (c, W, H, a, b) {
      const n = H / W > .3 ? 4 : 3, h = H / n, w = W / (H / W > .3 ? 3 : 5);
      c.fillStyle = b;
      c.fillRect(0, 0, W, H);
      for (let k = 0; k < n; k++) {
        for (let i = -1; i * w < W; i++) { c.fillStyle = (i * 2 + k * 3 + 6) % 5 === 1 ? a : mix(b, a, .18); box(c, (i + (k % 2) * .5) * w + w * .03, k * h + h * .08, w * .94, h * .84, h * .06); }
      }
    },
    stars: function (c, W, H, a, b) {            /* a star rating, four out of five */
      const n = 5, s = W / n, r = Math.min(s * .46, H * .46);
      for (let i = 0; i < n; i++) {
        c.fillStyle = i < 4 ? a : b;
        c.beginPath();
        for (let q = 0; q < 10; q++) { const t = -Math.PI / 2 + q * Math.PI / 5, k = q % 2 ? r * .46 : r; c[q ? "lineTo" : "moveTo"]((i + .5) * s + Math.cos(t) * k, H * .5 + Math.sin(t) * k); }
        c.fill();
      }
    },
    windows: function (c, W, H, a, b) {
      const n = Math.max(4, Math.round(W / (H * .62))), s = W / n, h = s * 1.12, lit = [1, 0, 1, 1, 0, 1, 1, 0, 0, 1, 1];
      c.fillStyle = b;
      c.fillRect(0, 0, W, H);
      for (let k = 0; k * h < H; k++) {
        for (let i = 0; i < n; i++) { c.fillStyle = lit[(i * 3 + k * 5) % 11] ? a : mix(b, a, .24); box(c, i * s + s * .2, k * h + h * .2, s * .6, h * .66, s * .06); }
      }
    },
    form: function (c, W, H, a, b) {             /* a customs form, with the code printed on it */
      const n = H / W > .3 ? 4 : 3, h = H / n;
      c.fillStyle = a;
      c.fillRect(0, 0, W, H);
      for (let k = 0; k < n; k++) {
        const x = W * .05, y = k * h + h * .24, q = h * .52;
        c.fillStyle = b;
        box(c, x, y, q, q, q * .16);
        if (k !== 2) {
          c.strokeStyle = a;
          c.lineWidth = q * .16;
          c.lineCap = c.lineJoin = "round";
          c.beginPath(); c.moveTo(x + q * .26, y + q * .52); c.lineTo(x + q * .44, y + q * .7); c.lineTo(x + q * .76, y + q * .3); c.stroke();
        }
        c.fillStyle = mix(a, b, k === 2 ? .3 : .75);
        box(c, x + q * 1.4, y + q * .3, W * [.5, .36, .44, .28][k], q * .4, q * .2);
      }
      const side = H * .76, X = W * .95 - side, Y = H * .12, cell = side / 7;
      c.fillStyle = b;
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) if ((x < 3 && y < 3) || (x > 3 && y < 3) || (x < 3 && y > 3) || (x * 3 + y * 5) % 4 === 0) c.fillRect(X + x * cell, Y + y * cell, cell * 1.02, cell * 1.02);
      }
    },
    hazard: function (c, W, H, a, b) {           /* warning stripes and the diamond on a tank */
      const n = Math.max(6, Math.round(W / (H * .5))), s = W / n;
      c.fillStyle = INK.butter;
      c.fillRect(0, 0, W, H);
      c.fillStyle = a;
      for (let i = -Math.ceil(H / s) - 1; i < n + 1; i++) shape(c, [[i * s, H], [i * s + s * .5, H], [i * s + s * .5 + H, 0], [i * s + H, 0]]);
      const r = H * .4, x = W / 2, y = H / 2;
      const diamond = (q) => shape(c, [[x, y - q], [x + q, y], [x, y + q], [x - q, y]]);
      diamond(r * 1.25);
      c.fillStyle = INK.butter;
      diamond(r);
      c.fillStyle = a;
      box(c, x - r * .11, y - r * .5, r * .22, r * .62, r * .1);
      dot(c, x, y + r * .36, r * .13);
    },
    gate: function (c, W, H, a, b) {             /* a barrier, half open */
      const L = W * 1.1, h = H * .26, n = 7;
      c.save();
      c.translate(W * .14, H * .62);
      c.rotate(-Math.min(.2, H / W * .55));
      for (let i = 0; i < n; i++) { c.fillStyle = i % 2 ? b : a; shape(c, [[i * L / n, 0], [(i + 1) * L / n, 0], [(i + 1) * L / n - h * .5, h], [i * L / n - h * .5, h]]); }
      c.restore();
      c.fillStyle = a;
      box(c, W * .06, H * .42, W * .13, H * .6, W * .02);
      c.fillStyle = b;
      dot(c, W * .125, H * .72, H * .1);
    },
    pins: function (c, W, H, a, b) {             /* the team on a map */
      c.strokeStyle = mix(b, a, .4);
      c.lineWidth = H * .06;
      c.beginPath();
      [.2, .55, .9].forEach(function (t) { c.moveTo(0, H * t); c.lineTo(W, H * (t - .18)); c.moveTo(W * t, 0); c.lineTo(W * (t - .14), H); });
      c.stroke();
      [[.2, .84, 1], [.52, .7, 1.25], [.82, .96, .9]].forEach(function (pin) {
        const r = H * .2 * pin[2], x = W * pin[0], y = H * pin[1] - r * 1.5;
        c.fillStyle = a;
        c.beginPath(); c.arc(x, y, r, Math.PI * .84, Math.PI * .16); c.lineTo(x, y + r * 1.9); c.fill();
        c.fillStyle = b;
        dot(c, x, y, r * .4);
      });
    },
    cross: function (c, W, H, a, b, u, base) {
      const rows = H / W > .35 ? 2 : 1, h = H / rows, q = h * .8, t = q * .34, n = Math.round(W / h);
      for (let k = 0; k < rows; k++) {
        for (let i = 0; i <= n; i++) {
          const x = (i + (k % 2 ? 0 : .5)) * W / n, y = (k + .5) * h;
          c.fillStyle = (i + k) % 3 === 1 ? a : mix(base, b, .3);
          box(c, x - t / 2, y - q / 2, t, q, t * .12);
          box(c, x - q / 2, y - t / 2, q, t, t * .12);
        }
      }
    },
    signal: function (c, W, H, a, b) {           /* a radio call going out */
      const x = W / 2, y = H * 1.02;
      for (let i = 5; i > 0; i--) {
        c.strokeStyle = i % 2 ? a : mix(b, a, .5);
        c.lineWidth = H * .085;
        c.beginPath(); c.arc(x, y, i * H * .18, Math.PI, TAU); c.stroke();
      }
      c.fillStyle = a;
      dot(c, x, y, H * .09);
    },
    plane: function (c, W, H, a, b) {
      const w = Math.min(W, H * 3.4), x = (W - w) / 2;
      c.fillStyle = b;
      for (let i = 0; i < 9; i++) c.fillRect(W * i / 8 - W * .03, H * .88, W * .06, H * .06);
      c.save();
      c.translate(x, 0);
      c.fillStyle = a;
      c.beginPath();
      c.moveTo(w * .1, H * .5); c.lineTo(w * .06, H * .1); c.lineTo(w * .15, H * .1); c.lineTo(w * .26, H * .38); c.lineTo(w * .82, H * .38);
      c.quadraticCurveTo(w * .94, H * .43, w * .94, H * .54); c.quadraticCurveTo(w * .92, H * .62, w * .82, H * .62); c.lineTo(w * .24, H * .62); c.quadraticCurveTo(w * .13, H * .6, w * .1, H * .5);
      c.fill();
      c.fillStyle = b;
      shape(c, [[w * .56, H * .54], [w * .4, H * .82], [w * .47, H * .82], [w * .7, H * .54]]);
      for (let i = 0; i < 7; i++) box(c, w * (.32 + i * .066), H * .44, w * .026, H * .07, w * .006);
      c.restore();
    },
    ticket: function (c, W, H, a, b, u, base) {
      const n = H / W > .3 ? 2 : 1, h = H / n, w = h * 2.1;
      for (let k = 0; k < n; k++) {
        for (let i = -1; i * w < W + w; i++) {
          const x = i * w + (k ? .1 : .52) * w, y = k * h + h * .08, q = h * .84, W2 = w * .95;
          c.fillStyle = (i + k) % 2 ? b : a;
          box(c, x, y, W2, q, q * .1);
          c.fillStyle = c.strokeStyle = base;
          dot(c, x, y + q / 2, q * .15);
          dot(c, x + W2, y + q / 2, q * .15);
          c.lineWidth = q * .045;
          c.setLineDash([q * .09, q * .08]);
          c.beginPath(); c.moveTo(x + W2 * .72, y + q * .08); c.lineTo(x + W2 * .72, y + q * .94); c.stroke();
          c.setLineDash([]);
          box(c, x + W2 * .15, y + q * .28, W2 * .42, q * .15, q * .07);
          box(c, x + W2 * .15, y + q * .56, W2 * .27, q * .15, q * .07);
        }
      }
    },
    disc: function (c, W, H, a, b, u) {          /* a round road tax sticker, being read */
      const R = Math.min(W * .3, H * .4), x = W / 2, y = H * .5;
      c.fillStyle = a;
      dot(c, x, y, R);
      c.strokeStyle = b;
      c.lineWidth = R * .07;
      c.beginPath(); c.arc(x, y, R * .86, 0, TAU); c.stroke();
      c.fillStyle = b;
      [[-.42, .56], [-.12, 1.05], [.2, .84], [.5, .4]].forEach((line) => box(c, x - R * line[1] / 2, y + R * line[0] - R * .07, R * line[1], R * .15, R * .05));
      c.strokeStyle = a;
      c.lineWidth = u * .022;
      corners(c, x - R * 1.13, y - R * 1.13, R * 2.26, R * 2.26, R * .42);
    }
  };

  function pattern(c, p, x, y, w, h, u) {
    const base = paint(p), a = INK[p.ink2];
    const deep = p.ink === "bottle" ? mix(base, "#000000", .35) : mix(base, INK.ink, .94);
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.translate(x, y);
    (MOTIF[p.motif] || MOTIF.grid)(c, w, h, a, p.ink2 === "bottle" ? mix(base, INK.enamel, .5) : deep, u, base);
    c.restore();
  }

  /* ================= the front =================
     The brand stands at the top, usually on a white label; below it the words, then the pattern. */
  const logos = new Map();

  /* Lower edge of the white label: 0 is its highest point, 1 its lowest. t runs from 0 to 1 across
     the front, and past both ends on a tin, where the label goes all the way round. */
  const EDGE = {
    band: () => 0,
    slant: (t) => 1 - clamp(t),
    arc: (t) => Math.sin(Math.PI * clamp(t)),
    wave: (t) => .5 + .5 * Math.sin(TAU * (t + .1)),
    roof: (t) => Math.abs(2 * clamp(t) - 1)
  };

  function arrange(c, p, W, H, lead) {
    const pad = Math.min(W, H) * .075, room = W - pad * 2, top = pad * (lead || 1);
    const logo = logos.get(p.logo);
    const side = p.label === "side" && !!logo;
    const kind = side ? "side" : EDGE[p.label] ? p.label : p.label === "side" ? "band" : "plain";
    let brand = null;
    if (logo) {
      const tall = side ? H - pad * 2.4 : H * (logo.width < logo.height * 1.3 ? .38 : .34);
      const k = Math.min((side ? W * .4 : room) / logo.width, tall / logo.height);
      brand = { logo: logo, width: logo.width * k, height: logo.height * k };
    } else if (p.name) {
      brand = fitLines(c, p.name.split("|"), room, H * (kind === "plain" ? .3 : .22));
    }
    const label = !!brand && kind !== "plain";
    const from = side ? brand.width + pad * 2 : 0;                       /* where the pack's own colour starts */
    const edge = brand && !side ? top + brand.height + (label ? pad * .8 : 0) : 0;
    const dip = label && !side && kind !== "band" ? H * .06 : 0;
    const wordsTop = brand && !side ? edge + dip + pad * .9 : top;
    const free = H - wordsTop - pad;
    const share = brand ? .68 : p.words.length > 2 ? .66 : H / W > 1.35 ? .5 : H / W < .75 ? .64 : .58;
    const words = fitWords(c, p.words, W - from - pad * 2, free * share);
    const patternTop = wordsTop + words.height + pad * 1.1;
    return { pad: pad, top: top, kind: kind, brand: brand, label: label, side: side, from: from, edge: edge, dip: dip, words: words, wordsTop: wordsTop, patternTop: patternTop };
  }

  /* the front of p at x, y on a W x H px box. `span` widens label and pattern to both sides of it,
     for the strip that goes round a tin; `lead` lowers the top line under a pouch's seal */
  function front(c, p, x, y, W, H, u, options) {
    const o = options || {}, plan = arrange(c, p, W, H, o.lead), pad = plan.pad, base = paint(p);
    const wrap = o.span ? Math.ceil((o.span / W - 1) / 2) : 0;           /* whole fronts either side */
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.rect(o.span ? -(o.span - W) / 2 : 0, 0, o.span || W, H);
    c.clip();
    c.fillStyle = base;
    c.fillRect(-wrap * W, 0, W * (1 + wrap * 2), H);
    if (H - plan.patternTop > H * .1) for (let i = -wrap; i <= wrap; i++) pattern(c, p, i * W + plan.from, plan.patternTop, W - plan.from, H - plan.patternTop, u);

    if (plan.label) {
      const line = pad * .34, accent = p.ink2 === "enamel" || p.ink2 === "butter" ? mix(base, INK.ink, .5) : INK[p.ink2];
      if (plan.side) {
        c.fillStyle = accent;
        c.fillRect(0, 0, plan.from + line, H);
        c.fillStyle = "#FFFFFF";
        c.fillRect(0, 0, plan.from, H);
      } else {
        const steps = 48 * (1 + wrap * 2);
        const outline = function (drop) {
          c.beginPath();
          c.moveTo(-wrap * W, -1);
          for (let i = 0; i <= steps; i++) { const t = -wrap + (1 + wrap * 2) * i / steps; c.lineTo(t * W, plan.edge + EDGE[plan.kind](t) * plan.dip + drop); }
          c.lineTo((1 + wrap) * W, -1);
          c.fill();
        };
        c.fillStyle = accent;
        outline(line);
        c.fillStyle = "#FFFFFF";
        outline(0);
      }
    }
    if (plan.brand) {
      const b = plan.brand;
      const middle = plan.side || o.span || plan.kind === "arc" || plan.kind === "roof" || plan.kind === "wave";
      const bx = plan.side ? pad : middle ? (W - b.width) / 2 : pad;
      const by = plan.side ? (H - b.height) / 2 : plan.top;
      if (b.logo) { c.imageSmoothingQuality = "high"; c.drawImage(b.logo, bx, by, b.width, b.height); }
      else paintLines(c, b, bx, by, plan.label ? INK.ink : INK[p.ink2]);
    }
    paintLines(c, plan.words, plan.from + pad, plan.wordsTop, wordsColour(p));
    c.restore();
    return plan;
  }

  /* ================= back, side, and the strip round a tin ================= */

  /* a real Code 39 bar code, so a scanner reads the project's id */
  const CODE39 = {
    0: "nnnwwnwnn", 1: "wnnwnnnnw", 2: "nnwwnnnnw", 3: "wnwwnnnnn", 4: "nnnwwnnnw", 5: "wnnwwnnnn", 6: "nnwwwnnnn", 7: "nnnwnnwnw", 8: "wnnwnnwnn", 9: "nnwwnnwnn",
    A: "wnnnnwnnw", B: "nnwnnwnnw", C: "wnwnnwnnn", D: "nnnnwwnnw", E: "wnnnwwnnn", F: "nnwnwwnnn", G: "nnnnnwwnw", H: "wnnnnwwnn", I: "nnwnnwwnn", J: "nnnnwwwnn",
    K: "wnnnnnnww", L: "nnwnnnnww", M: "wnwnnnnwn", N: "nnnnwnnww", O: "wnnnwnnwn", P: "nnwnwnnwn", Q: "nnnnnnwww", R: "wnnnnnwwn", S: "nnwnnnwwn", T: "nnnnwnwwn",
    U: "wwnnnnnnw", V: "nwwnnnnnw", W: "wwwnnnnnn", X: "nwnnwnnnw", Y: "wwnnwnnnn", Z: "nwwnwnnnn", "*": "nwnnwnwnn"
  };
  function barcode(c, text, x, y, w, h) {
    const code = "*" + text.toUpperCase().replace(/[^0-9A-Z]/g, "") + "*", unit = w / (code.length * 16 - 1);
    c.fillStyle = INK.ink;
    for (const letter of code) {
      Array.from(CODE39[letter]).forEach(function (bar, i) {
        const width = (bar === "w" ? 3 : 1) * unit;
        if (i % 2 === 0) c.fillRect(x, y, width, h);
        x += width;
      });
      x += unit;
    }
  }

  function wrapText(c, text, width) {
    const out = [];
    let line = "";
    text.split(" ").forEach(function (word) {
      const longer = line ? line + " " + word : word;
      if (line && c.measureText(longer).width > width) { out.push(line); line = word; } else line = longer;
    });
    out.push(line);
    return out;
  }

  /* the facts, set like the panel on the back of real packaging */
  function back(c, p, x, y, W, H) {
    const pad = Math.min(W, H) * .08, width = W - pad * 2, size = Math.min(W * .062, H * .058);
    c.save();
    c.translate(x, y);
    c.fillStyle = INK.enamel;
    c.fillRect(0, 0, W, H);
    c.fillStyle = paint(p);
    c.fillRect(0, 0, W, pad * .55);
    c.fillStyle = INK.ink;
    c.textBaseline = "top";
    c.textAlign = "left";
    let at = pad * 1.35;
    const text = function (words, px, weight, stretch, gap) {
      c.font = weight + " " + (stretch || "normal") + " " + px + "px " + FAMILY;
      wrapText(c, words, width).forEach(function (line) { c.fillText(line, pad, at); at += px * (1 + (gap || .28)); });
    };
    const rule = function (thick) { at += size * .28; c.fillRect(pad, at, width, thick); at += thick + size * .5; };
    text(p.title, size * 1.75, 800, "semi-condensed", .06);
    rule(size * .42);
    text(p.madeWith, size, 800);
    text(p.made, size, 450);
    rule(size * .09);
    text(p.part, size, 450);
    rule(size * .09);
    text(p.statusText, size, 800);
    const tall = Math.min(H * .15, H - pad - at - size * .4);
    if (tall > H * .05) barcode(c, p.id, pad, H - pad - tall, Math.min(width, H * .62), tall);
    c.restore();
  }

  /* the side of a carton; the white label comes round the corner. t: 0 the left side, 1 the right */
  function side(c, p, W, H, u, t, frontW) {
    const plan = arrange(c, p, frontW, H);
    c.fillStyle = mix(paint(p), INK.ink, .1);
    c.fillRect(0, 0, W, H);
    c.globalAlpha = .9;
    pattern(c, p, 0, Math.max(H * .62, plan.patternTop), W, H * .4, u);
    c.globalAlpha = 1;
    if (!plan.label || (plan.side && t)) return;
    c.fillStyle = "#EDF1EF";
    c.fillRect(0, 0, W, plan.side ? H : plan.edge + EDGE[plan.kind](t) * plan.dip);
  }

  /* tins, jars and bottles: one strip with the front in the middle and the facts opposite it */
  function strip(c, p, W, H, frontW, u) {
    front(c, p, (W - frontW) / 2, 0, frontW, H, u, { span: W, lead: 1.2 });
    const panel = document.createElement("canvas"), w = Math.round(frontW * 1.02), half = Math.round(w / 2);
    panel.width = w;
    panel.height = H;
    back(panel.getContext("2d"), p, 0, 0, w, H);
    c.drawImage(panel, half, 0, w - half, H, 0, 0, w - half, H);
    c.drawImage(panel, 0, 0, half, H, W - half, 0, half, H);
  }

  /* ================= the whole pack as a picture ================= */
  const STEEL = "#B9C4C1", SHADE = "14,42,36";

  function flat(c, p, W, H, u) {
    const base = paint(p);
    const face = (y, h, options) => front(c, p, 0, y, W, h, u, options);
    const block = function (x, y, w, h, colour, r) { c.fillStyle = colour; box(c, x, y, w, h, r || 0); };
    /* light comes from the left, so the right edge of anything round is darker */
    const roundness = function (x, w, y, h) {
      const g = c.createLinearGradient(x, 0, x + w, 0);
      [[0, SHADE, .24], [.16, SHADE, 0], [.24, "255,255,255", .28], [.36, "255,255,255", 0], [.66, SHADE, 0], [1, SHADE, .34]].forEach((s) => g.addColorStop(s[0], "rgba(" + s[1] + "," + s[2] + ")"));
      c.fillStyle = g;
      c.fillRect(x, y, w, h);
    };
    c.clearRect(0, 0, W, H);
    c.save();
    if (p.shape === "tin") {
      const e = W * .045;
      c.beginPath();
      c.moveTo(0, e);
      c.ellipse(W / 2, e, W / 2, e, 0, Math.PI, 0);
      c.lineTo(W, H - e);
      c.ellipse(W / 2, H - e, W / 2, e, 0, 0, Math.PI);
      c.closePath();
      c.clip();
      block(0, 0, W, H, STEEL);
      face(e * 1.9, H - e * 3.3);
      roundness(0, W, 0, H);
      c.fillStyle = "#8D9A96";
      c.beginPath(); c.ellipse(W / 2, e, W * .47, e * .72, 0, 0, TAU); c.fill();
    } else if (p.shape === "jar") {
      block(W * .07, 0, W * .86, H * .16, INK[p.ink2], [W * .04, W * .04, 0, 0]);
      roundness(W * .07, W * .86, 0, H * .16);
      c.beginPath();
      c.moveTo(W * .1, H * .15); c.lineTo(W * .9, H * .15); c.quadraticCurveTo(W, H * .19, W, H * .27);
      c.lineTo(W, H * .97); c.quadraticCurveTo(W, H, W * .95, H); c.lineTo(W * .05, H); c.quadraticCurveTo(0, H, 0, H * .97);
      c.lineTo(0, H * .27); c.quadraticCurveTo(0, H * .19, W * .1, H * .15);
      c.clip();
      c.fillStyle = mix(base, "#FFFFFF", .45);
      c.fillRect(0, 0, W, H);
      face(H * .27, H * .65);
      roundness(0, W, H * .15, H);
    } else if (p.shape === "bottle") {
      block(W * .27, 0, W * .46, H * .1, INK[p.ink2], W * .04);
      roundness(W * .27, W * .46, 0, H * .1);
      c.beginPath();
      c.moveTo(W * .3, H * .095); c.lineTo(W * .7, H * .095); c.bezierCurveTo(W * .7, H * .2, W, H * .2, W, H * .33);
      c.lineTo(W, H * .97); c.quadraticCurveTo(W, H, W * .92, H); c.lineTo(W * .08, H); c.quadraticCurveTo(0, H, 0, H * .97);
      c.lineTo(0, H * .33); c.bezierCurveTo(0, H * .2, W * .3, H * .2, W * .3, H * .095);
      c.clip();
      c.fillStyle = mix(base, "#FFFFFF", .42);
      c.fillRect(0, 0, W, H);
      face(H * .33, H * .56);
      roundness(0, W, H * .09, H);
    } else if (p.shape === "pouch") {
      const waist = W * .025;
      c.beginPath();
      c.moveTo(0, 0); c.lineTo(W, 0); c.lineTo(W, H * .07);
      c.bezierCurveTo(W - waist, H * .3, W - waist, H * .7, W, H * .97); c.lineTo(W * .98, H); c.lineTo(W * .02, H); c.lineTo(0, H * .97);
      c.bezierCurveTo(waist, H * .7, waist, H * .3, 0, H * .07);
      c.closePath();
      c.clip();
      face(0, H, { lead: 1.7 });
      c.fillStyle = mix(base, INK.ink, .14);
      c.fillRect(0, 0, W, H * .065);
      c.globalAlpha = .55;
      roundness(0, W, H * .065, H);
    } else if (p.shape === "gable") {
      block(W * .015, 0, W * .97, H * .1, mix(base, INK.ink, .1), W * .015);
      c.fillStyle = mix(base, "#FFFFFF", .2);
      shape(c, [[W * .015, H * .1], [W * .985, H * .1], [W, H * .255], [0, H * .255]]);
      face(H * .25, H * .75);
      c.fillStyle = "rgba(" + SHADE + ",.1)";
      c.fillRect(0, H * .25, W, H * .012);
    } else {
      c.beginPath();
      c.roundRect(0, 0, W, H, W * .012);
      c.clip();
      face(0, H);
      c.fillStyle = "rgba(255,255,255,.3)";
      c.fillRect(0, 0, W, H * .012);
    }
    c.restore();
  }

  /* ================= "draw the missing box" =================
     Eight everyday things on two boards; the model has missed the milk. */
  const thing = (en, ms, form, w, h, ink, ink2, motif) => ({ id: en, words: { en: [en], ms: [ms] }, shape: form, w: w, h: h, ink: ink, ink2: ink2, motif: motif, label: "plain" });
  const GROCERIES = [
    [thing("tea", "teh", "carton", 1.05, 1.2, "leaf", "enamel", "waves"), thing("noodles", "mi", "pouch", 1.42, 1.18, "tomato", "butter", "waves"),
      thing("milk", "susu", "tin", 1.14, 1.42, "sky", "enamel", "disc"), thing("biscuits", "biskut", "carton", 1.72, .98, "kraft", "bottle", "grid")],
    [thing("rice", "beras", "pouch", 1.62, 1.46, "butter", "tomato", "grid"), thing("soap", "sabun", "bottle", .84, 1.5, "lilac", "enamel", "waves"),
      thing("juice", "jus", "gable", 1.08, 1.5, "rose", "bottle", "stars"), thing("cereal", "bijirin", "carton", 1.34, 1.42, "bottle", "butter", "layers")]
  ];
  /* paints the scene and returns where everything stands, in canvas px */
  function groceries(c, lang, W, H) {
    const u = W / 6.35, floors = [H * .465, H * .955], out = [];
    c.fillStyle = "#EDF2F0";
    c.fillRect(0, 0, W, H);
    c.fillStyle = "#D3DDD9";
    for (let y = 14; y < H; y += 27) for (let x = 14; x < W; x += 27) dot(c, x, y, 2.4);
    GROCERIES.forEach(function (row, r) {
      const gap = (W - row.reduce((sum, p) => sum + p.w * u, 0)) / (row.length + .35), y = floors[r];
      let x = gap * .68;
      const shade = c.createLinearGradient(0, y - 26, 0, y);
      shade.addColorStop(0, "rgba(" + SHADE + ",0)");
      shade.addColorStop(1, "rgba(" + SHADE + ",.2)");
      c.fillStyle = shade;
      c.fillRect(0, y - 26, W, 26);
      row.forEach(function (p) {
        const pic = document.createElement("canvas");
        pic.width = Math.round(p.w * u);
        pic.height = Math.round(p.h * u);
        flat(pic.getContext("2d"), Object.assign({}, p, { words: p.words[lang] }), pic.width, pic.height, u);
        const place = { id: p.id, x: Math.round(x), y: Math.round(y - pic.height), w: pic.width, h: pic.height };
        c.save();
        c.shadowColor = "rgba(" + SHADE + ",.32)";
        c.shadowBlur = 16;
        c.shadowOffsetX = 7;
        c.shadowOffsetY = 3;
        c.drawImage(pic, place.x, place.y);
        c.restore();
        out.push(place);
        x += p.w * u + gap;
      });
      c.fillStyle = "#FBFDFC";
      c.fillRect(0, y, W, 7);
      c.fillStyle = "#1D5147";
      c.fillRect(0, y + 7, W, H * .036);
    });
    return out;
  }

  /* Resolves when the type and the logos can be painted. A logo that does not load is simply
     missing, and its pack carries the name in type. */
  function ready(files) {
    const type = STRETCH.map((stretch) => WEIGHT + " " + stretch).concat("450 normal", "800 normal")
      .map((face) => document.fonts.load(face + " 40px " + FAMILY, "abc").catch(() => []));
    const pictures = files.map((name) => new Promise(function (done) {
      const img = new Image();
      img.onload = function () { logos.set(name, img); done(); };
      img.onerror = done;
      img.src = "assets/img/logos/" + name + ".webp";
    }));
    /* on a very slow line the shelf goes ahead without the stragglers */
    return Promise.race([Promise.all(type.concat(pictures)), new Promise((done) => setTimeout(done, 6000))]);
  }

  window.PackArt = { INK: INK, FAMILY: FAMILY, mix: mix, paint: paint, ready: ready, front: front, back: back, side: side, strip: strip, flat: flat, groceries: groceries };
})();
