const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SHELF = require('../assets/js/shelf-core.js');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const dictionary = {};
vm.runInNewContext(read('assets/js/i18n.js'), { window: dictionary });
const MS = dictionary.I18N_MS;

/* The project list in index.html, as shop.js reads it: rows of packs, each with its look and its words. */
const words = (markup) => markup.replace(/<br>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();
function readPack(item, lang) {
  const text = (tag) => {
    const [, attrs, english] = item.match(new RegExp(`<${tag}([^>]*)>([\\s\\S]*?)</`)) || [];
    if (english === undefined) return '';
    const key = attrs.match(/data-i18n="([^"]+)"/);
    return words(lang === 'ms' && key ? MS[key[1]] : english);
  };
  const id = item.match(/data-id="([^"]+)"/)[1];
  const [client, part, made] = [...item.matchAll(/<dd[^>]*>(.*?)<\/dd>/g)].map((hit) => words(hit[1]));
  return {
    ...SHELF.LOOKS[id], id, client, part, made, madeWith: 'Made with', statusText: 'Live',
    title: text('h4'), words: text('p class="p-pack"').split('\n')
  };
}
const readRows = (lang) => html.split('<div class="shelf-row"').slice(1).map((row) => ({
  gap: row.includes('<ul class="projects" data-gap>'),
  signs: [...row.matchAll(/<h3 class="rail"(?: data-span="(\d+)")?><b>([^<]+)<\/b>/g)].map(([, span, name]) => ({ name, span: Number(span) || 0 })),
  items: (row.match(/<li class="project"[\s\S]*?<\/li>/g) || []).map((item) => readPack(item, lang))
}));
const rows = readRows('en');
const packs = rows.flatMap((row) => row.items);
const WIDTHS = [1, 2, 3, 4, 5, 6, 8];          /* packs side by side: 6 on a wide screen, 3 on a phone */

test('every project stands on the shelf once, in the order of the list, at any width', () => {
  assert.ok(packs.length > 20);
  for (const columns of WIDTHS) {
    const boards = SHELF.boards(rows, columns);
    const standing = boards.flatMap((board) => board.items.filter((p) => !p.gap).map((p) => p.id));
    assert.deepEqual(standing, packs.map((p) => p.id), `${columns} side by side`);
    for (const board of boards) {
      assert.ok(board.items.length > 0 && board.items.length <= columns, `${board.items.length} packs on a board for ${columns}`);
      assert.ok(board.items.every((p) => p.gap || board.row.items.includes(p)), 'a board holds the packs of one row only');
    }
  }
});

test('a row that is too long continues on the next board', () => {
  const row = { signs: [], items: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id })) };
  const boards = SHELF.boards([row, { signs: [], items: [{ id: 'z' }] }], 3);
  assert.deepEqual(boards.map((board) => board.items.map((p) => p.id).join('')), ['abc', 'def', 'g', 'z']);
  assert.deepEqual(boards.map((board) => board.first), [true, false, false, true]);
  assert.deepEqual(boards.map((board) => board.from), [0, 3, 6, 0]);
});

test('the free space is the last thing on the last board, once', () => {
  for (const columns of WIDTHS) {
    const all = SHELF.boards(rows, columns).flatMap((board) => board.items);
    assert.equal(all.filter((p) => p.gap).length, 1, `${columns} side by side`);
    const space = all[all.length - 1];
    assert.equal(space.gap, true);
    assert.deepEqual(space, SHELF.gapFor(columns));
    assert.ok(space.w > 1 && space.h > 1, 'big enough for its words');
  }
  assert.deepEqual(rows.map((row) => row.items.some((p) => p.gap)), rows.map(() => false), 'the rows themselves stay as they were');
});

test('the packs of every board fit on the 3D shelf with air between them', () => {
  const source = read('assets/js/shelf-3d.js');
  const [, columns] = source.match(/const COLUMNS = (\d+);/), [, width] = source.match(/const WIDTH = ([\d.]+)/);
  for (const board of SHELF.boards(rows, Number(columns))) {
    const used = board.items.reduce((sum, p) => sum + p.w, 0);
    const air = (Number(width) - .28 - used) / board.items.length;         /* as build() in shelf-3d.js spreads them */
    assert.ok(air >= .1, `${board.items.map((p) => p.id)}: ${air.toFixed(2)} between two packs`);
  }
});

