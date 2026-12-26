/* The 3D shelf. shop.js imports this file only where it will be shown: a wide screen with WebGL2,
   GSAP loaded and motion allowed. A frame is drawn only when something changed: scroll, pointer,
   a tween, a theme or a language switch.

   shop.js owns the words. It passes rows of packs ({ id, words, title, ... } plus the look from
   shelf-core.js), updates those same objects when the language changes, then calls relabel(). */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/RoundedBoxGeometry.js";

const { INK, FAMILY, mix, paint, front, back, side, strip } = window.PackArt;
const { ROUND, boards, signsOn } = window.SHELF;
const V3 = THREE.Vector3;

const COLUMNS = 6;
const WIDTH = 9.9, DEPTH = 1.2;            /* of a board */
const RAIL = .3;                           /* the strip that holds the shelf labels */
const SIGN = .36;                          /* the strip with the employer's name */
const HEADROOM = .2;                       /* over the tallest pack */
const FOV = 30;
const CHAT = 160;                          /* px left free beside the whole shelf, where the chat button is */

/* ================= light =================
   A physically based material with reflections took 8 s to compile on an Intel laptop. This is a
   plain Lambert material plus the two things that matter here: the LED strip above each board, and
   the two soft boxes a product photographer would put beside a tin. */
const SHOP_OPEN = { key: 1.45, sky: 2.35, room: 1, strip: .5, shadow: .17 };
const AFTER_HOURS = { key: .02, sky: .22, room: .3, strip: 1.75, shadow: 0 };
const room = { value: 1 };

