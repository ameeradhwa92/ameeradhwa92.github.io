const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const SHELF = require('../assets/js/shelf-core.js');

/* Holds the page together: its words in two languages, its projects, links, pictures and files, what is
   left of it without JavaScript, and the files that tell AIMeer and the job matcher the same facts. */

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');
const kb = read('assets/data/aimeer-kb.txt');
const SCRIPTS = ['i18n', 'main', 'jd-extractor', 'jd-matcher', 'jd-reasoning', 'chatbot', 'aimeer-local-core', 'gsap', 'shelf-core', 'pack-art', 'shop', 'demos', 'motion'];

/* Nothing else here runs the shelf, the demos or the motion, so at least they have to parse. */
test('every script of ours parses, without syntax that Safari 16.0 lacks', () => {
  const dir = path.join(root, 'assets/js');
  for (const file of fs.readdirSync(dir)) {
    const source = read(`assets/js/${file}`);
    assert.doesNotMatch(source, /\(\?<[!=]/, `${file}: a lookbehind stops the whole file before Safari 16.4`);
    if (!/^\s*(?:import|export)\s/m.test(source)) { new vm.Script(source, { filename: file }); continue; }
    const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: source, encoding: 'utf8' });
    assert.equal(check.status, 0, `${file}: ${check.stderr}`);
  }
});

/* ---------- reading index.html ----------
   A small HTML reader. It is strict on purpose: markup it does not know stops the tests instead of
   being skipped. Its elements have the few DOM members that these tests and main.js use. */