test('each employer is named once, over the first of their projects', () => {
  for (const columns of WIDTHS) {
    const named = SHELF.boards(rows, columns).flatMap((board) => SHELF.signsOn(board).map((s) => [s.sign, board.items[s.at], board.row]));
    assert.deepEqual(named.map(([sign]) => sign.name), rows.flatMap((row) => row.signs.map((sign) => sign.name)), `${columns} side by side`);
    for (const [sign, first, row] of named) {
      if (row.signs.length === 1) { assert.equal(first, row.items[0]); continue; }
      const from = row.items.indexOf(first), theirs = row.items.slice(from, from + sign.span);
      assert.ok(from >= 0 && theirs.length === sign.span);
      for (const p of theirs) assert.ok(p.client.includes(sign.name), `${p.title} (${p.client}) stands under ${sign.name}`);
    }
  }
});

test('no name stands over the free space', () => {
  const [board] = SHELF.boards([{ gap: true, signs: [{ name: 'A', span: 1 }, { name: 'B', span: 1 }], items: [{ id: 'one' }] }], 6);
  assert.equal(board.items.length, 2);
  assert.deepEqual(SHELF.signsOn(board).map((s) => [s.sign.name, s.at]), [['A', 0]]);
});

/* ---------- the two demos ---------- */

