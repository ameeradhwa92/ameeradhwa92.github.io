/* The shelf, pure half: how each pack looks, which board it stands on, and the sums behind two of
   the demos. No DOM and no canvas, so tests/shelf-core.test.js loads it with plain require().

   What a project is, who it was for and what it was made with is NOT here. That is the list in
   index.html, and shop.js reads it from there. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SHELF = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* One look per project id. Sizes are in shelf units; a unit is about 100px on a laptop screen.
     The shape follows the client's world: a milk tin for Abbott, a water bottle for the water
     regulator, a cement bag for the construction board, a pill jar for the clinics.

     ink, ink2  paints of the pack and of its pattern (INK in pack-art.js)
     motif      the pattern at the foot of the pack (MOTIF in pack-art.js)
     label      how the top of the pack carries its brand: a white label whose lower edge is a
                band, slant, arc, wave or roof; "side" puts it on the left; "plain" has no label
     logo       a file in assets/img/logos, drawn as it is. Several owners forbid the use of their
                logo without written permission, so read "Logos" in
                docs/superpowers/specs/2026-12-26-shelf-redesign-design.md before adding one
     name       the brand in plain type, "|" breaks the line: used when there is no logo, and
                when a logo does not load */
  const LOOKS = {
    ir: { shape: "carton", w: 1.95, h: 1.9, d: .62, ink: "tomato", ink2: "enamel", motif: "detect", label: "slant", logo: "retailaim", name: "RetailAIM" },
    abbott: { shape: "tin", w: 1.35, h: 1.5, ink: "bottle", ink2: "sky", motif: "chain", label: "plain", logo: "abbott", name: "Abbott" },
    plus: { shape: "carton", w: 1.55, h: 1.62, d: .7, ink: "butter", ink2: "tomato", motif: "layers", label: "slant", logo: "retailaim", name: "RetailAIM" },
    plusbo: { shape: "gable", w: 1.25, h: 1.78, ink: "leaf", ink2: "enamel", motif: "route", label: "slant", logo: "retailaim", name: "RetailAIM" },
    pps: { shape: "jar", w: 1.2, h: 1.3, ink: "lilac", ink2: "bottle", motif: "coins", label: "slant", logo: "retailaim", name: "RetailAIM" },
    boqv: { shape: "pouch", w: 1.3, h: 1.5, ink: "rose", ink2: "bottle", motif: "grid", label: "slant", logo: "retailaim", name: "RetailAIM" },

    cyl: { shape: "carton", w: 1.5, h: 1.45, d: .5, ink: "leaf", ink2: "bottle", motif: "seal", label: "arc", logo: "cyl", name: "Check Your|Label" },
    eclaps: { shape: "bottle", w: .95, h: 1.55, ink: "sky", ink2: "enamel", motif: "waves", label: "wave", logo: "eclaps", name: "eCLAPS" },
    ccpm: { shape: "pouch", w: 1.4, h: 1.38, ink: "kraft", ink2: "bottle", motif: "bricks", label: "band", logo: "cidb", name: "CIDB CCPM" },
    eev: { shape: "tin", w: 1.3, h: 1.2, ink: "butter", ink2: "bottle", motif: "stars", label: "plain", logo: "eev", name: "EEV" },
    lppeh: { shape: "gable", w: 1.15, h: 1.45, ink: "rose", ink2: "enamel", motif: "windows", label: "arc", logo: "lppeh", name: "LPPEH" },
    ecaf: { shape: "carton", w: 1.85, h: 1.15, d: .7, ink: "lilac", ink2: "enamel", motif: "form", label: "band", name: "eCAF" },

    edcfz: { shape: "tin", w: 1.3, h: 1.35, ink: "leaf", ink2: "bottle", motif: "hazard", label: "band", logo: "portklang", name: "eDCFZ" },
    pims: { shape: "carton", w: 1.7, h: 1.2, d: .8, ink: "kraft", ink2: "tomato", motif: "gate", label: "side", logo: "pkfz", name: "PKFZ" },
    s73: { shape: "pouch", w: 1.25, h: 1.45, ink: "tomato", ink2: "enamel", motif: "pins", label: "arc", logo: "service73", name: "Service 73" },
    clinic: { shape: "jar", w: 1.1, h: 1.2, ink: "sky", ink2: "enamel", motif: "cross", label: "plain" },
    senai: { shape: "carton", w: 1.6, h: 1.1, d: .5, ink: "lilac", ink2: "enamel", motif: "waves", label: "band", logo: "senai", name: "Senai Airport City" },
    c4u: { shape: "tin", w: 1.3, h: 1.35, ink: "butter", ink2: "bottle", motif: "bricks", label: "arc", logo: "contractor4u", name: "Contractor4U" },

    moto: { shape: "carton", w: 1.75, h: 1.25, d: .6, ink: "bottle", ink2: "butter", motif: "signal", label: "plain", logo: "motorola", name: "Motorola|Solutions" },
    aircraft: { shape: "carton", w: 1.85, h: 1.0, d: .5, ink: "steel", ink2: "enamel", motif: "plane", label: "slant", name: "MyEMRO" },
    roadtax: { shape: "tin", w: 1.35, h: 1.2, ink: "lilac", ink2: "enamel", motif: "disc", label: "arc", logo: "uitm", name: "UiTM" },
    bus: { shape: "pouch", w: 1.2, h: 1.25, ink: "butter", ink2: "tomato", motif: "ticket", label: "band", logo: "uitm", name: "UiTM" }
  };
  const ROUND = ["tin", "jar", "bottle"];

  /* the free space at the end of the last board */
  const gapFor = (columns) => ({ id: "gap", gap: true, w: columns > 3 ? 1.55 : 1.3, h: 1.1 });

  /* rows of projects -> boards of at most `columns` packs. A row that is too long continues below. */
  function boards(rows, columns) {
    const out = [];
    rows.forEach(function (row) {
      const items = row.gap ? row.items.concat(gapFor(columns)) : row.items;
      for (let i = 0; i < items.length; i += columns) {
        out.push({ row: row, items: items.slice(i, i + columns), first: i === 0, from: i });
      }
    });
    return out;
  }

  /* Which employer's name starts where on a board. Several employers can share a row; each sign
     covers `span` packs. Returns [{ sign, at }], at = index of the pack the name stands over. */
  function signsOn(board) {
    let start = 0;
    return board.row.signs.map(function (sign) {
      const at = start - board.from;
      start += sign.span || Infinity;
      return { sign: sign, at: at };
    }).filter((s) => s.at >= 0 && s.at < board.items.length && !board.items[s.at].gap);
  }

  /* how much two boxes agree, 0 to 1: the area they share over the area they cover together */
  function overlap(a, b) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    const shared = Math.max(0, w) * Math.max(0, h);
    const covered = a.w * a.h + b.w * b.h - shared;
    return covered > 0 ? shared / covered : 0;
  }

  /* Which of the Salesforce calls one registration makes. `when` is data-when in index.html. */
  function salesforceCall(when, isNew, bought) {
    return when === "always" || (when === "new" && isNew) || (when === "old" && !isNew) || (when === "buy" && bought);
  }

  /* How a sentence may name a project, in English or Malay. AIMeer's answers are checked against
     this, so that a project it mentions can be taken off the shelf from the chat. */
  const NAMED = {
    ir: /\bretailaim ir\b|image[- ]recognition|pengecaman imej/i,
    abbott: /\babbott\b/i,
    plus: /\bretailaim®? plus\b(?! ?backoffice)/i,
    plusbo: /\bplus backoffice\b|\bjourney[- ]plann/i,
    pps: /\bpromoter payment|\bpembayaran promoter\b/i,
    boqv: /\bquickview\b|\bbackoffice\b/i,                     /* and not "Plus BackOffice": see mentions() */
    cyl: /\bcheck your label\b/i,
    eclaps: /\beclaps\b/i,
    ccpm: /\bccpm\b/i,
    eev: /\beev\b/i,
    lppeh: /\b(lppeh|lpeph)\b/i,
    ecaf: /\becaf\b/i,
    edcfz: /\bedcfz\b/i,
    pims: /\bpims\b/i,
    s73: /\bservice ?73\b/i,
    clinic: /\bclinic ?plus\b/i,
    senai: /\bsenai\b/i,
    c4u: /\bcontractor ?4 ?u\b/i,
    moto: /\bmotorola\b/i,
    aircraft: /\bmyemro\b|\baircraft maintenance\b|\bpenyenggaraan pesawat\b/i,
    roadtax: /\broad[- ]tax\b|\bcukai jalan\b/i,
    bus: /\bbus ticket|\btiket bas\b/i
  };
  /* the projects a text names, in the order it names them */
  function mentions(text) {
    const whole = String(text);
    /* no lookbehind: before Safari 16.4 one of those stops the whole file */
    const without = whole.replace(/\bplus backoffice\b/gi, (name) => "-".repeat(name.length));
    return Object.keys(NAMED)
      .map((id) => ({ id: id, at: (id === "boqv" ? without : whole).search(NAMED[id]) }))
      .filter((hit) => hit.at >= 0)
      .sort((a, b) => a.at - b.at)
      .map((hit) => hit.id);
  }

  return {
    LOOKS: LOOKS, ROUND: ROUND, NAMED: NAMED,
    gapFor: gapFor, boards: boards, signsOn: signsOn, overlap: overlap, salesforceCall: salesforceCall, mentions: mentions
  };
});