function surface(options, light, gloss = .04) {
  const m = new THREE.MeshLambertMaterial(options);
  m.onBeforeCompile = function (s) {
    Object.assign(s.uniforms, { uStrip: light.strip, uPos: light.pos, uGloss: { value: gloss }, uRoom: room });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWp; varying vec3 vWn;")
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\nvWn = normalize(mat3(modelMatrix) * objectNormal);")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.)).xyz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWp; varying vec3 vWn; uniform float uStrip; uniform vec2 uPos; uniform float uGloss; uniform float uRoom;")
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        {
          vec3 N = normalize(vWn), L = vec3(0., uPos.x - vWp.y, uPos.y - vWp.z);
          float d = length(L);
          L /= d;
          float facing = max(dot(N, L), 0.);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1., .965, .89) * uStrip * (facing * .92 + .06) / (.42 + d * d * .42);
          vec3 R = reflect(normalize(vWp - cameraPosition), N);
          float softbox = smoothstep(-.9, -.72, R.x) * (1. - smoothstep(-.52, -.3, R.x)) + .55 * smoothstep(.62, .7, R.x) * (1. - smoothstep(.76, .86, R.x));
          reflectedLight.directDiffuse += uGloss * softbox * (1. - smoothstep(.35, .95, abs(R.y))) * (uRoom + uStrip * .25);
        }`);
  };
  m.customProgramCacheKey = () => "shelf";
  return m;
}

/* ================= canvases and shapes ================= */
function sheet(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(2, Math.round(w));
  c.height = Math.max(2, Math.round(h));
  return c;
}
const pen = (c) => c.getContext("2d", { willReadFrequently: true });   /* stays in main memory, so uploading it is quick */

function texture(c, anisotropy) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}
const lathe = (points) => new THREE.LatheGeometry(points.map((p) => new THREE.Vector2(p[0], p[1])), 56);

/* one half of a pouch: flat at the seal, full in the middle. facing is 1 for the front, -1 for the back */
function pouchGeometry(w, h, d, facing) {
  const nx = 26, ny = 30, position = [], uv = [], index = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const u = i / nx, v = j / ny, across = u * 2 - 1;
      const up = v > .93 ? 0 : Math.pow(Math.min(1, 1 - Math.pow(Math.abs(v / .93 * 2 - 1), 3.2)), .55);
      const full = up * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(across), 2.8)), .5);
      const waist = 1 - .035 * Math.sin(v * Math.PI);
      position.push((u - .5) * w * waist * facing, v * h, facing * (full * d / 2 + .012));
      uv.push(u, v);
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, e = c + 1;
      index.push(a, b, e, a, e, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/* a thin sheet over the whole view, in the wall's colour: it dims the shelf behind a pack in the hand */
function makeVeil() {
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { colour: { value: new THREE.Color() }, alpha: { value: 0 } },
    vertexShader: "void main() { gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: "uniform vec3 colour; uniform float alpha; void main() { gl_FragColor = vec4(colour * alpha, alpha); }",
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor
  }));
  veil.frustumCulled = false;
  return veil;
}

const EREADER = { live: INK.butter, gap: INK.butter, retired: "#C3CDCA" };   /* colour of a shelf label */

export class Shelf {
  constructor(host, { gsap, dark, onFrame }) {
    Object.assign(this, { host, gsap, dark, onFrame });
    this.packs = new Map();                 /* id -> pack on the shelf */
    this.bays = [];                         /* the boards, top one first */
    this.tags = [];                         /* the shelf labels */
    this.texts = { gap: [], gapTag: "" };   /* the free space; set by shop.js */
    this.held = this.hovered = this.found = null;
    this.view = 0;                          /* 0 the opening angle, 1 the whole shelf from the front */
    this.pointer = { x: 0, y: 0 };
    this.shift = { x: 0, y: 0 };
    this.clear = [0, 0];                    /* right edge of the words, on the first screen and beside the whole shelf */
    this.mix = { v: dark ? 1 : 0 };         /* between SHOP_OPEN and AFTER_HOURS */

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 1.02;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.autoClear = false;
    r.domElement.className = "shelf-canvas";
    r.domElement.setAttribute("aria-hidden", "true");
    host.prepend(r.domElement);
    r.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.dead = true; this.onLost?.(); });
    this.anisotropy = Math.min(8, r.capabilities.getMaxAnisotropy());

    this.scene = new THREE.Scene();
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.veil = makeVeil();
    this.front = new THREE.Scene();         /* only the veil; the pack in the hand is drawn after it, on layer 1 */
    this.front.add(this.veil);
    this.camera = new THREE.PerspectiveCamera(FOV, 1, .1, 80);

    this.key = new THREE.DirectionalLight("#FFFDF6", 1);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 7;
    this.key.shadow.bias = -.0004;
    this.key.shadow.normalBias = .03;
    this.sky = new THREE.HemisphereLight("#FFFFFF", "#C4D2CD", 1);
    this.scene.add(this.key, this.key.target, this.sky);
    this.key.layers.enable(1);
    this.sky.layers.enable(1);
    this.resize();
  }

  /* shaders compile off the main thread; until this resolves the page shows only the words */
  async prepare() {
    this.aim();
    this.camera.layers.enableAll();
    this.scene.updateMatrixWorld(true);
    await this.renderer.compileAsync(this.scene, this.camera);
    await this.renderer.compileAsync(this.front, this.camera);
  }

  /* ================= building the shelf, from the floor up ================= */
  async build(rows) {
    let y = 0;
    for (const board of boards(rows, COLUMNS).reverse()) {
      const signs = signsOn(board).filter((s) => board.first || board.row.signs.length > 1);
      const sign = signs.length ? SIGN : 0;
      const height = Math.max(...board.items.map((p) => p.h)) + HEADROOM + sign;
      const bay = {
        board, signs, y, height, sign, on: 1, packs: [],
        light: { strip: { value: 0 }, pos: { value: new THREE.Vector2(y + height - sign - .02, 1.05) } },
        labels: { strip: { value: 0 }, pos: { value: new THREE.Vector2(y + .95, DEPTH / 2 + 1.5) } }   /* the light on rails and signs */
      };
      this.bays.unshift(bay);
      this.makeBay(bay);

      const used = board.items.reduce((sum, p) => sum + p.w, 0);
      const gap = (WIDTH - .28 - used) / board.items.length;
      let x = -WIDTH / 2 + .14 + gap / 2;
      bay.starts = [];
      for (const p of board.items) {
        const centre = x + p.w / 2;
        bay.starts.push(x);
        if (p.gap) this.makeGap(bay, p, centre); else this.makePack(bay, p, centre);
        this.makeTag(bay, p, centre, Math.min(p.w + gap - .1, Math.max(1.02, p.w)));
        x += p.w + gap;
      }
      if (sign) this.makeSign(bay);
      y += height + .1 + RAIL * .62;
      await new Promise((ok) => setTimeout(ok));                       /* let the page breathe between boards */
    }
    this.height = y;
    this.makeFrame();

    this.key.position.set(-4.5, y + 5.5, 9);
    this.key.target.position.set(.4, y * .46, 0);
    const c = this.key.shadow.camera, reach = Math.max(WIDTH, y) * .66 + 1;
    c.left = c.bottom = -reach;
    c.right = c.top = reach;
    c.near = 1;
    c.far = 34;
    c.updateProjectionMatrix();
    this.applyLight();
    this.shadows();
    this.resize();
  }

  put(geometry, material, x, y, z, shadow) {
    const m = new THREE.Mesh(geometry, material);
    m.position.set(x, y, z);
    if (shadow) m.castShadow = m.receiveShadow = true;
    this.root.add(m);
    return m;
  }

  makeBay(bay) {
    const { y, height, sign, light, labels } = bay, wide = WIDTH + .1;
    if (!this.pegboard) {
      const c = this.pegboard = sheet(128, 128), x = pen(c);
      x.fillStyle = "#EDF2F0";
      x.fillRect(0, 0, 128, 128);
      x.fillStyle = "#D3DDD9";
      x.beginPath();
      x.arc(64, 64, 11, 0, 7);
      x.fill();
    }
    const peg = texture(this.pegboard, this.anisotropy);
    peg.wrapS = peg.wrapT = THREE.RepeatWrapping;
    peg.repeat.set(wide / .16, height / .16);
    this.put(new THREE.PlaneGeometry(wide, height), surface({ map: peg }, light, 0), 0, y + height / 2, -DEPTH / 2 + .02).receiveShadow = true;
    this.put(new RoundedBoxGeometry(wide, .09, DEPTH, 2, .03), surface({ color: "#F2F6F4" }, light, .05), 0, y - .045, 0, true);
    this.put(new RoundedBoxGeometry(wide, RAIL, .05, 2, .02), surface({ color: "#1D5147" }, labels, .05), 0, y - .15, DEPTH / 2 + .015).rotation.x = -.2;
    bay.led = this.put(new THREE.BoxGeometry(WIDTH - .1, .022, .05), new THREE.MeshBasicMaterial({ color: "#FFF6DF", toneMapped: false }), 0, y + height - sign - .02, DEPTH / 2 - .14);
  }

  makeSign(bay) {
    const wide = WIDTH + .1, top = bay.y + bay.height, scale = 200;
    bay.signSheet = sheet(wide * scale, SIGN * scale);
    bay.signTexture = texture(bay.signSheet, this.anisotropy);
    this.paintSign(bay, scale);
    this.put(new THREE.PlaneGeometry(wide, SIGN), surface({ map: bay.signTexture }, bay.labels, 0), 0, top - SIGN / 2, DEPTH / 2 - .04);
    this.put(new THREE.BoxGeometry(wide, .02, .07), surface({ color: "#DCE5E1" }, bay.light, .05), 0, top - SIGN, DEPTH / 2 - .07);
  }
  /* each employer's name stands over their first pack on the board */
  paintSign(bay, scale = 200) {
    const c = bay.signSheet, x = pen(c), size = scale * .17;
    x.fillStyle = INK.enamel;
    x.fillRect(0, 0, c.width, c.height);
    x.textBaseline = "middle";
    x.textAlign = "left";
    bay.signs.forEach(function ({ sign, at }, i) {
      const alone = bay.board.row.signs.length === 1, next = bay.signs[i + 1];
      const left = alone ? scale * .22 : (bay.starts[at] + WIDTH / 2 + .05) * scale;
      const space = (next ? (bay.starts[next.at] + WIDTH / 2) * scale : c.width) - left - size * .9;
      const parts = [[sign.name, 800], [sign.text, 480]];
      const font = (weight, stretch, px) => { x.font = `${weight} ${stretch} ${px}px ${FAMILY}`; };
      const total = (stretch, px) => parts.reduce((sum, [text, weight]) => { font(weight, stretch, px); return sum + x.measureText(text).width + px * .45; }, 0);
      let px = size, stretch;
      while (!(stretch = ["normal", "semi-condensed", "condensed", "extra-condensed"].find((s) => total(s, px) < space)) && px > 8) px *= .94;
      let at0 = left;
      for (const [text, weight] of parts) {
        font(weight, stretch || "extra-condensed", px);
        x.fillStyle = weight > 600 ? INK.ink : "#48625B";
        x.fillText(text, at0, c.height * .53);
        at0 += x.measureText(text).width + px * .45;
      }
    });
    bay.signTexture.needsUpdate = true;
  }

  makeFrame() {
    const top = this.bays[0], floor = this.bays[this.bays.length - 1], tall = top.y + top.height;
    for (const s of [-1, 1]) this.put(new RoundedBoxGeometry(.09, tall + .4, DEPTH - .02, 2, .02), surface({ color: "#DFE7E4" }, top.light, .05), s * (WIDTH / 2 + .092), (tall - .4) / 2, 0, true);
    this.put(new RoundedBoxGeometry(WIDTH + .29, .12, DEPTH + .1, 2, .03), surface({ color: "#1D5147" }, top.light, .05), 0, tall + .05, .02).castShadow = true;
    this.put(new RoundedBoxGeometry(WIDTH + .29, .3, DEPTH + .06, 2, .02), surface({ color: "#1D5147" }, floor.light, .05), 0, -.45, .02);
    this.wall = this.put(new THREE.PlaneGeometry(WIDTH * 3, this.height * 2.4), new THREE.ShadowMaterial({ opacity: .14, color: "#0E2A24" }), 0, this.height / 2, -DEPTH / 2 - .12);
    this.wall.receiveShadow = true;
  }

  /* ================= the goods ================= */
  makePack(bay, p, x) {
    const { w, h } = p, base = paint(p), DETAIL = 300;                 /* px per shelf unit of a printed face */
    const group = new THREE.Group(), faces = [];
    const light = { strip: { value: bay.light.strip.value }, pos: { value: bay.light.pos.value.clone() } };
    const coat = (options, gloss) => surface(options, light, gloss);
    const add = (geometry, material, y = 0) => {
      const m = new THREE.Mesh(geometry, material);
      m.position.y = y;
      m.castShadow = m.receiveShadow = true;
      group.add(m);
      return m;
    };
    /* A printed face: painted now, and again larger when the pack is picked up or the language
       changes. A back that nobody has seen yet stays unpainted (late). */
    const face = (fw, fh, draw, gloss, late) => {
      const c = late ? sheet(2, 2) : sheet(fw * DETAIL, fh * DETAIL), map = texture(c, this.anisotropy);
      const f = { scale: late ? 0 : DETAIL };
      f.paint = (scale) => {
        const W = Math.round(fw * scale), H = Math.round(fh * scale);
        if (c.width !== W || c.height !== H) { c.width = W; c.height = H; map.dispose(); }
        draw(pen(c), W, H, scale);
        map.needsUpdate = true;
        f.scale = scale;
      };
      if (late) { const k = pen(c); k.fillStyle = INK.enamel; k.fillRect(0, 0, 2, 2); } else f.paint(DETAIL);
      faces.push(f);
      return coat({ map }, gloss);
    };
    const label = (c, W, H, u) => front(c, p, 0, 0, W, H, u);
    const facts = (c, W, H) => back(c, p, 0, 0, W, H);
    const flank = (fw, fh, t) => {
      const c = sheet(fw * 120, fh * 120);
      side(pen(c), p, c.width, c.height, 120, t, w * 120);
      return coat({ map: texture(c, this.anisotropy) });
    };
    let d = p.d || .5;

    if (p.shape === "carton") {
      const lid = coat({ color: p.label === "plain" || p.label === "side" ? mix(base, "#FFFFFF", .12) : "#F1F5F3" });
      add(new RoundedBoxGeometry(w, h, d, 3, .028), [flank(d, h, 1), flank(d, h, 0), lid, lid, face(w, h, label, .05), face(w, h, facts, .05, true)], h / 2);
    } else if (p.shape === "gable") {
      const body = h * .74, plain = coat({ color: base });
      d = Math.min(w * .8, .86);
      add(new RoundedBoxGeometry(w, body, d, 2, .02), [flank(d, body, 1), flank(d, body, 0), plain, plain, face(w, body, label, .05), face(w, body, facts, .05, true)], body / 2);
      const roof = new THREE.Shape([[-d / 2 + .01, 0], [d / 2 - .01, 0], [.02, h * .17], [-.02, h * .17]].map((q) => new THREE.Vector2(q[0], q[1])));
      const slopes = new THREE.ExtrudeGeometry(roof, { depth: w - .03, bevelEnabled: false });
      slopes.translate(0, 0, -(w - .03) / 2);
      slopes.rotateY(-Math.PI / 2);
      add(slopes, coat({ color: mix(base, "#FFFFFF", .14) }), body - .012);
      add(new RoundedBoxGeometry(w - .03, h * .105, .05, 2, .014), coat({ color: mix(base, INK.ink, .08) }), body + h * .19);
    } else if (p.shape === "pouch") {
      d = Math.min(.62, w * .46);
      const sealed = (c, W, H, u) => {
        front(c, p, 0, 0, W, H, u, { lead: 1.7 });
        c.fillStyle = mix(base, INK.ink, .12);
        c.fillRect(0, 0, W, H * .065);
      };
      add(pouchGeometry(w, h, d, 1), face(w, h, sealed, .16));
      add(pouchGeometry(w, h, d, -1), face(w, h, facts, .12, true));
    } else {
      d = w;
      this.makeRound(p, add, coat, face);
    }

    group.position.set(x, bay.y, DEPTH / 2 - d / 2 - .1);
    group.rotation.y = ROUND.includes(p.shape) ? ((x * 7.3) % 1) * .1 : ((x * 5.1) % 1) * .035;     /* nobody faces every pack perfectly */
    this.root.add(group);
    const pack = {
      p, group, bay, light, size: new V3(w, h, d), home: group.position.clone(), turn: group.rotation.y,
      repaint: () => faces.forEach((f) => { if (f.scale) f.paint(f.scale); }),
      sharpen: () => faces.forEach((f) => { const scale = Math.min(620, 1100 / h); if (f.scale < scale) f.paint(scale); })
    };
    this.packs.set(p.id, pack);
    bay.packs.push(pack);
  }

  /* tins, jars and bottles: one printed strip round the body, and a lid */
  makeRound(p, add, coat, face) {
    const { w, h } = p, r = w / 2, base = paint(p);
    const [low, tall] = { tin: [.05, .9], jar: [.1, .62], bottle: [.13, .5] }[p.shape];
    const R = p.shape === "bottle" ? r * .985 : r, gloss = p.ink2 === "enamel" ? .1 : .2;
    const label = face(2 * Math.PI * R, h * tall, (c, W, H, u) => strip(c, p, W, H, W * .335, u), .12);
    add(new THREE.CylinderGeometry(R * 1.006, R * 1.006, h * tall, 48, 1, true, Math.PI), label, h * (low + tall / 2));

    if (p.shape === "tin") {
      const tin = coat({ color: "#A9B5B2" }, .5), ring = new THREE.TorusGeometry(r * .985, .026, 8, 56).rotateX(Math.PI / 2);
      add(ring, tin, h - .03);
      add(ring, tin, .03);
      add(new THREE.CircleGeometry(r * .97, 48).rotateX(-Math.PI / 2), coat({ color: "#84928E" }, .25), h - .05).castShadow = false;
      add(new THREE.CylinderGeometry(r * .985, r * .985, h - .06, 48, 1, true), tin, h / 2);
    } else if (p.shape === "jar") {
      add(lathe([[0, 0], [r * .93, 0], [r, .05], [r, h * .74], [r * .9, h * .82], [r * .8, h * .84]]), coat({ color: mix(base, "#FFFFFF", .42) }, .5));
      add(lathe([[r * .8, h * .82], [r * .9, h * .82], [r * .92, h * .84], [r * .92, h * .975], [r * .88, h], [0, h]]), coat({ color: INK[p.ink2] }, gloss));
    } else {
      add(lathe([[0, 0], [r * .9, 0], [r, .05], [r, h * .12], [r * .955, h * .135], [r * .955, h * .625], [r, h * .64], [r * .94, h * .71], [r * .62, h * .82], [r * .42, h * .88], [r * .4, h * .93]]), coat({ color: mix(base, "#FFFFFF", .38) }, .5));
      add(lathe([[r * .4, h * .9], [r * .47, h * .9], [r * .47, h * .985], [r * .43, h], [0, h]]), coat({ color: INK[p.ink2] }, gloss));
    }
  }

  /* the free space on the last board: a dashed outline on the back wall */
  makeGap(bay, p, x) {
    const u = 260, c = sheet(p.w * u, p.h * u), map = texture(c, this.anisotropy), z = -DEPTH / 2 + .035;
    const draw = () => {
      const k = pen(c), W = c.width, H = c.height, lines = this.texts.gap;
      k.clearRect(0, 0, W, H);
      k.strokeStyle = "rgba(21,48,43,.62)";
      k.lineWidth = u * .018;
      k.setLineDash([u * .07, u * .055]);
      k.beginPath();
      k.roundRect(u * .03, u * .03, W - u * .06, H - u * .06, u * .05);
      k.stroke();
      k.fillStyle = "rgba(21,48,43,.8)";
      k.textAlign = "center";
      k.font = `700 semi-condensed ${u * .17}px ${FAMILY}`;
      lines.forEach((line, i) => k.fillText(line, W / 2, H / 2 + (i - (lines.length - 1) / 2) * u * .2 + u * .05));
      map.needsUpdate = true;
    };
    draw();
    this.put(new THREE.PlaneGeometry(p.w, p.h), surface({ map, transparent: true }, bay.light, 0), x, bay.y + p.h / 2, z);
    const group = new THREE.Group();
    group.position.set(x, bay.y, z);
    this.root.add(group);
    this.packs.set("gap", { p, group, bay, size: new V3(p.w, p.h, .01), home: group.position.clone(), turn: 0, repaint: draw });
  }

  /* an electronic shelf label. flash 1 is all dark and 2 all light, as e-paper does while it refreshes */
  makeTag(bay, p, x, w) {
    const h = .25, c = sheet(w * 330, h * 330), map = texture(c, this.anisotropy), shell = surface({ color: "#F4F7F5" }, bay.labels);
    const draw = (flash) => {
      const k = pen(c), W = c.width, H = c.height, kind = p.gap ? "gap" : p.status;
      k.fillStyle = flash === 1 ? "#1B2B28" : flash === 2 ? "#F2F5F3" : EREADER[kind] || "#FBFDFC";
      k.fillRect(0, 0, W, H);
      if (!flash) {
        const pad = H * .16, line = (text, weight, size, y) => {
          const set = (stretch, px) => { k.font = `${weight} ${stretch} ${px}px ${FAMILY}`; return k.measureText(text).width <= W - pad * 2; };
          if (!["normal", "semi-condensed", "condensed", "extra-condensed"].some((s) => set(s, size))) while (!set("extra-condensed", size) && size > 8) size *= .95;
          k.fillText(text, pad, y);
        };
        k.fillStyle = INK.ink;
        k.textBaseline = "alphabetic";
        if (p.gap) line(this.texts.gapTag, 800, H * .5, H * .67);
        else { line(p.tag, 800, H * .4, H * .46); line(p.statusText, 600, H * .38, H * .87); }
        if (kind === "dev") { k.fillStyle = INK.butter; k.fillRect(W - H * .14, 0, H * .14, H); }
      }
      map.needsUpdate = true;
    };
    draw();
    this.put(new RoundedBoxGeometry(w, h, .03, 2, .012), [shell, shell, shell, shell, surface({ map }, bay.labels, .03), shell], x, bay.y - .148, DEPTH / 2 + .052).rotation.x = -.2;
    this.tags.push({ x, draw });
  }

  /* ================= lights ================= */
  applyLight() {
    const t = this.mix.v, now = (name) => SHOP_OPEN[name] + (AFTER_HOURS[name] - SHOP_OPEN[name]) * t;
    this.key.intensity = now("key");
    this.sky.intensity = now("sky");
    room.value = now("room");
    if (this.wall) this.wall.material.opacity = now("shadow");
    for (const bay of this.bays) {
      bay.light.strip.value = now("strip") * bay.on;
      bay.labels.strip.value = (.12 + 1.2 * t) * (.25 + .75 * bay.on);
      bay.led.material.color.set("#FFF6DF").multiplyScalar(.35 + .75 * bay.on);
      for (const pack of bay.packs) if (pack !== this.held) pack.light.strip.value = bay.light.strip.value;
    }
    this.invalidate();
  }
  /* strips catch one after another, from the top down, with the flicker of a tube */
  strips(delay, step, low) {
    this.bays.forEach((bay, i) => this.gsap.timeline({ delay: delay + i * step, onUpdate: () => this.applyLight() })
      .to(bay, { on: .65, duration: .05 }).to(bay, { on: low, duration: .06 }).to(bay, { on: 1, duration: .3, ease: "power2.out" }));
  }
  setDark(dark, animate) {
    const { gsap, bays } = this, update = () => this.applyLight();
    this.dark = dark;
    gsap.killTweensOf([this.mix, ...bays]);
    if (this.held) {
      this.paintVeil();
      gsap.to(this.held.light.strip, { value: dark ? 1.25 : .3, duration: animate ? .6 : 0, onUpdate: () => this.invalidate() });
    }
    if (!animate) {
      this.mix.v = dark ? 1 : 0;
      bays.forEach((bay) => { bay.on = 1; });
      update();
    } else if (dark) {
      bays.forEach((bay) => { bay.on = .12; });
      gsap.to(this.mix, { v: 1, duration: .5, ease: "power2.in", onUpdate: update });
      this.strips(.42, .13, .15);
    } else {
      bays.forEach((bay) => { bay.on = 1; });
      gsap.to(this.mix, { v: 0, duration: .8, ease: "power2.out", onUpdate: update });
    }
  }
  paintVeil() {                                                        /* the wall, over everything but the pack in the hand */
    this.veil.material.uniforms.colour.value
      .setStyle(getComputedStyle(this.host).getPropertyValue("--wall").trim() || "#DDE6E3").convertLinearToSRGB();
  }
  wake() {                                                             /* the opening: the shop's lights come on */
    this.bays.forEach((bay) => { bay.on = 0; });
    this.applyLight();
    this.strips(.1, .12, .1);
  }

  /* ================= language =================
     Every pack turns round once and comes back in the other language; the labels refresh. */
  relabel(animate) {
    const { gsap } = this;
    this.bays.forEach((bay) => { if (bay.sign) this.paintSign(bay); });
    if (!animate) {
      this.packs.forEach((pack) => pack.repaint());
      this.tags.forEach((tag) => tag.draw());
      this.invalidate();
      return;
    }
    this.tags.forEach((tag, i) => {
      const delay = (tag.x + WIDTH / 2) * .035 + (i * 7 % 5) * .01;
      [1, 2, 0].forEach((flash, n) => gsap.delayedCall(delay + n * .13, () => { tag.draw(flash); this.invalidate(); }));
    });
    this.packs.forEach((pack) => {
      if (pack.p.gap || pack === this.held) { pack.repaint(); return; }
      const { group, home, turn } = pack;
      if (pack.back && pack.back.isActive()) pack.back.progress(1);    /* still on its way back: be there */
      gsap.killTweensOf([group.rotation, group.position]);
      gsap.timeline({
        delay: (home.x + WIDTH / 2) * .045, onUpdate: () => this.invalidate(true),
        onComplete: () => { group.rotation.y = turn; this.pose(pack, 0); }
      })
        .to(group.position, { z: home.z + pack.size.x / 2 + .1, duration: .24, ease: "power2.out" }, 0)
        .to(group.rotation, { y: turn + Math.PI, duration: .3, ease: "power1.in" }, .04)
        .add(() => pack.repaint())
        .to(group.rotation, { y: turn + Math.PI * 2, duration: .34, ease: "power2.out" })
        .to(group.position, { z: home.z, duration: .26, ease: "power2.inOut" }, "-=.2");
    });
  }

  /* ================= skills and hover =================
     Packs that match step forward, the others step back. */
  pose(pack, duration = .35) {
    if (pack === this.held || pack.p.gap) return;
    const hovered = this.hovered === pack.p.id, match = this.found && this.found.has(pack.p.id);
    const z = pack.home.z + (hovered ? .24 : match ? .17 : this.found ? -.12 : 0);
    if (!duration) { pack.group.position.z = z; this.invalidate(true); return; }
    this.gsap.to(pack.group.position, { z, duration, ease: hovered || match ? "back.out(1.8)" : "power2.out", overwrite: "auto", onUpdate: () => this.invalidate(true) });
  }
  hover(id) {
    if (this.hovered === id) return;
    const before = this.packs.get(this.hovered), now = this.packs.get(id);
    this.hovered = id;
    if (before) this.pose(before);
    if (now) this.pose(now);
  }
  find(ids) {
    let i = 0;
    this.found = ids ? new Set(ids) : null;
    this.packs.forEach((pack) => this.gsap.delayedCall((i++ % 6) * .02, () => this.pose(pack, .42)));
  }

  /* ================= a pack in the hand ================= */
  pick(id) {
    const pack = this.packs.get(id), { gsap } = this;
    if (!pack || pack.p.gap || pack === this.held) return;
    if (this.held) this.putBack(true);
    this.held = pack;
    const { group, light } = pack, p = group.position;
    if (pack.back) pack.back.kill();
    gsap.killTweensOf([p, group.rotation]);
    pack.sharpen();
    group.traverse((m) => { m.layers.set(1); m.castShadow = false; });
    this.shadows();

    const veil = this.veil.material.uniforms;
    this.paintVeil();
    gsap.killTweensOf(veil.alpha);
    gsap.to(veil.alpha, { value: .9, duration: .5, ease: "power2.out", onUpdate: () => this.invalidate() });
    gsap.to(light.strip, { value: this.dark ? 1.25 : .3, duration: .6 });

    const to = this.handPose(pack), s = pack.live = { x: p.x, y: p.y, z: p.z, scale: 1, turn: group.rotation.y, tilt: 0 };
    pack.follow = () => {                                              /* turn is measured from the camera, so the pack always faces the reader */
      p.set(s.x, s.y, s.z);
      group.scale.setScalar(s.scale);
      group.quaternion.copy(this.camera.quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(s.tilt, s.turn, 0)));
      light.pos.value.set(p.y + pack.size.y * s.scale + 1.1, p.z + 1.9);
      this.invalidate();
    };
    gsap.timeline({ onUpdate: pack.follow })
      .to(s, { z: s.z + .8, y: s.y + .12, duration: .28, ease: "power2.out" })
      .to(s, { x: to.x, y: to.y, z: to.z, scale: to.scale, duration: .75, ease: "power3.inOut" }, "-=.1")
      .to(s, { turn: Math.PI * 2 + (ROUND.includes(pack.p.shape) ? .16 : -.42), tilt: .1, duration: 1.15, ease: "power3.out" }, "-=.72");
  }
  /* left of the middle, about half the screen tall; the facts stand to its right */
  handPose(pack) {
    const cam = this.camera, away = 7, tall = 2 * away * Math.tan(cam.fov * Math.PI / 360), wide = tall * cam.aspect;
    const scale = Math.min(tall * .56 / pack.size.y, wide * .3 / pack.size.x);
    const at = new V3(-.225 * wide + this.shift.x / this.w * wide, -.02 * tall - this.shift.y / this.h * tall - pack.size.y * scale / 2, -away);
    cam.updateMatrixWorld();
    at.applyMatrix4(cam.matrixWorld);
    return { x: at.x, y: at.y, z: at.z, scale };
  }
  turn(dx, dy) {
    const pack = this.held;
    if (!pack) return;
    this.gsap.killTweensOf(pack.live);
    pack.live.turn += dx * .011;
    pack.live.tilt = Math.max(-.5, Math.min(.6, pack.live.tilt + dy * .006));
    pack.follow();
  }
  putBack(fast) {
    const pack = this.held, { gsap } = this;
    if (!pack) return;
    this.held = null;
    const { group, home, light, bay } = pack, duration = fast ? .3 : .6;
    gsap.killTweensOf([pack.live, light.strip]);
    gsap.to(light.strip, { value: bay.light.strip.value, duration: .5 });
    gsap.to(this.veil.material.uniforms.alpha, { value: 0, duration: fast ? .2 : .5, ease: "power2.inOut", overwrite: true, onUpdate: () => this.invalidate() });
    const from = group.quaternion.clone(), to = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, pack.turn, 0));
    const s = { t: 0, scale: group.scale.x };
    pack.back = gsap.timeline({
      onUpdate: () => { group.quaternion.slerpQuaternions(from, to, s.t); group.scale.setScalar(s.scale); this.invalidate(true); },
      onComplete: () => {
        group.traverse((m) => { m.layers.set(0); m.castShadow = true; });
        light.pos.value.copy(bay.light.pos.value);
        group.rotation.set(0, pack.turn, 0);
        this.pose(pack, .2);
        this.invalidate(true);
      }
    })
      .to(group.position, { x: home.x, y: home.y + .1, z: home.z + .75, duration, ease: "power3.inOut" }, 0)
      .to(s, { t: 1, scale: 1, duration, ease: "power2.inOut" }, 0)
      .to(group.position, { z: home.z, y: home.y, duration: .26, ease: "power2.out" });
  }

  /* ================= camera ================= */
  resize() {
    const box = this.host.getBoundingClientRect();
    this.w = Math.max(1, box.width);
    this.h = Math.max(1, box.height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    this.invalidate(true);
  }
  setView(v) { this.view = v; this.invalidate(); }

  /* From the opening angle (a) to the whole shelf seen from the front (b). The picture is shifted
     sideways instead of the camera, so the shelf stays straight while it clears the words. */
  aim() {
    const { camera: cam, w, h, view: v, pointer } = this, H = this.height || 8;
    const tan = Math.tan(FOV * Math.PI / 360), s = v * v * (3 - 2 * v);
    const padTop = 84, padBottom = 30, left = this.clear[1] || w * .315;
    const perUnit = Math.min((h - padTop - padBottom) / (H + .62), (w - left - 56) / (WIDTH + .5));
    const near = h / (w * .0965) / (2 * tan), far = h / perUnit / (2 * tan) + DEPTH / 2;
    const a = { eye: new V3(-WIDTH / 2 - .1, H - .1, near + DEPTH / 2), at: new V3(-WIDTH / 2 - .1 + near * .42, H - 2.15, 0) };
    const b = { eye: new V3(0, H / 2 + .3, far), at: new V3(0, H / 2 - .19, 0) };
    /* in the middle of what the words leave free, but out of the chat button's corner: further left
       where there is room beside the shelf, higher up where there is none */
    const width = (WIDTH + .5) * perUnit, spare = w - left - 24 - width;
    const middle = left + Math.min(spare / 2, Math.max(0, spare - CHAT)) + width / 2;
    const above = (h - padTop - padBottom - (H + .62) * perUnit) / 2;
    const lift = spare < CHAT ? Math.min(above, Math.max(0, 54 - above)) : 0;
    const open = this.openShift(a), x1 = w / 2 - middle, y1 = (padBottom - padTop) / 2 + lift;
    const eye = a.eye.lerp(b.eye, s), at = a.at.lerp(b.at, s);
    this.shift = { x: open.x + (x1 - open.x) * s, y: open.y + (y1 - open.y) * s };
    cam.position.set(eye.x + pointer.x * .35, eye.y - pointer.y * .22, eye.z);
    cam.lookAt(at);
    cam.setViewOffset(w, h, this.shift.x, this.shift.y, w, h);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
  /* on the first screen the shelf's left post stands just right of the words, its top just under the bar */
  openShift(a) {
    const key = [this.w, this.h, this.height, this.clear[0]].join();
    if (this.openKey === key) return this.open;
    const cam = this.camera;
    cam.clearViewOffset();
    cam.position.copy(a.eye);
    cam.lookAt(a.at);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const post = new V3(-WIDTH / 2 - .15, (this.height || 8) - .1, DEPTH / 2).project(cam);
    this.openKey = key;
    this.open = { x: (post.x / 2 + .5) * this.w - (this.clear[0] || this.w * .46), y: (.5 - post.y / 2) * this.h - 92 };
    return this.open;
  }
  /* where a pack is on the screen, in css px of the host */
  box(pack, out) {
    const { x, y, z } = pack.size, corner = this.corner || (this.corner = new V3());
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      corner.set((i & 1 ? .5 : -.5) * x, i & 2 ? y : 0, (i & 4 ? .5 : -.5) * z).applyMatrix4(pack.group.matrixWorld).project(this.camera);
      const px = (corner.x / 2 + .5) * this.w, py = (.5 - corner.y / 2) * this.h;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px);
      y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    out.x = x0; out.y = y0; out.w = x1 - x0; out.h = y1 - y0;
    return out;
  }

  /* ================= drawing, only when needed ================= */
  shadows() { this.renderer.shadowMap.needsUpdate = true; }
  invalidate(moved) {
    if (moved) this.shadows();
    if (this.queued || this.dead) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.draw(); });
  }
  draw() {
    if (this.dead || this.asleep || !this.bays.length) return;
    const { renderer: r, scene, camera } = this;
    this.aim();
    r.clear();
    camera.layers.set(0);
    r.render(scene, camera);
    if (this.held || this.veil.material.uniforms.alpha.value > .002) {
      r.clearDepth();
      r.render(this.front, camera);
      camera.layers.set(1);
      r.render(scene, camera);
    }
    this.onFrame?.(this);
  }
}