const VOID = ['br', 'img', 'input', 'link', 'meta'];
const TOKEN = /<!--[\s\S]*?-->|<!DOCTYPE html>|<(script)\b([^>]*)>([\s\S]*?)<\/script>|<\/([\w-]+)>|<([\w-]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|[^<]+/g;
const SIGNS = { amp: '&', gt: '>', lt: '<', nbsp: '\u00a0', quot: '"' };
const decode = (text) => text.replace(/&(#?\w+);/g, (sign, name) => {
  assert.ok(SIGNS[name], `the reader does not know ${sign}`);
  return SIGNS[name];
});

class Element {
  constructor(tag, attrs = '') {
    this.tag = tag;
    this.attrs = {};
    for (const [, name, value] of attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) this.attrs[name] = decode(value || '');
    this.parent = null;
    this.children = [];                        /* elements, and text as the file has it */
    this.listeners = {};
  }
  add(child) { this.children.push(child); if (child.tag) child.parent = this; return child; }
  replaceChildren(...children) { this.children = []; children.forEach((child) => this.add(child)); }
  get elements() { return this.children.filter((child) => child.tag).flatMap((child) => [child, ...child.elements]); }
  querySelectorAll(list) { return this.elements.filter((el) => matches(el, list)); }
  querySelector(list) { return this.querySelectorAll(list)[0] || null; }
  closest(list) { return matches(this, list) ? this : this.parent && this.parent.closest(list); }
  getElementById(id) { return this.elements.find((el) => el.attrs.id === id) || null; }

  get innerHTML() { return this.children.map((child) => (child.tag ? child.outerHTML : child)).join(''); }
  set innerHTML(source) { this.replaceChildren(...parse(source).children); }
  get outerHTML() {
    const attrs = Object.entries(this.attrs).map(([name, value]) => ` ${name}="${value}"`).join('');
    return `<${this.tag}${attrs}>${VOID.includes(this.tag) ? '' : `${this.innerHTML}</${this.tag}>`}`;
  }
  get textContent() { return this.children.map((child) => (child.tag ? child.textContent : this.tag === 'script' ? child : decode(child))).join(''); }
  set textContent(text) { this.replaceChildren(text); }
  getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  get dataset() {
    const attribute = (name) => 'data-' + name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
    return new Proxy(this.attrs, {
      get: (attrs, name) => attrs[attribute(name)],
      set: (attrs, name, value) => { attrs[attribute(name)] = String(value); return true; },
      has: (attrs, name) => attribute(name) in attrs
    });
  }
  hasClass(name) { return ` ${this.attrs.class || ''} `.includes(` ${name} `); }
  get classList() {
    const change = (without, more) => { this.attrs.class = [...(this.attrs.class || '').split(' ').filter((one) => one && one !== without && one !== more), more].join(' ').trim(); };
    return {
      contains: (name) => this.hasClass(name),
      add: (name) => change('', name),
      remove: (name) => change(name, ''),
      toggle: (name, on) => change(on ? '' : name, on ? name : ''),
      replace: (old, name) => change(old, name)
    };
  }
  addEventListener(type, listener) { (this.listeners[type] = this.listeners[type] || []).push(listener); }
  click() { (this.listeners.click || []).forEach((listener) => listener({ target: this, preventDefault() {} })); }
  getBoundingClientRect() { return { top: 0, bottom: 0 }; }
  showModal() { this.attrs.open = ''; }
}
for (const name of ['alt', 'content', 'href', 'lang', 'src']) {
  Object.defineProperty(Element.prototype, name, {
    get() { return this.attrs[name] || ''; },
    set(value) { this.attrs[name] = value; }
  });
}

function parse(source) {
  const top = new Element('document');
  let open = top, at = 0;
  for (const hit of source.matchAll(TOKEN)) {
    const [all, script, scriptAttrs, code, closed, tag, attrs, alone] = hit;
    assert.equal(hit.index, at, `the reader stops at: ${source.slice(at, at + 80)}`);
    at += all.length;
    if (script) open.add(new Element(script, scriptAttrs)).add(code);
    else if (closed) {
      assert.equal(closed, open.tag, `</${closed}> closes a <${open.tag}>: ${source.slice(at - 120, at)}`);
      open = open.parent;
    } else if (tag) {
      const el = open.add(new Element(tag, attrs));
      if (!alone && !VOID.includes(tag)) open = el;
    } else if (!all.startsWith('<!')) open.add(all);
  }
  assert.equal(at, source.length, `the reader stops at: ${source.slice(at, at + 80)}`);
  assert.equal(open, top, `<${open.tag}> is never closed`);
  return top;
}

/* ---------- selectors ----------
   As many kinds as style.css needs to show and hide things. Any other kind stops the tests. */

const SIMPLE = /\*|[a-z][\w-]*|#[\w-]+|\.[\w-]+|\[[\w-]+(?:="[^"]*")?\]|::[\w-]+|:[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?/gi;
const STATES = {
  not: (el, list) => !matches(el, list),
  is: (el, list) => matches(el, list),
  has: (el, list) => el.elements.some((inner) => matches(inner, list)),
  empty: (el) => el.children.length === 0,
  'last-child': (el) => el.parent.children.filter((child) => child.tag).pop() === el,
  disabled: (el) => 'disabled' in el.attrs,
  hover: () => false, active: () => false, 'focus-visible': () => false
};
/* cuts "a, b" or "a b" in parts, but not inside brackets */
function split(text, sign) {
  const parts = [''];
  let depth = 0;
  for (const letter of text) {
    if ('([])'.includes(letter)) depth += '(['.includes(letter) ? 1 : -1;
    if (letter === sign && !depth) parts.push(''); else parts[parts.length - 1] += letter;
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}
function readSimple(part) {
  const name = part.slice(1);
  if (part === '*') return { weight: 0, fits: () => true };
  if (part[0] === '#') return { weight: 1e4, fits: (el) => el.attrs.id === name };
  if (part[0] === '.') return { weight: 100, fits: (el) => el.hasClass(name) };
  if (part[0] === '[') {
    const [, attribute, value] = part.match(/^\[([\w-]+)(?:="(.*)")?\]$/);
    return { weight: 100, fits: (el) => attribute in el.attrs && (value === undefined || el.attrs[attribute] === value) };
  }
  if (part.startsWith('::')) return { weight: 1, fits: () => false };      /* something style.css adds, not the element */
  if (part[0] === ':') {
    const [, state, list] = part.match(/^:([\w-]+)(?:\((.*)\))?$/);
    assert.ok(STATES[state], `the reader does not know :${state}`);
    return { weight: list ? Math.max(...compile(list).map((one) => one.weight)) : 100, fits: (el) => STATES[state](el, list) };
  }
  return { weight: 1, fits: (el) => el.tag === part };
}
const compiled = new Map();
function compile(list) {
  if (!compiled.has(list)) {
    compiled.set(list, split(list, ',').map(function (selector) {
      const steps = split(selector, ' ').map(function (step) {
        if (step === '>') return step;
        const parts = step.match(SIMPLE) || [];
        assert.equal(parts.join(''), step, `the reader does not know the selector ${step}`);
        return parts.map(readSimple);
      });
      return { steps, weight: steps.flat().reduce((sum, part) => sum + (part.weight || 0), 0) };
    }));
  }
  return compiled.get(list);
}
function reaches(el, steps, last) {
  if (!steps[last].every((part) => part.fits(el))) return false;
  if (!last) return true;
  if (steps[last - 1] === '>') return !!el.parent && reaches(el.parent, steps, last - 2);
  for (let up = el.parent; up; up = up.parent) if (reaches(up, steps, last - 1)) return true;
  return false;
}
const matches = (el, list) => compile(list).some(({ steps }) => reaches(el, steps, steps.length - 1));

/* ---------- what is on screen ----------
   The rules of style.css for display, visibility and opacity, strongest first. */

let rules = null;
function readRules(source, media, found) {
  const comesBack = [...source.matchAll(/@keyframes ([\w-]+) \{ to \{ visibility: visible; \} \}/g)].map((hit) => hit[1]);
  let at = 0;
  for (const hit of source.matchAll(/\s*([^{}]+?)\s*\{((?:[^{}]|\{[^{}]*\})*)\}\s*/g)) {
    assert.equal(hit.index, at, `the reader stops at: ${source.slice(at, at + 80)}`);
    at += hit[0].length;
    const [, head, body] = hit;
    if (/^@(keyframes|font-face|property)\b/.test(head)) continue;
    if (head.startsWith('@')) {
      assert.ok(head.startsWith('@media ') && !media, `the reader does not know ${head}`);
      readRules(body, head.slice(7), found);
      continue;
    }
    for (const [, name, value, important] of body.matchAll(/(?:^|;)\s*(display|visibility|opacity):\s*([^;!]+?)\s*(!important)?\s*(?=;|$)/g)) {
      /* hidden, with an animation that shows it again: a visitor gets to see it */
      const back = name === 'visibility' && comesBack.some((animation) => new RegExp(`animation: ${animation} [^;]*forwards`).test(body));
      for (const selector of split(head.replace(/\s+/g, ' '), ',')) {
        found[name].unshift({ selector, media, value: back ? 'visible' : value, strength: compile(selector)[0].weight + (important ? 1e6 : 0) });
      }
    }
  }
  assert.equal(at, source.length, `the reader stops at: ${source.slice(at, at + 80)}`);
  return found;
}
function allRules() {
  if (rules) return rules;
  const found = readRules(read('assets/css/style.css').replace(/\/\*[\s\S]*?\*\//g, ''), '', { display: [], visibility: [], opacity: [] });
  for (const list of Object.values(found)) list.sort((a, b) => b.strength - a.strength);        /* of two as strong, the later one stays in front */
  return (rules = found);
}

function applies(media, width, paper) {
  return !media || media.split(' and ').every(function (query) {
    if (query === 'print') return paper;
    if (query === '(hover: none)') return width < 800;
    if (query === '(prefers-reduced-motion: reduce)') return false;
    const [, end, side, size] = query.match(/^\((min|max)-(width|height): (\d+)px\)$/) || [];
    assert.ok(end, `the reader does not know @media ${query}`);
    const mine = side === 'width' ? width : 900;
    return end === 'min' ? mine >= size : mine <= size;
  });
}
/* Tells of any element whether a visitor sees it, on a screen `width` px wide or on paper. */
function look(width, paper = false) {
  const now = {}, known = new Map();
  for (const [name, list] of Object.entries(allRules())) now[name] = list.filter((rule) => applies(rule.media, width, paper));
  const value = (el, name) => (now[name].find((rule) => matches(el, rule.selector)) || {}).value;
  function state(el) {                         /* "gone" with everything in it, or only "hidden" */
    if (!el.parent) return 'shown';
    if (known.has(el)) return known.get(el);
    let found = state(el.parent);
    if (found !== 'gone') {
      const display = value(el, 'display') || (matches(el, '[hidden], dialog:not([open]), head') ? 'none' : '');
      const visibility = value(el, 'visibility');
      if (display === 'none' || value(el, 'opacity') === '0') found = 'gone';
      else if (visibility) found = visibility === 'hidden' ? 'hidden' : 'shown';
    }
    known.set(el, found);
    return found;
  }
  return (el) => state(el) === 'shown';
}
const SCREENS = [320, 375, 480, 768, 1000, 1440];          /* one between any two breakpoints of style.css */

/* ---------- the page at work ----------
   index.html with its head script, i18n.js and main.js running, in a browser set to `language`. */
function openPage(language = 'en-GB') {
  const page = parse(html), events = [];
  const window = {
    document: page, navigator: { language }, innerWidth: 1440, innerHeight: 900, scrollY: 0,
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {}, setTimeout() {}, clearTimeout() {},
    CustomEvent: class { constructor(type) { this.type = type; } }
  };
  window.window = window;
  Object.defineProperties(page, {
    documentElement: { value: page.querySelector('html') },
    title: { get: () => page.querySelector('title').textContent, set: (text) => { page.querySelector('title').textContent = text; } },
    dispatchEvent: { value: (event) => events.push(event.type) },
    createElement: { value: (tag) => new Element(tag) }
  });
  vm.createContext(window);
  for (const script of page.querySelectorAll('head script')) if (!script.attrs.type) vm.runInContext(script.textContent, window);
  for (const name of ['i18n', 'main']) vm.runInContext(read(`assets/js/${name}.js`), window);
  return { page, events };
}

/* ---------- the page as it is in the file ---------- */

const page = parse(html);
const all = (query) => page.querySelectorAll(query);
const dictionary = {};
vm.runInNewContext(read('assets/js/i18n.js'), { window: dictionary });
const MS = dictionary.I18N_MS;
const projects = all('#list .project').map(function (li) {
  const rows = li.querySelectorAll('dl > div').map((row) => ({ dt: row.querySelector('dt').textContent, dd: row.querySelector('dd').textContent }));
  const [client, part, made] = rows.map(({ dd }) => dd), was = li.querySelector('.p-was s');
  return {
    li, rows, client, part, made, was: was && was.textContent,
    id: li.dataset.id, status: li.dataset.status, skills: li.dataset.skills.split(' ').filter(Boolean), shot: li.dataset.shot,
    title: li.querySelector('h4').textContent, does: li.querySelector('.p-does').textContent, links: li.querySelectorAll('a').map((a) => a.href)
  };
});
const names = (list) => list.map((p) => p.title);
const chips = all('#skill-chips .chip').map((chip) => chip.dataset.skill);

/* ---------- files ----------
   Windows finds a file whatever the case of its name; GitHub Pages does not. */

const folders = new Map();
function exists(file) {
  return file.split('/').every(function (name, i, parts) {
    const folder = path.join(root, ...parts.slice(0, i));
    if (!folders.has(folder)) folders.set(folder, fs.existsSync(folder) && fs.statSync(folder).isDirectory() ? fs.readdirSync(folder) : []);
    return folders.get(folder).includes(name);
  });
}
/* width and height of a JPEG or WebP picture, from the file itself */
function sizeOf(file) {
  const data = fs.readFileSync(path.join(root, file));
  if (data.readUInt16BE(0) === 0xffd8) {
    for (let at = 2; at < data.length; at += 2 + data.readUInt16BE(at + 2)) {
      const mark = data[at + 1];
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return [data.readUInt16BE(at + 7), data.readUInt16BE(at + 5)];
    }
  }
  const kind = data.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1];
  if (kind === 'VP8L') return [(data.readUInt32LE(21) & 0x3fff) + 1, ((data.readUInt32LE(21) >> 14) & 0x3fff) + 1];
  if (kind === 'VP8 ') return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
  throw new Error(`${file} is neither a JPEG nor a WebP picture`);
}
const withoutQuery = (address) => address.replace(/[?#].*$/, '');
const short = (address) => address.replace(/^https:\/\/|\/$/g, '');

/* ================= words ================= */

const MARKS = { 'data-i18n': (el) => el.innerHTML, 'data-i18n-aria': (el) => el.attrs['aria-label'], 'data-i18n-alt': (el) => el.alt };
const wordsOf = (from) => Object.entries(MARKS).flatMap(([mark, text]) => from.querySelectorAll(`[${mark}]`).map((el) => ({ mark, key: el.attrs[mark], text: text(el) })));
const marked = wordsOf(page);
const ENGLISH = /\b(a|an|and|are|at|by|for|from|his|in|is|it|of|or|the|this|to|with)\b/i;           /* words that no name has, and no Malay sentence */

test('every marked text has a Malay version with the same tags in it', () => {
  assert.ok(marked.length > 250);
  const tags = (markup) => (markup.match(/<[^>]+>/g) || []).sort();
  for (const { mark, key, text } of marked) {
    assert.ok(MS[key], `${mark}="${key}" has no Malay text`);
    assert.ok(text, `${mark}="${key}" has no English text`);
    if (mark === 'data-i18n') assert.deepEqual(tags(MS[key]), tags(text), key);
  }
});

test('every Malay text is used, and none is written twice', () => {
  const used = new Set(marked.map(({ key }) => key));
  const scripts = SCRIPTS.filter((name) => name !== 'i18n' && name !== 'gsap').map((name) => read(`assets/js/${name}.js`)).join('\n');
  for (const key of Object.keys(MS)) assert.ok(used.has(key) || scripts.includes(`"${key}"`), `nothing shows "${key}"`);
  assert.deepEqual([...read('assets/js/i18n.js').matchAll(/^ {2}"([^"]+)":/gm)].map((hit) => hit[1]), Object.keys(MS));
});

test('no Malay text is still an English sentence', () => {
  assert.deepEqual(Object.entries(MS).filter(([, text]) => ENGLISH.test(text.replace(/<[^>]+>/g, ' '))), []);
});

test('the language button turns every marked text Malay, and back into the English it was', () => {
  const { page: open, events } = openPage();
  const button = open.getElementById('lang-toggle'), description = open.querySelector('meta[name="description"]');
  const now = () => [open.documentElement.lang, open.title, description.content, ...wordsOf(open).map(({ text }) => text)];
  const plain = (markup) => decode(markup.replace(/<br>/g, ' ').replace(/<[^>]+>/g, ''));
  const english = now();

  button.click();
  assert.deepEqual(now(), ['ms', MS['meta.title'], MS['meta.desc'], ...marked.map(({ mark, key }) => (mark === 'data-i18n' ? MS[key] : plain(MS[key])))]);
  assert.ok(events.includes('site:lang'), 'the shelf, the demos and AIMeer hear of it');

  button.click();
  assert.equal(english[0], 'en');
  assert.deepEqual(now(), english);
});

test('a browser set to Malay gets the Malay page at once', () => {
  const { page: open } = openPage('ms-MY');
  assert.equal(open.documentElement.lang, 'ms');
  assert.equal(open.title, MS['meta.title']);
  assert.equal(open.getElementById('h1').innerHTML, MS['hero.h1']);
});

test('text without a mark is a name, not a sentence that stays English on the Malay page', () => {
  const found = [];
  for (const el of all('body > header, body > main, body > footer, body > dialog').flatMap((part) => part.elements)) {
    if (!el.closest('[data-i18n]')) found.push(...el.children.filter((child) => !child.tag && ENGLISH.test(child)));
    if (!('data-i18n-aria' in el.attrs) && ENGLISH.test(el.attrs['aria-label'] || '')) found.push(el.attrs['aria-label']);
    if (!('data-i18n-alt' in el.attrs) && ENGLISH.test(el.alt)) found.push(el.alt);
  }
  assert.deepEqual(found, []);
});

test('the number of projects is right wherever the site says it', () => {
  for (const file of ['index.html', 'assets/js/i18n.js', 'assets/js/chatbot.js', 'assets/data/aimeer-kb.txt']) {
    const said = [...read(file).matchAll(/\b(\d+) (?:of his )?(?:projects|projek)\b/g)].map((hit) => Number(hit[1]));
    assert.ok(said.length, `${file} no longer gives the number: take it out here`);
    assert.deepEqual(said.filter((number) => number !== projects.length), [], file);
  }
});

/* ================= projects ================= */

test('the shelf has a pack for every project in the list, and no others', () => {
  assert.ok(projects.length > 20);
  assert.deepEqual(projects.map((p) => p.id).sort(), Object.keys(SHELF.LOOKS).sort());
  for (const p of projects) {
    assert.equal(p.li.attrs.id, `p-${p.id}`, 'shop.js and every link to a project count on it');
    assert.ok(p.li.querySelector('.p-pack').textContent.trim(), `${p.title} has no words for its pack`);
  }
});

test('every project says who it is for, my part, what it was made with and its status, in that order', () => {
  for (const p of projects) {
    assert.deepEqual(p.rows.map(({ dt }) => dt), ['For', 'My part', 'Made with', 'Status'], p.title);
    for (const { dt, dd } of p.rows) assert.ok(dd.trim(), `${p.title}: ${dt} is empty`);
    assert.ok(p.does.trim(), p.title);
  }
});

test('every chip finds the projects that name its skill', () => {
  for (const chip of chips) assert.ok(projects.some((p) => p.skills.includes(chip)), `no project for ${chip}`);
  const WORDS = { dotnet: /\.NET|C#/, react: /React/, python: /Python|FastAPI/, flutter: /Flutter/, azure: /Azure/, android: /Android/ };
  for (const [chip, word] of Object.entries(WORDS)) {
    assert.ok(chips.includes(chip), `there is no chip for ${chip}`);
    const naming = projects.filter((p) => word.test(p.made) || (chip === 'android' && word.test(p.does)));
    assert.deepEqual(names(projects.filter((p) => p.skills.includes(chip))), names(naming), chip);
  }
});

test('every skill a project is marked with has a chip', () => {
  for (const p of projects) for (const skill of p.skills) assert.ok(chips.includes(skill), `${p.title}: ${skill}`);
});

test('a status reads the same on the label, in the list and on an unpacked carton', () => {
  const statusOf = (el) => el.attrs['data-i18n'].replace('s.', '');
  for (const p of projects) assert.equal(statusOf(p.li.querySelector('dd > span')), p.status, p.title);
  const cartons = all('.carton');
  assert.ok(cartons.length);
  for (const carton of cartons) {
    const p = projects.find((one) => `case-${one.id}` === carton.attrs.id);
    assert.ok(p, `${carton.attrs.id} is not a project`);
    assert.equal(statusOf(carton.querySelector('.state b')), p.status, `${p.title}, unpacked`);
    assert.deepEqual(carton.querySelectorAll('a').map((a) => a.href).sort(), [...p.links].sort(), `${p.title}, unpacked: its links`);
  }
});

/* ================= links ================= */

const hosts = all('a[href]').filter((a) => a.href.startsWith('http')).map((a) => new URL(a.href).hostname);
const linksTo = (domain) => hosts.filter((host) => host === domain || host.endsWith(`.${domain}`));

test('a live project links to its address, and no other project has a link', () => {
  for (const p of projects) {
    if (p.status !== 'live') { assert.deepEqual(p.links, [], `${p.title} is ${p.status}`); continue; }
    assert.ok(p.links.length, `${p.title} is live and has no link`);
    for (const href of p.links) assert.equal(new URL(href).protocol, 'https:', `${p.title}: ${href}`);
  }
});

test('Kastam eCAF says in both languages that there is no public link', () => {
  const ecaf = projects.find((p) => p.id === 'ecaf');
  assert.equal(ecaf.status, 'private');
  assert.match(ecaf.does, /there is no public link/);
  assert.match(MS['p.ecaf.d'], /tiada pautan awam/);
});

test('a retired project shows its old address struck through, and nothing links there', () => {
  const old = projects.filter((p) => p.status === 'retired' && p.was);
  assert.ok(old.length >= 4);
  for (const p of old) assert.deepEqual(linksTo(p.was), [], p.title);
  for (const p of projects) if (p.status !== 'retired') assert.equal(p.li.querySelector('.p-was'), null, `${p.title} is ${p.status}`);
  assert.ok(linksTo('retailaim.com').length, 'the check above finds a link where there is one');
});

test('no project links to nettsys.com', () => {
  assert.ok(hosts.length > 10);
  assert.deepEqual(linksTo('nettsys.com'), []);
});

test('every id is used once, and every link and label inside the page finds its target', () => {
  const ids = all('[id]').map((el) => el.attrs.id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
  ids.push(...[...read('assets/js/shop.js').matchAll(/\.id = "([\w-]+)"/g)].map((hit) => hit[1]));       /* the heading of a pack that is taken down */
  for (const name of ['href', 'for', 'aria-controls', 'aria-labelledby', 'aria-describedby']) {
    for (const el of all(`[${name}]`)) {
      const value = el.attrs[name];
      if (name === 'href' && !/^#./.test(value)) continue;
      for (const id of value.replace('#', '').split(' ')) assert.ok(ids.includes(id), `${name}="${value}" leads nowhere`);
    }
  }
});

test('the résumé buttons lead to the PDF', () => {
  const files = [...new Set(all('[data-i18n="nav.resume"], [data-i18n="hero.resume"]').map((a) => a.href))];
  assert.equal(files.length, 1, 'both give the same file');
  assert.ok(exists(files[0]), files[0]);
  assert.equal(fs.readFileSync(path.join(root, files[0])).toString('latin1', 0, 5), '%PDF-');
});

/* ================= pictures and files ================= */

test('every picture is there, in the size or shape the page keeps free for it', () => {
  const shots = projects.filter((p) => p.shot).map((p) => p.shot.split(' '));
  assert.ok(shots.length > 10);
  for (const [name, ...size] of shots) {
    const file = `assets/img/projects/${name}`;
    assert.ok(exists(file), `${file} is missing`);
    assert.deepEqual(size.map(Number), sizeOf(file), file);
  }
  for (const { src, attrs } of all('img')) {
    assert.ok(exists(src), `${src} is missing`);
    const [width, height] = sizeOf(src);
    assert.ok(Math.abs(attrs.width / attrs.height - width / height) < .01, `${src} is ${width} by ${height}, not ${attrs.width} by ${attrs.height}`);
  }
});

test('the pictures for shared links and for search engines are there', () => {
  const home = page.querySelector('link[rel="canonical"]').href;
  const files = html.split(home).map((rest) => rest.match(/^[^"]*/)[0]).slice(1).filter(Boolean);
  assert.ok(files.length > 1);
  for (const file of files) assert.ok(exists(file), `${file} is missing`);
  const share = (end) => page.querySelector(`meta[property="og:image${end}"]`).content;
  assert.deepEqual([share(':width'), share(':height')].map(Number), sizeOf(share('').slice(home.length)));
});

test('every file the page, the stylesheet and the scripts name is there', () => {
  const named = all('[src], [href]').map((el) => el.src || el.href).filter((address) => !/^(https?:|mailto:|#)/.test(address)).map(withoutQuery);
  const find = (source, pattern, folder) => { for (const [, name] of source.matchAll(pattern)) named.push(path.posix.join(folder, name)); };
  find(read('assets/css/style.css'), /url\((?!"?data:)"?([^")]+)/g, 'assets/css');
  for (const script of [...SCRIPTS.filter((name) => name !== 'gsap'), 'shelf-3d', 'aimeer-local-worker']) {
    const source = read(`assets/js/${script}.js`);
    find(source, /["'`](assets\/[\w./-]+\.\w+)["'`]/g, '');
    find(source, /["'`](\.\.?\/[\w./-]+\.\w+)["'`]/g, 'assets/js');
    find(source, /scriptUrl\("([\w-]+\.js)"/g, 'assets/js');
    find(source, /wasmBase \+ "([\w.-]+)"/g, 'assets/vendor/transformers');
  }
  for (const file of ['assets/css/style.css', 'assets/fonts/archivo-latin.woff2', 'assets/js/shelf-3d.js', 'assets/data/aimeer-kb.txt', 'assets/data/aimeer-profile.json',
    'assets/js/aimeer-local-worker.js', 'assets/vendor/transformers/transformers.min.js', 'assets/vendor/transformers/ort-wasm-simd-threaded.asyncify.wasm',
    'assets/vendor/pdfjs/pdf.min.mjs', 'assets/vendor/pdfjs/pdf.worker.min.mjs', 'assets/vendor/jszip/jszip.min.js']) {
    assert.ok(named.includes(file), `the site uses ${file}, but this test no longer finds where`);
  }
  assert.deepEqual([...new Set(named)].filter((file) => !exists(file)), []);
});

test('every certificate opens with all of its pages', () => {
  const { page: open } = openPage();
  const viewer = open.getElementById('cert-modal'), certificates = open.querySelectorAll('[data-cert]');
  assert.ok(certificates.length >= 4);
  for (const link of certificates) {
    delete viewer.attrs.open;
    link.click();
    assert.ok('open' in viewer.attrs, link.textContent);
    assert.ok(open.getElementById('cert-modal-title').textContent.trim(), link.textContent);
    assert.equal(open.getElementById('cert-modal-download').href, link.href);
    const pages = viewer.querySelectorAll('.cert-modal-body img').map((img) => img.src);
    assert.ok(pages.length, link.textContent);
    for (const file of pages) assert.ok(exists(file), `${file} is missing`);
    assert.ok(!exists(pages[0].replace('-1.jpg', `-${pages.length + 1}.jpg`)), `${link.textContent}: page ${pages.length + 1} is never shown`);
  }
});

test('every logo on a pack is in the folder, and every logo in the folder is on a pack', () => {
  const used = [...new Set(Object.values(SHELF.LOOKS).map((look) => look.logo).filter(Boolean))].map((name) => `${name}.webp`)
    .concat('sirim.webp');   // on the unpacked Check Your Label carton, not on a pack
  assert.deepEqual(used.sort(), fs.readdirSync(path.join(root, 'assets/img/logos')).sort());
});

/* ================= scripts ================= */

const scripts = all('script[src]');

test('the scripts load in their order, and none holds up the page', () => {
  assert.deepEqual(scripts.map((script) => path.posix.basename(withoutQuery(script.src)).replace(/(\.min)?\.js$/, '')), SCRIPTS);
  for (const { attrs } of scripts) assert.ok('defer' in attrs && !('async' in attrs), attrs.src);
});

test('the stylesheet and every script of ours carry one and the same version', () => {
  const [vendored, ours] = [true, false].map((wanted) => [...all('link[rel="stylesheet"]').map((el) => el.href), ...scripts.map((el) => el.src)]
    .filter((file) => file.startsWith('assets/vendor/') === wanted));
  assert.equal(ours.length, SCRIPTS.length);   /* the stylesheet, and every script but GSAP */
  assert.match(ours[0], /\?v=[\w-]+$/);
  assert.deepEqual([...new Set(ours.map((file) => file.replace(withoutQuery(file), '')))], [ours[0].replace(withoutQuery(ours[0]), '')]);
  assert.deepEqual(vendored, ['assets/vendor/gsap/gsap.min.js'], 'vendored files are pinned by their path');
});

test('the 3D shelf finds three.js through the import map', () => {
  const map = page.querySelector('script[type="importmap"]'), { imports } = JSON.parse(map.textContent);
  assert.ok(html.indexOf('type="importmap"') < html.search(/<script [^>]*src=/), 'the map has to come before the first script file');
  assert.ok(!map.textContent.includes('?'), 'under a second address the browser would load a second three.js');
  const seen = [];                             /* every module the 3D shelf brings in, one after the other */
  const find = (name, folder) => {
    if (name.startsWith('.')) return path.posix.join(folder, name);
    const key = Object.keys(imports).find((one) => one === name || (one.endsWith('/') && name.startsWith(one)));
    assert.ok(key, `"${name}" is not in the import map`);
    return path.posix.normalize(imports[key] + name.slice(key.length));
  };
  (function follow(file) {
    if (seen.includes(file)) return;
    assert.ok(exists(file), `${file} is missing`);
    seen.push(file);
    for (const [, name] of read(file).matchAll(/(?:^|[;}])(?:import|export)\b[^"';()]*?from\s*["']([^"']+)["']/gm)) follow(find(name, path.posix.dirname(file)));
  })('assets/js/shelf-3d.js');
  assert.deepEqual(seen, ['assets/js/shelf-3d.js', 'assets/vendor/three/three.module.min.js', 'assets/vendor/three/three.core.min.js', 'assets/vendor/three/addons/RoundedBoxGeometry.js']);
});

test('the vendor README lists every vendored file, and only files that are there', () => {
  const listed = [];
  for (const [, file, other] of read('assets/vendor/README.md').matchAll(/^- `([\w-]+\/[^`]+)`(?: and `(\.\w+)`)?/gm)) {
    listed.push(file);
    if (other) listed.push(file.replace(/\.\w+$/, other));
  }
  const folder = path.join(root, 'assets/vendor');
  const there = fs.readdirSync(folder, { recursive: true }).map((name) => name.replace(/\\/g, '/'))
    .filter((name) => name !== 'README.md' && fs.statSync(path.join(folder, name)).isFile());
  assert.deepEqual(listed.sort(), there.sort());
});

/* ================= without JavaScript, or without all of it ================= */

/* the page with these state classes on <html> */
function pageWith(classes, lang = 'en') {
  const open = parse(html), top = open.querySelector('html');
  top.setAttribute('class', classes);
  top.setAttribute('data-lang', lang);
  return open;
}

test('without JavaScript every project and every other word of the page is on screen', () => {
  assert.equal(page.querySelector('html').attrs.class, 'no-js');
  const useless = 'button, .js-only, [hidden], .paper-report, [aria-hidden]';      /* controls, words for packs, an empty report, decoration */
  const written = all('#nav, .tools, main, footer').flatMap((part) => part.elements).filter((el) => !el.closest(useless) && el.children.some((child) => !child.tag && child.trim()));
  assert.ok(written.length > 400);
  for (const width of SCREENS) {
    const sees = look(width);
    for (const p of projects) assert.ok(sees(p.li), `${p.title} at ${width}px`);
    for (const el of written) assert.ok(sees(el), `"${el.textContent}" at ${width}px`);
  }
});

test('without JavaScript no button or field is shown that would do nothing', () => {
  const controls = all('button, input, textarea, select, [role="button"], [role="switch"]');
  assert.ok(controls.length > 30);
  for (const width of SCREENS) assert.deepEqual(controls.filter(look(width)).map((el) => el.outerHTML.slice(0, 90)), [], `at ${width}px`);
});

test('the list of projects gives way only to a shelf that works, and comes back when asked for', () => {
  const shown = (open, ...how) => open.querySelectorAll('#list .project').filter(look(...how)).length;
  for (const width of SCREENS) {
    for (const classes of ['js', 'js ready', 'js ready deep']) assert.equal(shown(pageWith(classes), width), projects.length, `"${classes}" at ${width}px`);
    const open = pageWith('js ready shop deep');
    assert.equal(shown(open, width), 0, `beside the shelf at ${width}px`);
    assert.equal(shown(open, width, true), projects.length, `on paper at ${width}px`);
    open.getElementById('list').classList.add('open');
    assert.equal(shown(open, width), projects.length, `asked for at ${width}px`);
  }
});

test('the browser bar takes the colour of the wall, in the light and in the dark', () => {
  const { page: open } = openPage();
  const bar = open.querySelector('meta[name="theme-color"]');
  const [light, dark] = [...read('assets/css/style.css').matchAll(/--wall: (#\w{6});/g)].map((hit) => hit[1]);
  assert.equal(page.querySelector('meta[name="theme-color"]').content, light, 'before a script runs');
  assert.deepEqual([open.documentElement.dataset.theme, bar.content], ['light', light]);
  open.getElementById('theme-toggle').click();
  assert.deepEqual([open.documentElement.dataset.theme, bar.content], ['dark', dark]);
});

test('headings and Malay words wait for main.js, but not for ever', () => {
  for (const lang of ['en', 'ms']) {
    const open = pageWith('js', lang), sees = look(1440);
    for (const el of [open.querySelector('body'), open.getElementById('h1'), open.getElementById('years-h')]) assert.ok(sees(el), `<${el.tag}>, ${lang}`);
  }
});

/* ================= the facts AIMeer and the job matcher are given ================= */

const section = (head) => {
  const lines = kb.split('\n'), from = lines.indexOf(head) + 1;
  assert.ok(from, `the knowledge file has no "${head}"`);
  return lines.slice(from, lines.indexOf('', from));
};
/* in the knowledge file a title can have its owner in front: "SIRIM Check Your Label" */
const called = (name) => projects.find((p) => name === p.title || name.endsWith(` ${p.title}`)) || { title: `${name}?` };

test('the knowledge file gives the same facts about every project as the page', () => {
  const FORM = /^- (.+?) — (.+?) For: (.+?)\. His part: (.+?)\. Made with: (.+?)\.(?: Status: ([a-z ,]+?)(?: \(([^)]+)\)|, used to be at ([\w.-]+))?\.)?(?: |$)/;
  const told = section('Projects on this page, newest employer first:').map((line) => {
    assert.match(line, FORM);
    return line.match(FORM).slice(1);
  });
  assert.deepEqual(told.map(([name]) => called(name).title), names(projects));
  const same = (text) => text.trim().toLowerCase();
  told.forEach(([, does, client, part, made, status, address, was], i) => {
    const p = projects[i];
    if (!/\b(I|my)\b/i.test(p.does)) assert.equal(does, p.does);           /* "my first" on the page is "his first" there */
    assert.deepEqual([client, part, made].map(same), [p.client, p.part, p.made].map(same), p.title);
    assert.equal(status, p.status === 'study' ? undefined : same(p.li.querySelector('dd > span').textContent), p.title);
    assert.equal(address, p.links.map(short).join(', ') || undefined, p.title);
    assert.equal(was, p.was || undefined, p.title);
  });
});

test('the indexes in the knowledge file list exactly the projects the page has for them', () => {
  const LISTS = {
    'with computer vision': 'vision', 'made with .NET': 'dotnet', 'made with React': 'react', 'made with TypeScript': 'typescript', 'made with Python': 'python', 'made with Flutter': 'flutter',
    'with an Android app': 'android', 'made with Azure': 'azure', 'that take or make payments': 'payments', 'for government agencies and ports': 'government',
    'live and public': 'live', 'live but private': 'private', 'in development': 'dev', retired: 'retired'
  };
  assert.deepEqual(chips.filter((chip) => !Object.values(LISTS).includes(chip)), [], 'chips without an index');
  const index = section('Index of projects:').map((line) => line.match(/^- Projects ([^:]+): (.+)\.$/).slice(1));
  assert.deepEqual(index.map(([head]) => head).sort(), Object.keys(LISTS).sort());
  for (const [head, list] of index) {
    const theirs = projects.filter((p) => p.skills.includes(LISTS[head]) || p.status === LISTS[head]);
    assert.deepEqual(list.split('; ').map((name) => called(name).title), names(theirs), `Projects ${head}`);
  }
});

test('the job matcher takes its proof from projects that are on the page', () => {
  const { skills } = JSON.parse(read('assets/data/aimeer-profile.json'));
  const proof = skills.flatMap((skill) => skill.evidence.flatMap((entry) => SHELF.mentions(entry).map((id) => ({ skill: skill.name, entry, id }))));
  assert.ok(proof.length > 80);
  for (const { skill, entry, id } of proof) assert.ok(projects.some((p) => p.id === id), `${skill}: "${entry}" is not on the page`);
});

test('AIMeer gives the address of every project that is open to the public, in both languages', () => {
  const open = projects.flatMap((p) => p.links).map(short).filter((address) => !/^(apps\.apple|play\.google)\.com/.test(address));       /* it names the two stores in words */
  const said = [...read('assets/js/chatbot.js').matchAll(/\(((?:[\w-]+\.)+(?:com|my))\)/g)].map((hit) => hit[1]);
  assert.deepEqual(said.sort(), [...open, ...open].sort());
});

test('the résumé and the project registry give the same addresses as the page', () => {
  const live = projects.flatMap((p) => p.links).map(short), old = projects.map((p) => p.was).filter(Boolean);
  const resume = [...read('docs/resume-source/resume.html').matchAll(/href="(https:[^"]+)"/g)].map((hit) => short(hit[1]))
    .filter((address) => !/^(ameeradhwa92\.github\.io|github\.com|www\.linkedin\.com)\b/.test(address));
  assert.ok(resume.length);
  for (const address of resume) assert.ok(live.includes(address), `the résumé links to ${address}`);
  for (const address of live) assert.ok(resume.includes(address), `the résumé leaves out ${address}`);
  const registry = read('docs/superpowers/specs/2026-07-24-portfolio-site-design.md').split('\n').filter((line) => line.startsWith('| '));
  const listed = (address, status) => registry.some((row) => row.includes(address) && row.split('|')[4].trim().startsWith(status));
  for (const address of live) assert.ok(listed(address, 'Live'), `${address} is not live in the registry`);
  for (const address of old) assert.ok(listed(`formerly ${address} `, 'Retired'), `${address} is not retired in the registry`);
});