test('overlap is the shared area over the area covered together', () => {
  const box = { x: 10, y: 20, w: 100, h: 50 };
  const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value}, expected ${expected}`);
  near(SHELF.overlap(box, { ...box }), 1);
  near(SHELF.overlap(box, { ...box, x: 60 }), 1 / 3);                      /* half of each is shared */
  near(SHELF.overlap(box, { x: 10, y: 20, w: 50, h: 25 }), 1 / 4);         /* one inside the other */
  near(SHELF.overlap({ x: 10, y: 20, w: 50, h: 25 }, box), 1 / 4);
  near(SHELF.overlap(box, { ...box, x: 110 }), 0);                         /* side by side, touching */
  near(SHELF.overlap(box, { ...box, x: 120, y: 80 }), 0);                  /* apart both ways: two negatives must not make an area */
  near(SHELF.overlap({ x: 0, y: 0, w: 0, h: 0 }, { x: 0, y: 0, w: 0, h: 0 }), 0);
});

test('a registration makes the Salesforce calls its two answers ask for, 14 at most', () => {
  const calls = [...html.matchAll(/<li data-when="([^"]*)"/g)].map((hit) => hit[1]);
  const made = (isNew, bought) => calls.filter((when) => {
    const call = SHELF.salesforceCall(when, isNew, bought);
    assert.equal(typeof call, 'boolean');                                  /* demos.js hands it to classList.toggle */
    return call;
  });
  const count = (list, when) => list.filter((one) => one === when).length;
  for (const isNew of [true, false]) {
    for (const bought of [true, false]) {
      const list = made(isNew, bought);
      assert.equal(count(list, 'always'), count(calls, 'always'));
      assert.equal(count(list, 'new'), isNew ? count(calls, 'new') : 0);
      assert.equal(count(list, 'old'), isNew ? 0 : count(calls, 'old'));
      assert.equal(count(list, 'buy'), bought ? count(calls, 'buy') : 0);
      assert.ok(list.length <= 14);
    }
  }
  assert.deepEqual([made(true, true), made(true, false), made(false, true), made(false, false)].map((list) => list.length), [10, 8, 9, 7]);
  assert.deepEqual(calls.filter((when) => !['always', 'new', 'old', 'buy'].includes(when)), [], 'a call no registration makes');
});

/* ---------- project names in running text ---------- */

const ALSO_CALLED = {
  'RetailAIM shelf image recognition': 'ir',
  'RetailAIM BackOffice & QuickView': 'boqv',
  'RetailAIM Plus BackOffice': 'plusbo',
  'SIRIM Check Your Label': 'cyl',
  'LPPEH BIS mobile app': 'lppeh',
  'PKA eDCFZ': 'edcfz',
  'Senai Airport City FZ': 'senai',
  'Motorola Public Safety Platform': 'moto',
  'MyEMRO aircraft maintenance system': 'aircraft',
  'Mobile Road Tax Sticker Recognizer': 'roadtax',
  'Bus Ticketing System': 'bus'
};

test('every project is found by the name on its label, in both languages', async (t) => {
  assert.deepEqual(Object.keys(SHELF.NAMED).sort(), packs.map((p) => p.id).sort());
  const malay = readRows('ms').flatMap((row) => row.items);
  for (const [i, p] of packs.entries()) {
    await t.test(`${p.title}, ${malay[i].title}`, () => {
      assert.deepEqual(SHELF.mentions(p.title), [p.id]);
      assert.deepEqual(SHELF.mentions(malay[i].title), [p.id]);
    });
  }
});

test('the other names of a project find it, and only it', () => {
  for (const [name, id] of Object.entries(ALSO_CALLED)) assert.deepEqual(SHELF.mentions(name), [id], name);
});

test('the names in the prepared answers of AIMeer are found', () => {
  const answers = read('assets/js/chatbot.js');
  const names = {
    'RetailAIM IR': 'ir', 'image-recognition platform': 'ir', 'RetailAIM® Plus': 'plus', 'Abbott CRM': 'abbott', 'CRM Abbott': 'abbott',
    'Sistem Pembayaran Promoter': 'pps', 'BIS LPPEH': 'lppeh', 'MARii EEV': 'eev', 'Zon Bebas Senai Airport City': 'senai', 'road-tax sticker': 'roadtax'
  };
  for (const [name, id] of Object.entries(names)) {
    assert.ok(answers.includes(name), `chatbot.js no longer says "${name}": take it out here`);
    assert.deepEqual(SHELF.mentions(name), [id], name);
  }
});

test('projects are listed once each, in the order the text names them', () => {
  assert.deepEqual(SHELF.mentions('He built Service 73, then SPAN eCLAPS and the Abbott CRM. eCLAPS takes payments.'), ['s73', 'eclaps', 'abbott']);
  assert.deepEqual(SHELF.mentions('Beliau membina CRM Abbott, Plus BackOffice dan RetailAIM Plus.'), ['abbott', 'plusbo', 'plus']);
  assert.deepEqual(SHELF.mentions('Plus BackOffice follows BackOffice and QuickView.'), ['plusbo', 'boqv']);
});

test('ordinary words are not taken for projects', () => {
  for (const text of [
    'Licensing for valuers, plus an app the public uses to check who is registered.',
    'Pick any of them up and read the label. The check is on your phone.',
    'He has worked at RetailAIM Malaysia since August 2023, and before that at TRM Nett Systems.',
    'Their business runs clinics, contractors and a promotion service in 73 shops.',
    'He builds back office tools, journeys and maps for road teams.',
    'Label, plus aplikasi untuk klinik, kontraktor dan promoter.',
    'Beliau tinggal di Shah Alam dan berasal dari Dungun.',
    ''
  ]) assert.deepEqual(SHELF.mentions(text), [], text);
});

/* ---------- looks ----------
   pack-art.js replaces a pattern, shape or label it does not know with a plain one and says nothing,
   and an unknown paint stops the whole shelf. So every look goes through the real painter here, on a
   canvas that writes down what it is told. */

function makeCanvas(log = []) {
  const pen = new Proxy({ font: '10px Archivo' }, {
    get(set, name) {
      if (name in set) return set[name];
      if (name === 'measureText') {
        return (text) => {
          const size = Number(set.font.match(/([\d.]+)px/)[1]), width = text.length * size * .5;
          return { width, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width, actualBoundingBoxAscent: size * .7, actualBoundingBoxDescent: size * .2 };
        };
      }
      if (name === 'createLinearGradient') return () => ({ gradient: true, addColorStop: (at, colour) => log.push(['stop', at, colour]) });
      return (...args) => { log.push([name, ...args]); };
    },
    set(set, name, value) { set[name] = value; log.push([name, value]); return true; }
  });
  return { width: 300, height: 150, log, getContext: () => pen };
}
function loadPainter() {
  class Image {
    set src(file) { Object.assign(this, { file, width: 800, height: 248 }); this.onload(); }
  }
  const window = {};
  const document = { fonts: { load: () => Promise.resolve([]) }, createElement: () => makeCanvas() };
  vm.runInNewContext(read('assets/js/pack-art.js'), { window, document, Image, setTimeout: () => 0 });
  return window.PackArt;
}
const UNIT = 100;                              /* px per shelf unit */
const written = (work) => { const canvas = makeCanvas(); work(canvas.getContext('2d')); return canvas.log; };
const picture = (PackArt, p) => written((c) => PackArt.flat(c, p, p.w * UNIT, p.h * UNIT, UNIT));
/* what the painter does for the 3D shelf: the front (for a tin it goes all the way round), the back and the sides */
function faces(PackArt, p) {
  const W = p.w * UNIT, H = p.h * UNIT, round = SHELF.ROUND.includes(p.shape);
  return {
    front: written((c) => (round ? PackArt.strip(c, p, W * 3, H, W, UNIT) : PackArt.front(c, p, 0, 0, W, H, UNIT))),
    back: written((c) => PackArt.back(c, p, 0, 0, W, H)),
    sides: round ? [] : written((c) => [0, 1].forEach((end) => PackArt.side(c, p, (p.d || .5) * UNIT, H, UNIT, end, W)))
  };
}
const wordsIn = (log) => log.filter(([name]) => name === 'fillText').map(([, text]) => text).join(' ');
const logos = () => [...new Set(packs.map((p) => p.logo).filter(Boolean))];

test('every pack can be painted, in both languages, with its logo and without it', async () => {
  const bare = loadPainter(), dressed = loadPainter();
  await dressed.ready(logos());
  for (const PackArt of [bare, dressed]) {
    for (const p of [...packs, ...readRows('ms').flatMap((row) => row.items)]) {
      const { front, back, sides } = faces(PackArt, p), flat = picture(PackArt, p);
      for (const [name, ...values] of [...flat, ...front, ...back, ...sides]) {
        for (const value of values) {
          if (typeof value === 'number') assert.ok(Number.isFinite(value), `${p.id}: ${name} gets ${value}`);
          else assert.ok(value !== undefined, `${p.id}: ${name} gets nothing`);
        }
        if (/^(fill|stroke)Style$/.test(name)) assert.ok(values[0].gradient || /^(#[0-9a-f]{6}|rgba\([\d,.]+\))$/i.test(values[0]), `${p.id}: ${values[0]} is not a colour`);
      }
      for (const log of [flat, front]) {
        const printed = wordsIn(log), logo = log.some(([name, image]) => name === 'drawImage' && image.file === `assets/img/logos/${p.logo}.webp`);
        for (const line of p.words) assert.ok(printed.includes(line), `${p.id}: "${line}" is not on the pack`);
        assert.equal(logo, PackArt === dressed && !!p.logo, `${p.id}: its logo`);
        if (p.name && !logo) for (const line of p.name.split('|')) assert.ok(printed.includes(line), `${p.id}: without a logo it does not say ${line}`);
      }
      for (const fact of [p.title, p.made, p.part, p.statusText]) assert.ok(wordsIn(back).includes(fact), `${p.id}: "${fact}" is not on the back`);
    }
  }
});

test('a paint is the same colour on the packs and on the page, and a carton has the paint of its pack', () => {
  const { INK } = loadPainter(), css = read('assets/css/style.css');
  const onPage = (paint) => (css.match(new RegExp(`--${paint}: (#\\w{6});`)) || [])[1];
  const shared = Object.keys(INK).filter((paint) => onPage(paint) && paint !== 'bottle');       /* bottle is a darker green on the page, where it is also the colour of words */
  assert.ok(shared.length > 8);
  for (const paint of shared) assert.equal(onPage(paint), INK[paint], paint);
  const cartons = [...html.matchAll(/class="carton" id="case-(\w+)" style="--c:var\(--(\w+)\)/g)];
  assert.ok(cartons.length);
  for (const [, id, paint] of cartons) assert.equal(paint, SHELF.LOOKS[id].ink, id);
});

test('a pack with a logo also has a name, for the day the logo does not load', () => {
  for (const [id, look] of Object.entries(SHELF.LOOKS)) {
    if (look.logo) assert.ok(look.name, id);
    if (!look.name) assert.equal(look.label, 'plain', `${id}: a brand label with no brand on it`);
  }
});

test('every pack has a shape, a pattern and a label that the painter knows', async () => {
  const PackArt = loadPainter();
  await PackArt.ready(logos());
  const look = (p) => JSON.stringify(picture(PackArt, p));
  const standIn = { shape: 'carton', motif: 'grid', label: 'plain' };
  for (const p of packs) {
    for (const [part, plain] of Object.entries(standIn)) {
      if (p[part] === plain) continue;
      assert.notEqual(look(p), look({ ...p, [part]: 'unknown' }), `${p.id}: ${part} "${p[part]}" is painted as "${plain}"`);
    }
  }
  /* and the stand-ins are what they are said to be, or the check above says nothing */
  for (const [part, plain] of Object.entries(standIn)) assert.equal(look({ ...packs[0], [part]: 'unknown' }), look({ ...packs[0], [part]: plain }), part);
});
