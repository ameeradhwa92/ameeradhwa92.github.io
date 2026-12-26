const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const i18n = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'i18n.js'), 'utf8');
const chatbot = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'chatbot.js'), 'utf8');
const jdExtractor = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'jd-extractor.js'), 'utf8');
const jdMatcher = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'jd-matcher.js'), 'utf8');
const jdReasoning = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'jd-reasoning.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'assets', 'css', 'style.css'), 'utf8');
const PUBLISHED_PROFILE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'data', 'aimeer-profile.json'), 'utf8'));
const SHELF = require(path.join(__dirname, '..', 'assets', 'js', 'shelf-core.js'));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/* A stand-in for a DOM node. What it holds is its childNodes, strings and elements in order;
   textContent, children, className and classList are all read from one place, so they agree the way
   they do in a browser. Writing HTML throws: a reply or a posting can carry markup, and all of it
   has to arrive as text. */
function createElement(tagName = 'div', page = {}) {
  const listeners = new Map();
  const classes = new Set();
  const element = {
    tagName: String(tagName || 'div').toUpperCase(),
    hidden: false,
    childNodes: [],
    parentNode: null,
    disabled: false,
    value: '',
    files: null,
    scrolledTo: 0,
    rect: { top: 0, bottom: 0 },
    style: { setProperty() {}, removeProperty() {} },
    attributes: new Map(),
    classList: {
      add(...names) { names.forEach((name) => classes.add(name)); },
      remove(...names) { names.forEach((name) => classes.delete(name)); },
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); }
    },
    setAttribute(name, value) { this.attributes.set(name, String(value)); },
    getAttribute(name) { return this.attributes.get(name) || null; },
    addEventListener(type, listener) { listeners.set(type, listener); },
    dispatch(type, target = this, extra = {}) { const listener = listeners.get(type); if (listener) listener({ key: type, target, preventDefault() {}, ...extra }); },
    closest(selector) { return selector === 'button' ? this : null; },
    querySelector(selector) { return findByClass(this, selector.replace(/^\./, ''))[0] || null; },
    append(...nodes) {
      nodes.forEach((node) => {
        const isElement = node !== null && typeof node === 'object';
        if (isElement) { node.remove(); node.parentNode = this; }
        this.childNodes.push(isElement ? node : String(node));
      });
    },
    appendChild(child) { this.append(child); return child; },
    replaceChildren(...nodes) {
      this.children.forEach((child) => { child.parentNode = null; });
      this.childNodes = [];
      this.append(...nodes);
    },
    remove() {
      if (!this.parentNode) return;
      this.parentNode.childNodes = this.parentNode.childNodes.filter((child) => child !== this);
      this.parentNode = null;
    },
    click() { this.dispatch('click'); },
    focus() { page.activeElement = this; },
    scrollIntoView() { this.scrolledTo += 1; },
    getBoundingClientRect() { return this.rect; }
  };
  Object.defineProperties(element, {
    children: { get() { return this.childNodes.filter((child) => typeof child !== 'string'); } },
    className: {
      get() { return [...classes].join(' '); },
      set(value) { classes.clear(); String(value).split(/\s+/).filter(Boolean).forEach((name) => classes.add(name)); }
    },
    textContent: {
      get() { return this.childNodes.map((child) => (typeof child === 'string' ? child : child.textContent)).join(''); },
      set(value) { this.replaceChildren(...(value === '' || value == null ? [] : [value])); }
    },
    innerHTML: {
      get() { return ''; },
      set(value) {
        if (value !== '') throw new Error(`the chat must not write HTML: ${value}`);
        this.replaceChildren();
      }
    }
  });
  return element;
}

function makeTextResponse(text) {
  return {
    ok: true,
    text: () => Promise.resolve(text),
    json: () => Promise.resolve(JSON.parse(text))
  };
}

function makeJsonResponse(data) {
  return {
    ok: true,
    text: () => Promise.resolve(JSON.stringify(data)),
    json: () => Promise.resolve(clone(data))
  };
}

function findAll(node, predicate) {
  return node.children.flatMap((child) => (predicate(child) ? [child] : []).concat(findAll(child, predicate)));
}

function findByClass(node, name) {
  return findAll(node, (child) => child.classList.contains(name));
}

/* The words in a node as a reader meets them: one element apart from the next, a link inside its
   sentence. */
function collectText(node) {
  if (!node) return '';
  return node.childNodes
    .map((child) => (typeof child === 'string' ? child : child.tagName === 'A' ? child.textContent : ` ${collectText(child)} `))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/* The WhatsApp/email card of a match report is printed with the report, on the receipt. */
function jdHandoffCards(elements) {
  return findByClass(elements['chat-jd-result'], 'chat-jd-handoff');
}

/* Presses WhatsApp on the report's card and returns the message it opens with. */
async function sendReportToAmeer({ context, elements }) {
  let opened = '';
  context.window.open = (url) => { opened = url; };
  findByClass(jdHandoffCards(elements)[0], 'chat-handoff-wa')[0].dispatch('click');
  await flushAsync();
  assert.ok(opened, 'WhatsApp should open with a message');
  return decodeURIComponent(opened.split('text=')[1]);
}

/* One of the report's lists, found by its heading: the name of each requirement, the proof printed
   under it, the note and the links. Null when the report has no such list. */
function readList(elements, heading) {
  const textOf = (node, name) => findByClass(node, name).map((child) => child.textContent).join(' ');
  const section = findByClass(elements['chat-jd-result'], 'chat-jd-section')
    .find((node) => textOf(node, 'chat-jd-section-h') === heading);
  return section ? findByClass(section, 'chat-jd-match-item').map((item) => ({
    term: textOf(item, 'chat-jd-term'),
    where: textOf(item, 'chat-jd-where'),
    note: textOf(item, 'chat-jd-framing'),
    links: findAll(item, (node) => node.tagName === 'A')
  })) : null;
}

/* style.css as a flat list of rules: the @-block each one stands in, its selectors and its body. */
function cssRules() {
  const rules = [];
  const blocks = [];
  let rest = css.replace(/\/\*[\s\S]*?\*\//g, '');
  while (rest.includes('}')) {
    const open = rest.indexOf('{');
    const close = rest.indexOf('}');
    if (open === -1 || close < open) { blocks.pop(); rest = rest.slice(close + 1); continue; }
    const prelude = rest.slice(0, open).split(';').pop().trim();
    if (/^@(?:media|supports|keyframes)/.test(prelude)) { blocks.push(prelude); rest = rest.slice(open + 1); continue; }
    rules.push({
      block: blocks.join(' '),
      selectors: (prelude.match(/(?:\((?:[^()]|\([^()]*\))*\)|[^,()])+/g) || []).map((selector) => selector.trim()),
      body: rest.slice(open + 1, close).trim()
    });
    rest = rest.slice(close + 1);
  }
  return rules;
}

function createChatContext(options = {}) {
  const page = { activeElement: null };
  const make = (tagName) => createElement(tagName, page);
  const elements = {};
  [
    'chat-launcher', 'chat-panel', 'chat-log', 'chat-form', 'chat-input', 'chat-chips',
    'chat-status', 'chat-jd-toggle', 'chat-jd-drop', 'chat-jd-panel', 'chat-jd-input',
    'chat-jd-file', 'chat-jd-file-trigger', 'chat-jd-file-name', 'chat-jd-analyze',
    'chat-jd-example', 'chat-jd-clear', 'chat-jd-disclaimer', 'chat-jd-status',
    'chat-jd-progress', 'chat-jd-result', 'match', 'receipt'
  ].forEach((id) => { elements[id] = make('div'); elements[id].id = id; });
  const statusText = make('span');
  statusText.className = 'chat-status-text';
  elements['chat-status'].append(statusText);
  const close = make('button');
  close.className = 'chat-close';
  elements['chat-panel'].append(close);
  elements['chat-panel'].hidden = true;
  const stored = new Map(Object.entries(options.storage || {}));
  const timers = [];

  const root = make('html');
  root.dataset = {};
  const observers = [];
  const document = {
    documentElement: root,
    readyState: 'complete',
    get activeElement() { return page.activeElement; },
    getElementById(id) { return elements[id] || null; },
    addEventListener() {},
    createElement: make,
    /* Absent by default, mirroring a page served without a ?v= cache-busting tag,
       which keeps every data-file URL byte-identical to its un-versioned form.
       Set currentScriptSrc to exercise the versioned path. */
    currentScript: options.currentScriptSrc ? { src: options.currentScriptSrc } : undefined
  };
  const window = {
    console: { warn() {} },
    innerHeight: 800,
    addEventListener() {}
  };
  if (options.cloudEndpoint !== undefined) window.AIMEER_CLOUD_ENDPOINT = options.cloudEndpoint;
  const context = {
    window,
    document,
    navigator: {},
    localStorage: {
      getItem(key) { return stored.get(key) || null; },
      setItem(key, value) { stored.set(key, String(value)); },
      removeItem(key) { stored.delete(key); }
    },
    MutationObserver: class {
      constructor(callback) { observers.push(callback); }
      observe() {}
    },
    setTimeout(fn, delay) {
      const id = timers.length + 1;
      timers.push({ id, fn, delay });
      return id;
    },
    clearTimeout() {},
    fetch(url, init) {
      return options.fetchImpl ? options.fetchImpl(url, init) : new Promise(() => {});
    },
    Promise
  };
  return {
    context,
    elements,
    stored,
    timers,
    statusText,
    setLanguage(language) {
      root.dataset.lang = language;
      observers.forEach((observer) => observer());
    }
  };
}

async function loadChat(context, options = {}) {
  vm.runInNewContext(options.source || chatbot, context);
  await new Promise(setImmediate);
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushAsync() {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
    await new Promise(setImmediate);
  }
}

const PROFILE_FIXTURE = {
  recruiterEvidence: [
    {
      id: 'ev-retailaim-plus',
      evidenceType: 'professional',
      claim: 'Production ASP.NET Core MVC delivery across Southeast Asia tenants.',
      technologies: ['ASP.NET Core MVC'],
      capabilities: ['ASP.NET Core MVC', 'Azure DevOps', 'CI/CD'],
      scope: ['multi-tenant web delivery'],
      sourceLabel: 'RetailAIM Plus project history'
    },
    {
      id: 'ev-azure-devops',
      evidenceType: 'professional',
      claim: 'Owns release pipelines and cloud delivery workflows.',
      technologies: ['Azure DevOps'],
      scope: ['cloud delivery'],
      sourceLabel: 'Azure DevOps release ownership',
      capabilities: ['Azure DevOps', 'Cloud delivery', 'Release automation']
    }
  ]
};

function buildDeterministicResult(overrides = {}) {
  return clone({
    score: 72,
    confidence: { label: 'medium', reasons: ['Published evidence covers core requirements.'] },
    categories: {
      coreTechnologies: { score: 24, weight: 30, active: true },
      professionalExperience: { score: 14, weight: 20, active: true },
      architectureDeliveryCloud: { score: 10, weight: 15, active: true },
      domainIntegrations: { score: 7, weight: 10, active: true },
      mobile: { score: 0, weight: 5, active: false },
      educationCoursework: { score: 7, weight: 10, active: true },
      languagesCommunication: { score: 10, weight: 10, active: true }
    },
    strongMatches: [
      {
        term: 'ASP.NET Core MVC',
        label: 'Published multi-tenant delivery evidence is present.',
        evidenceType: 'professional',
        evidence: ['RetailAIM Plus multi-tenant delivery']
      }
    ],
    partialMatches: [
      {
        term: 'Kubernetes',
        label: 'Adjacent cloud delivery evidence exists but no published production Kubernetes rollout is confirmed.',
        evidenceType: 'professional',
        evidence: ['Azure DevOps release ownership']
      }
    ],
    gaps: [
      {
        term: 'Salesforce Marketing Cloud',
        label: 'No published implementation evidence is available.',
        evidenceType: 'gap',
        evidence: []
      }
    ],
    unverified: [
      {
        term: 'Public speaking at conferences',
        label: 'Published profile does not verify this requirement.',
        evidenceType: 'unverified',
        evidence: []
      }
    ],
    interviewTopics: [
      {
        term: 'Kubernetes',
        prompt: 'Ask for concrete production rollout examples and hands-on depth.'
      }
    ],
    requirements: [
      {
        id: 'req-aspnet-core',
        term: 'ASP.NET Core MVC',
        category: 'coreTechnologies',
        strength: 'required',
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['ev-retailaim-plus']
      },
      {
        id: 'req-kubernetes',
        term: 'Kubernetes',
        category: 'architectureDeliveryCloud',
        strength: 'required',
        classification: 'partial',
        evidenceRefs: ['ev-azure-devops']
      }
    ],
    ...overrides
  });
}

/* The strict JSON the Worker's jd-scoring mode is expected to relay back: jd-reasoning's
   per-requirement shape plus the AI-led `overall` block that validateModelOutput now
   requires. Matches PROFILE_FIXTURE's evidence ids and buildDeterministicResult's
   requirement ids so the real JDReasoning validate/merge path accepts it. */
function buildScoringModelOutput(overrides = {}) {
  return JSON.stringify(Object.assign({
    narrative: 'Calibrated fit improves when adjacent cloud delivery is counted, but Kubernetes remains a verification topic.',
    requirements: [
      {
        requirementId: 'req-aspnet-core',
        recruiterIntent: 'Own production-grade web delivery on the current stack.',
        expectedOutcome: 'Sustain and extend the current ASP.NET Core platform.',
        matchLevel: 'direct-professional',
        evidenceRefs: ['ev-retailaim-plus'],
        transferableCapabilities: [],
        limitation: 'Published evidence confirms the current stack but not every future module.',
        recruiterFraming: 'Direct published production evidence is already available.',
        verificationQuestion: 'Which high-scale production modules did he own directly?',
        confidence: 'high'
      },
      {
        requirementId: 'req-kubernetes',
        recruiterIntent: 'Support containerized deployment and operations.',
        expectedOutcome: 'Ramp into Kubernetes-backed delivery with adjacent cloud ownership.',
        matchLevel: 'adjacent-professional',
        evidenceRefs: ['ev-azure-devops'],
        transferableCapabilities: ['Azure DevOps', 'Release automation'],
        limitation: 'Published work does not yet confirm a production Kubernetes rollout.',
        recruiterFraming: 'Adjacent cloud delivery shortens the ramp, but screening should confirm direct cluster experience.',
        verificationQuestion: 'What hands-on Kubernetes rollout, if any, has he completed directly?',
        confidence: 'medium'
      }
    ],
    overall: {
      score: 78,
      fitBand: 'strong',
      narrative: 'Strong overlap on the published .NET delivery stack; container operations remain the one screening topic.'
    }
  }, overrides));
}

function buildMergedResult(baseResult, overrides = {}) {
  const result = clone(baseResult);
  result.deterministicScore = 72;
  result.verifiedScore = 68;
  result.transferableScore = 79;
  result.compositeScore = 79;
  result.reasoningNarrative = 'Calibrated fit improves when adjacent cloud delivery is counted, but Kubernetes remains a verification topic.';
  result.requirementReasoning = [
    {
      requirementId: 'req-aspnet-core',
      term: 'ASP.NET Core MVC',
      matchLevel: 'direct-professional',
      recruiterIntent: 'Own production-grade web delivery on the current stack.',
      expectedOutcome: 'Sustain and extend the current ASP.NET Core platform.',
      evidenceRecords: [clone(PROFILE_FIXTURE.recruiterEvidence[0])],
      transferableCapabilities: [],
      limitation: '',
      recruiterFraming: 'Direct published production evidence is already available.',
      verificationQuestion: 'Which high-scale production modules did he own directly?',
      confidence: 'high',
      verified: true
    },
    {
      requirementId: 'req-kubernetes',
      term: 'Kubernetes',
      matchLevel: 'learning-bridge',
      recruiterIntent: 'Support containerized deployment and operations.',
      expectedOutcome: 'Ramp into Kubernetes-backed delivery with adjacent cloud ownership.',
      evidenceRecords: [clone(PROFILE_FIXTURE.recruiterEvidence[1])],
      transferableCapabilities: ['Azure DevOps', 'Release automation'],
      limitation: 'Published work does not yet confirm a production Kubernetes rollout.',
      recruiterFraming: 'Adjacent cloud delivery shortens the ramp, but screening should confirm direct cluster experience.',
      verificationQuestion: 'What hands-on Kubernetes rollout, if any, has he completed directly?',
      confidence: 'medium',
      verified: false
    }
  ];
  result.sections = {
    verifiedStrengths: [
      {
        term: 'ASP.NET Core MVC',
        recruiterFraming: 'Verified production delivery is already published.'
      }
    ],
    transferableAdvantages: [
      {
        term: 'Cloud delivery bridge',
        recruiterFraming: 'Azure DevOps release ownership can shorten the move into Kubernetes-based operations.'
      }
    ],
    learningBridges: [
      {
        term: 'Kubernetes',
        limitation: 'Adjacent cloud delivery exists, but named Kubernetes depth is still a screening topic.'
      }
    ],
    explicitGaps: [
      {
        term: 'Salesforce Marketing Cloud',
        limitation: 'No published implementation evidence is currently available.'
      }
    ],
    unverifiedRequirements: [
      {
        term: 'Public speaking at conferences',
        limitation: 'Published profile does not verify this requirement yet.'
      }
    ],
    limitations: [
      {
        term: 'Kubernetes',
        limitation: 'Bridge from Azure DevOps and cloud-release ownership into container operations.'
      }
    ],
    interviewQuestions: [
      {
        term: 'Kubernetes',
        question: 'What production cluster rollout, if any, has he handled directly?'
      }
    ]
  };
  return Object.assign(result, overrides);
}

test('the chat offers three suggestions: two questions, and the way to the job matcher', () => {
  const chipsBlock = html.match(/<div class="chat-chips" id="chat-chips">([\s\S]*?)<\/div>/);

  assert.ok(chipsBlock, 'the chat chips container should exist');

  const buttons = chipsBlock[1].match(/<button[^>]*>/g) || [];
  assert.equal(buttons.length, 3, 'exactly three preset chips should render');

  assert.match(buttons[0], /data-i18n="chat\.chip1"/, 'the first chip should carry the chat.chip1 translation key');
  assert.match(buttons[1], /data-i18n="chat\.chip2"/, 'the second chip should carry the chat.chip2 translation key');
  assert.match(
    buttons[2],
    /id="chat-jd-toggle"[^>]*data-i18n="chat\.jd\.toggle"/,
    'the third chip must keep the id that chatbot.js looks for, and its translation key'
  );
  assert.doesNotMatch(
    buttons[2],
    /aria-(?:expanded|controls)/,
    'the third chip leads to a section of the page, so it must not be announced as something that opens and closes'
  );
});

test('tapping a suggestion asks it', async () => {
  const harness = createTriageContext({ reply: 'He builds retail and government systems.', action: 'answer', intent: 'experience' });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  const chip = harness.context.document.createElement('button');
  chip.textContent = "What's Ameer's strongest experience?";
  harness.elements['chat-chips'].dispatch('click', chip);
  await flushAsync();

  assert.equal(harness.chatBodies.length, 1);
  assert.deepEqual(harness.chatBodies[0].messages, [{ role: 'user', content: "What's Ameer's strongest experience?" }]);
  assert.ok(botTexts(harness.elements).includes('He builds retail and government systems.'));
});

test('every versioned asset in index.html shares one cache-busting tag', () => {
  const tags = [...html.matchAll(/(?:href|src)="(assets\/(?:css|js)\/[^"?]+)(\?v=([^"]+))?"/g)];
  const versioned = tags.filter((match) => match[2]);

  assert.ok(versioned.length > 0, 'index.html should carry ?v= cache-busting tags on its CSS and JS');
  assert.equal(
    versioned.length,
    tags.length,
    `every CSS and JS asset must be versioned, or a deploy refreshes some files and serves others stale; un-versioned: ${tags.filter((m) => !m[2]).map((m) => m[1]).join(', ')}`
  );

  const distinct = [...new Set(versioned.map((match) => match[3]))];
  assert.equal(distinct.length, 1, `all ?v= tags must match; found: ${distinct.join(', ')}`);
});

async function collectProfileFetchUrls(options) {
  const fetched = [];
  const { context, elements } = createChatContext({
    ...options,
    fetchImpl(url) {
      const target = String(url);
      fetched.push(target);
      if (target.includes('aimeer-kb.txt')) return Promise.resolve(makeTextResponse('AIMeer knowledge base'));
      if (target.includes('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) return Promise.resolve(makeJsonResponse({ error: 'ai-failed' }));
      throw new Error(`Unexpected fetch: ${target}`);
    }
  });

  context.window.JDExtractor = {
    extract() {
      return Promise.resolve({ text: '', source: 'pdf', warnings: [] });
    },
    normalize(text) {
      return { normalizedText: text, warnings: [] };
    }
  };
  context.window.JDMatcher = {
    scoreJobDescription() {
      return buildDeterministicResult();
    }
  };
  vm.runInNewContext(jdReasoning, context);

  await loadChat(context);
  elements['chat-launcher'].dispatch('click');
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC and cloud delivery ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  return fetched;
}

test('the cache-busting tag is forwarded from the script src to the profile fetch', async () => {
  const fetched = await collectProfileFetchUrls({
    currentScriptSrc: 'https://ameeradhwa92.github.io/assets/js/chatbot.js?v=2026-07-30a'
  });

  assert.ok(
    fetched.includes('assets/data/aimeer-profile.json?v=2026-07-30a'),
    `the profile fetch must carry the version tag, or a bumped deploy serves stale recruiter data; saw: ${fetched.join(', ')}`
  );
});

test('data fetches stay un-versioned when the page carries no cache-busting tag', async () => {
  const fetched = await collectProfileFetchUrls({});

  assert.ok(
    fetched.includes('assets/data/aimeer-profile.json'),
    `without a ?v= tag on the script src the URL must be byte-identical to its un-versioned form; saw: ${fetched.join(', ')}`
  );
});

test('the third suggestion closes the chat and moves to the job matcher, with the text box focused', async () => {
  const { context, elements, timers } = createChatContext();
  await loadChat(context);
  elements['chat-launcher'].dispatch('click');
  assert.equal(elements['chat-panel'].classList.contains('open'), true);

  elements['chat-chips'].dispatch('click', elements['chat-jd-toggle']);

  assert.equal(elements['chat-panel'].classList.contains('open'), false, 'on a phone the open chat would cover the form');
  assert.equal(elements['chat-launcher'].getAttribute('aria-expanded'), 'false');
  assert.equal(elements.match.scrolledTo, 1, 'the matcher should be brought into view');
  assert.equal(
    context.document.activeElement,
    elements['chat-jd-input'],
    'the focus must end in the text box, although closing the chat moves it to the launcher'
  );
  assert.equal(findByClass(elements['chat-log'], 'chat-msg-user').length, 0, 'this suggestion is not a question');

  timers.forEach((timer) => timer.fn());
  assert.equal(elements['chat-panel'].hidden, true, 'a closed chat must leave the tab order');
});

test('a check goes to the cloud by itself, prints nothing while it runs, and settles into the full report', async () => {
  const deterministicResult = buildDeterministicResult();
  const buildCalls = [];
  const validateCalls = [];
  const mergeCalls = [];
  const cloudCalls = [];
  const pendingScoring = deferred();
  let kbFetches = 0;
  let realMergedResult = null;
  const { context, elements, setLanguage } = createChatContext({
    fetchImpl(url, init) {
      const target = String(url);
      if (target.endsWith('aimeer-kb.txt')) {
        kbFetches += 1;
        return Promise.resolve(makeTextResponse('KB-CONTACT-FACT client account details and employer history'));
      }
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) {
        cloudCalls.push(JSON.parse(init.body));
        return pendingScoring.promise;
      }
      throw new Error(`Unexpected fetch: ${target}`);
    }
  });
  context.window.JDExtractor = {
    extract() {
      return Promise.resolve({ text: '', source: 'pdf', warnings: [] });
    },
    normalize(text) {
      return { normalizedText: text, warnings: [] };
    }
  };
  context.window.JDMatcher = {
    scoreJobDescription() {
      return clone(deterministicResult);
    }
  };
  vm.runInNewContext(jdReasoning, context);
  const realJDReasoning = context.window.JDReasoning;
  context.window.JDReasoning = {
    buildInput(normalized, result, profile, language) {
      buildCalls.push({ normalized, result, profile, language });
      return realJDReasoning.buildInput(normalized, result, profile, language);
    },
    validateModelOutput(raw, input) {
      validateCalls.push({ raw, input });
      return realJDReasoning.validateModelOutput(raw, input);
    },
    mergeResult(result, reasoning, input) {
      mergeCalls.push({ result, reasoning, input });
      realMergedResult = realJDReasoning.mergeResult(result, reasoning, input);
      return realMergedResult;
    }
  };

  await loadChat(context);
  await flushAsync();

  elements['chat-jd-input'].value =
    'Need ASP.NET Core MVC and Kubernetes ownership. Expected salary range RM12,000 monthly plus medical insurance. Reporting into the Head of Engineering.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  assert.equal(cloudCalls.length, 1, 'the deterministic pass should trigger cloud scoring on its own, with no further click');
  assert.equal(buildCalls.length, 1, 'the scoring payload should be built exactly once');
  assert.equal(kbFetches, 0, 'recruiter scoring must not fetch the general chat knowledge base');
  assert.equal(
    collectText(elements['chat-jd-result']),
    '',
    'the keyword score alone would read as the answer, so it must not show while the AI is still working'
  );
  assert.equal(
    elements['chat-jd-status'].textContent,
    'AIMeer is checking each requirement with secure cloud AI…',
    'the status line should announce that AI scoring is in flight'
  );

  assert.deepEqual(Object.keys(cloudCalls[0]).sort(), [
    'deterministicInput',
    'evidenceIds',
    'jdText',
    'language',
    'mode'
  ]);
  assert.equal(cloudCalls[0].mode, 'jd-scoring');
  assert.equal('messages' in cloudCalls[0], false, 'the Worker rejects client-supplied chat messages outright');
  assert.equal('system' in cloudCalls[0], false, 'the Worker assembles the system prompt itself');
  /* jdText is the posting's own prose, employer pay and benefits boilerplate included — the
     model needs the real wording to judge fit. Only a third party's personal identifiers are
     withheld, which tests/jd-reasoning.test.js pins directly. */
  assert.match(
    cloudCalls[0].jdText,
    /Reporting into the Head of Engineering/,
    'jdText should carry prose the extractor never turned into a requirement'
  );
  assert.match(
    cloudCalls[0].jdText,
    /Expected salary range RM12,000 monthly plus medical insurance/,
    'employer pay and benefits boilerplate is not private data and must reach the model'
  );

  pendingScoring.resolve(makeJsonResponse({ reasoning: buildScoringModelOutput() }));
  await flushAsync();

  const afterScoring = collectText(elements['chat-jd-result']);
  assert.equal(cloudCalls.length, 1, 'a valid first response must not trigger the retry');
  assert.equal(validateCalls.length, 1, 'the cloud scoring output should be validated');
  assert.equal(mergeCalls.length, 1, 'validated scoring should merge back over the deterministic result');
  assert.equal(realMergedResult.deterministicScore, deterministicResult.score, 'the merge should preserve the deterministic baseline');
  assert.equal(realMergedResult.aiScore, 78, 'the AI-led score should survive the merge');
  assert.equal(realMergedResult.finalScore, 78, 'a score inside the clamp band should pass through unchanged');
  assert.equal(realMergedResult.adjusted, false);
  assert.equal(realMergedResult.fitBand, 'strong');
  assert.equal(realMergedResult.requirementReasoning[1].evidenceRecords[0].claim, 'Owns release pipelines and cloud delivery workflows.');
  assert.match(afterScoring, /^Strong fit/, 'the report should lead with the fit band derived from the clamped finalScore');
  assert.match(afterScoring, /78% match\. Confidence: High/, 'the AI-led score and its confidence should follow');
  assert.doesNotMatch(
    afterScoring,
    /moved closer to what the published evidence supports/,
    'the note about a corrected score must not appear when the AI score was not clamped'
  );
  assert.match(afterScoring, /Owns release pipelines and cloud delivery workflows\./, 'the report should surface the resolved evidence claim');
  assert.match(afterScoring, /used secure cloud AI/, 'the report should state that scoring used secure cloud AI');
  assert.match(afterScoring, /Limit: Published work does not yet confirm a production Kubernetes rollout\./, 'the per-requirement card should keep the recruiter-safe limitation');
  assert.match(afterScoring, /Worth asking: What hands-on Kubernetes rollout/, 'the per-requirement card should carry the verification question');
  assert.match(afterScoring, /\(Azure DevOps release ownership\)/, 'the resolved evidence record should surface its published source label');
  assert.deepEqual(readList(elements, 'Done before').map((item) => item.term), ['ASP.NET Core MVC']);
  assert.deepEqual(readList(elements, 'Close, but not the same').map((item) => item.term), ['Kubernetes']);
  assert.match(
    collectText(findByClass(elements['chat-jd-result'], 'jd-report-interview')[0]),
    /^Questions for an interview What hands-on Kubernetes rollout, if any, has he completed directly\?/,
    'the questions should lead with the one about what is not simply done'
  );
  assert.equal(
    elements['chat-jd-status'].textContent,
    'Match report ready from pasted text.',
    'the status line should settle once scoring finishes'
  );

  setLanguage('ms');
  const localized = collectText(elements['chat-jd-result']);
  assert.match(localized, /^Padanan kukuh/, 'the fit band headline should localize into formal Bahasa Melayu');
  assert.match(localized, /78% padanan\. Tahap keyakinan: Tinggi/, 'the score line should localize into formal Bahasa Melayu');
  assert.deepEqual(readList(elements, 'Pernah dilakukan').map((item) => item.term), ['ASP.NET Core MVC']);
  assert.match(localized, /awan selamat/, 'the cloud scoring status should localize into formal Bahasa Melayu');
});

test('a finished report prints each heading once, one level under its verdict', async () => {
  const harness = createDecideContext((body) => (body.mode === 'jd-decide'
    ? failure(502, { error: 'decide-unavailable' })
    : Promise.resolve(makeJsonResponse({ reasoning: buildScoringModelOutput() }))));
  await analyze(harness);

  const headings = findAll(harness.elements['chat-jd-result'], (node) => /^H[1-6]$/.test(node.tagName))
    .map((node) => `${node.tagName} ${node.textContent}`);
  assert.deepEqual(headings, [
    'H4 Strong fit',
    'H5 Done before',
    'H5 Close, but not the same',
    'H5 Missing or not shown',
    'H5 Questions for an interview',
    'H5 How this was scored'
  ]);
  assert.match(html, /<h3 class="chat-jd-result-title"[^>]*>Match report<\/h3>/, 'the report stands under this heading of the page, so its own start at H4');
});

test('a settled AI-scored report leads with the fit band, says when the score was corrected, and prefills WhatsApp with the band, score and top strengths', async () => {
  const deterministicResult = buildDeterministicResult();
  const harness = createChatContext({
    fetchImpl(url) {
      const target = String(url);
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) return Promise.resolve(makeJsonResponse({ reasoning: '{}' }));
      return Promise.resolve(makeTextResponse('AIMeer knowledge base'));
    }
  });
  const { context, elements } = harness;
  context.window.JDExtractor = {
    extract() {
      return Promise.resolve({ text: '', source: 'pdf', warnings: [] });
    },
    normalize(text) {
      return { normalizedText: text, warnings: [] };
    }
  };
  context.window.JDMatcher = {
    scoreJobDescription() {
      return clone(deterministicResult);
    }
  };
  context.window.JDReasoning = {
    buildInput(normalized, result, profile, language) {
      return { language, jdText: normalized.normalizedText, requirements: result.requirements || [], evidenceRegistry: profile.recruiterEvidence || [] };
    },
    validateModelOutput() {
      return { ok: true, reasoning: {} };
    },
    mergeResult(result) {
      return buildMergedResult(result, {
        finalScore: 65,
        aiScore: 90,
        adjusted: true,
        fitBand: 'good',
        reasoningNarrative: 'Adjacent cloud delivery narrows the gap on container operations.',
        sections: {
          verifiedStrengths: [
            { term: 'ASP.NET Core MVC', recruiterFraming: 'Directly published production evidence.' },
            { term: 'Production delivery', said: 'CI/CD', recruiterFraming: 'Owns release pipelines directly.' },
            { term: 'SQL Server', recruiterFraming: 'Published database design ownership.' },
            { term: 'React', recruiterFraming: 'Published front ends.' }
          ],
          transferableAdvantages: [],
          explicitGaps: [],
          unverifiedRequirements: [],
          interviewQuestions: []
        }
      });
    }
  };

  await loadChat(context);
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  const rendered = collectText(elements['chat-jd-result']);
  assert.match(
    rendered,
    /^Good fit Adjacent cloud delivery narrows the gap on container operations\. 65% match\./,
    'the report should lead with the fit band, then the narrative, then the clamped final score'
  );
  assert.doesNotMatch(rendered, /90%/, 'the unclamped AI score must never render');
  assert.match(
    rendered,
    /The AI’s score was moved closer to what the published evidence supports\./,
    'the reader should be told when the AI score was clamped'
  );

  assert.match(
    await sendReportToAmeer(harness),
    /AIMeer match report: Good fit \(65%\)\. Strengths: ASP\.NET Core MVC, CI\/CD, SQL Server\./,
    'the message should lead with the fit band and the clamped score, then up to three strengths in the words of the posting'
  );
});

/* The report is rebuilt on every language switch, so a card added anywhere else would pile up. */
test('the WhatsApp/email card is printed once, with the report, and a language switch never doubles it', async () => {
  const harness = createDecideContext(() => Promise.resolve(makeJsonResponse({ reasoning: buildDecideModelOutput() })));
  await analyze(harness);

  assert.equal(jdHandoffCards(harness.elements).length, 1, 'a settled report should carry exactly one card');
  assert.equal(
    findByClass(harness.elements['chat-log'], 'chat-handoff').length,
    0,
    'the card belongs on the receipt: the chat is closed while the recruiter reads the report'
  );
  for (const language of ['ms', 'en']) {
    harness.setLanguage(language);
    assert.equal(jdHandoffCards(harness.elements).length, 1, `still exactly one card after switching to ${language}`);
    assert.equal(findByClass(harness.elements['chat-jd-result'], 'jd-report').length, 1, `and one report after switching to ${language}`);
  }
});

test('gaps and unverified requirements share one list, and only the requirement cards carry a level', async () => {
  const deterministicResult = buildDeterministicResult();
  const harness = createChatContext({
    fetchImpl(url) {
      const target = String(url);
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) return Promise.resolve(makeJsonResponse({ reasoning: buildScoringModelOutput() }));
      return Promise.resolve(makeTextResponse('AIMeer knowledge base'));
    }
  });
  const { context, elements } = harness;
  context.window.JDExtractor = {
    extract() {
      return Promise.resolve({ text: '', source: 'pdf', warnings: [] });
    },
    normalize(text) {
      return { normalizedText: text, warnings: [] };
    }
  };
  context.window.JDMatcher = {
    scoreJobDescription() {
      return clone(deterministicResult);
    }
  };
  context.window.JDReasoning = {
    buildInput(normalized, result, profile, language) {
      return { language, jdText: normalized.normalizedText, requirements: result.requirements || [], evidenceRegistry: profile.recruiterEvidence || [] };
    },
    validateModelOutput() {
      return { ok: true, reasoning: {} };
    },
    mergeResult(result) {
      return buildMergedResult(result, {
        fitBand: 'partial',
        finalScore: 45,
        sections: {
          verifiedStrengths: [],
          transferableAdvantages: [],
          explicitGaps: [{ term: 'Salesforce Marketing Cloud', limitation: 'No published implementation evidence is available.' }],
          unverifiedRequirements: [{ term: 'Public speaking at conferences', limitation: 'Published profile does not verify this requirement.' }],
          interviewQuestions: []
        }
      });
    }
  };

  await loadChat(context);
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  assert.deepEqual(
    readList(elements, 'Missing or not shown').map((item) => [item.term, item.note]),
    [
      ['Salesforce Marketing Cloud', 'No published implementation evidence is available.'],
      ['Public speaking at conferences', 'Published profile does not verify this requirement.']
    ]
  );
  assert.equal(readList(elements, 'Close, but not the same'), null, 'a list with nothing in it is left out, except the two a recruiter looks for');
  assert.match(collectText(elements['chat-jd-result']), /Done before None found\./, 'nothing done before must be said, not left out');

  const badges = findByClass(elements['chat-jd-result'], 'chat-jd-badge').map((badge) => badge.textContent);
  assert.deepEqual(badges, ['Done at work', 'Would need to learn'], 'one level for each requirement the AI judged, and none in the lists');
  assert.equal(findByClass(findByClass(elements['chat-jd-result'], 'chat-jd-each')[0], 'chat-jd-badge').length, 2);

  assert.match(
    await sendReportToAmeer(harness),
    /AIMeer match report: Partial fit \(45%\)\./,
    'the message should use the fit band for a settled AI result'
  );
});

test('the message sent from a keyword estimate says that it is one', async () => {
  const harness = createScoringFailureContext(
    () => Promise.reject(new TypeError('Failed to fetch'))
  );
  const { context, elements, cloudCalls } = harness;

  await loadChat(context);
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();
  assert.equal(cloudCalls.length, 2, 'a network rejection should be retried exactly once before settling on the fallback');

  assert.equal(jdHandoffCards(elements).length, 1, 'a settled fallback report should still carry the card');
  assert.match(await sendReportToAmeer(harness), /AIMeer match report: Keyword estimate \(72%\)\./);
});

test('two failed cloud scoring attempts fall back to the deterministic estimate with localized status', async () => {
  const deterministicResult = buildDeterministicResult();
  const cloudCalls = [];
  const { context, elements, setLanguage } = createChatContext({
    fetchImpl(url, init) {
      const target = String(url);
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) {
        cloudCalls.push(JSON.parse(init.body));
        return Promise.resolve(makeJsonResponse({ reasoning: '{"invalid":true}' }));
      }
      return Promise.resolve(makeTextResponse('AIMeer knowledge base'));
    }
  });
  context.window.JDExtractor = {
    extract() {
      return Promise.resolve({ text: '', source: 'pdf', warnings: [] });
    },
    normalize(text) {
      return { normalizedText: text, warnings: [] };
    }
  };
  context.window.JDMatcher = {
    scoreJobDescription() {
      return clone(deterministicResult);
    }
  };
  context.window.JDReasoning = {
    buildInput(normalized, result, profile, language) {
      return {
        language,
        jdText: normalized.normalizedText,
        requirements: result.requirements || [],
        deterministicResult: result,
        evidenceRegistry: profile.recruiterEvidence || []
      };
    },
    validateModelOutput() {
      return { ok: false, error: 'invalid reasoning payload' };
    },
    mergeResult() {
      throw new Error('mergeResult should not run when validation fails');
    }
  };

  await loadChat(context);
  await flushAsync();
  setLanguage('ms');

  elements['chat-jd-input'].value = 'Perlu ASP.NET Core MVC dan pengalaman orkestrasi kontena.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  const rendered = collectText(elements['chat-jd-result']);
  assert.equal(cloudCalls.length, 2, 'an invalid response should be retried exactly once before falling back');
  cloudCalls.forEach((call) => {
    assert.deepEqual(Object.keys(call).sort(), [
      'deterministicInput',
      'evidenceIds',
      'jdText',
      'language',
      'mode'
    ]);
    assert.equal(call.mode, 'jd-scoring');
    assert.equal(call.language, 'ms');
    assert.equal(call.jdText, 'Perlu ASP.NET Core MVC dan pengalaman orkestrasi kontena.');
    assert.ok(call.deterministicInput);
    assert.equal(Array.isArray(call.deterministicInput.requirements), true);
    assert.equal(call.deterministicInput.deterministicResult.score, 72);
    assert.deepEqual(call.evidenceIds, ['ev-retailaim-plus', 'ev-azure-devops']);
    assert.equal('evidenceRegistry' in call, false);
    assert.equal('capabilityVocabulary' in call, false);
  });
  assert.match(
    rendered,
    /^Anggaran kata kunci 72% padanan\./,
    'the report should lead with the keyword-estimate headline instead of a fit band, and keep the deterministic score'
  );
  assert.match(rendered, /Semakan AI tidak dapat diselesaikan/, 'the report should say, in Malay, that the AI did not finish');
  assert.match(rendered, /dihantar kepada AI awan selamat/, 'and that the wording was sent, because it was');
  assert.deepEqual(
    [readList(elements, 'Pernah dilakukan'), readList(elements, 'Hampir, tetapi tidak sama')].map((list) => list.map((item) => item.term)),
    [['ASP.NET Core MVC'], ['Kubernetes']],
    'the keyword pass fills the same lists'
  );
  assert.doesNotMatch(rendered, /Setiap keperluan/, 'the cards with the AI\'s own reasoning have nothing to show on the fallback path');
  assert.equal(jdHandoffCards(elements).length, 1, 'a settled fallback report should still carry the WhatsApp/email card');
});

/* Builds a chat context whose only variable is how the cloud endpoint fails, so the retry
   policy can be exercised one failure class at a time. */
function createScoringFailureContext(cloudResponder) {
  const deterministicResult = buildDeterministicResult();
  const cloudCalls = [];
  const harness = createChatContext({
    fetchImpl(url, init) {
      const target = String(url);
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) {
        cloudCalls.push(JSON.parse(init.body));
        return cloudResponder(cloudCalls.length);
      }
      return Promise.resolve(makeTextResponse('AIMeer knowledge base'));
    }
  });
  harness.context.window.JDExtractor = {
    extract() {
      return Promise.resolve({ text: '', source: 'pdf', warnings: [] });
    },
    normalize(text) {
      return { normalizedText: text, warnings: [] };
    }
  };
  harness.context.window.JDMatcher = {
    scoreJobDescription() {
      return clone(deterministicResult);
    }
  };
  harness.context.window.JDReasoning = {
    buildInput(normalized, result, profile, language) {
      return {
        language,
        jdText: normalized.normalizedText,
        requirements: result.requirements || [],
        deterministicResult: result,
        evidenceRegistry: profile.recruiterEvidence || []
      };
    },
    validateModelOutput() {
      return { ok: true, reasoning: { narrative: 'n', requirements: [], overall: { score: 78, fitBand: 'strong', narrative: 'n' } } };
    },
    mergeResult() {
      throw new Error('mergeResult should not run when the cloud call never succeeds');
    }
  };
  return { ...harness, cloudCalls };
}

test('a transport failure is retried once, then settles on the deterministic estimate', async () => {
  const { context, elements, cloudCalls } = createScoringFailureContext(
    () => Promise.reject(new TypeError('Failed to fetch'))
  );

  await loadChat(context);
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  assert.equal(cloudCalls.length, 2, 'a network rejection should be retried exactly once');
  const rendered = collectText(elements['chat-jd-result']);
  assert.match(rendered, /72%/, 'the deterministic score must survive an offline cloud');
  assert.match(rendered, /The AI check didn’t finish/, 'the report should say that the AI had no part in it');
  assert.equal(
    elements['chat-jd-status'].textContent,
    'Match report ready from pasted text.',
    'the status line must settle rather than stay on "analyzing"'
  );
});

/* A 4xx is the Worker refusing this exact payload — a privacy or shape violation. Repeating it
   is guaranteed to fail identically, and in the residual case it would re-transmit the same
   sensitive text a second time. */
test('a 4xx from the Worker is not retried', async () => {
  const { context, elements, cloudCalls } = createScoringFailureContext(
    () => Promise.resolve({
      ok: false,
      status: 400,
      text: () => Promise.resolve('{"error":"jd-privacy-invalid"}'),
      json: () => Promise.resolve({ error: 'jd-privacy-invalid' })
    })
  );

  await loadChat(context);
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  assert.equal(cloudCalls.length, 1, 'a deterministic 400 must not be sent a second time');
  assert.match(collectText(elements['chat-jd-result']), /72%/, 'the deterministic score stays visible');
  assert.equal(
    elements['chat-jd-status'].textContent,
    'Match report ready from pasted text.',
    'the status line must settle'
  );
});

/* The Worker's 502 body names which output-validation rule the model broke. That reason is the
   only way to diagnose a scoring failure that happens only in production, so it has to survive
   the trip into the console diagnostic. */
test('the Worker failure reason reaches the console diagnostic', async () => {
  const warnings = [];
  const { context, elements, cloudCalls } = createScoringFailureContext(
    () => Promise.resolve({
      ok: false,
      status: 502,
      json: () => Promise.resolve({ error: 'reasoning-invalid', reason: 'capability-invalid' })
    })
  );
  context.console = { warn(...args) { warnings.push(args.map(String).join(' ')); } };
  context.window.console = context.console;

  await loadChat(context);
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  assert.equal(cloudCalls.length, 2, 'a 502 is still retried once');
  assert.equal(
    warnings.some((line) => line.includes('capability-invalid')),
    true,
    'the specific validation rule must appear in the console diagnostic, not just "cloud-502"'
  );
  assert.match(collectText(elements['chat-jd-result']), /72%/, 'the deterministic score still stands');
});

/* Guards the coupling between the message format and the retry regex: the reason is appended
   to the thrown "cloud-<status>" message, and an anchored /^cloud-4\d\d$/ would stop matching
   — silently re-sending a payload the Worker already refused, including on privacy grounds. */
test('a 4xx carrying a reason is still not retried', async () => {
  const { context, elements, cloudCalls } = createScoringFailureContext(
    () => Promise.resolve({
      ok: false,
      status: 400,
      json: () => Promise.resolve({ error: 'jd-privacy-invalid', reason: 'jd-privacy-invalid' })
    })
  );

  await loadChat(context);
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  assert.equal(cloudCalls.length, 1, 'a refused payload must not be transmitted a second time');
  assert.equal(
    elements['chat-jd-status'].textContent,
    'Match report ready from pasted text.',
    'the status line must settle'
  );
});

test('a 5xx from the Worker is still retried once', async () => {
  const { context, elements, cloudCalls } = createScoringFailureContext(
    () => Promise.resolve({
      ok: false,
      status: 502,
      text: () => Promise.resolve('{"error":"ai-failed"}'),
      json: () => Promise.resolve({ error: 'ai-failed' })
    })
  );

  await loadChat(context);
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  assert.equal(cloudCalls.length, 2, 'a transient upstream failure deserves the retry');
  assert.match(collectText(elements['chat-jd-result']), /72%/, 'the deterministic score stays visible');
});

test('a stale recruiter reasoning response cannot replace a newer JD result', async () => {
  const firstReasoning = deferred();
  const firstResult = buildDeterministicResult({
    score: 72,
    strongMatches: [{ term: 'ASP.NET Core MVC', label: 'Published multi-tenant delivery evidence is present.', evidenceType: 'professional', evidence: ['RetailAIM Plus multi-tenant delivery'] }]
  });
  const secondResult = buildDeterministicResult({
    score: 58,
    strongMatches: [{ term: 'React', label: 'Published React delivery evidence is present.', evidenceType: 'professional', evidence: ['RetailAIM Plus multi-tenant delivery'] }],
    partialMatches: [{ term: 'Salesforce', label: 'Adjacent integration evidence exists.', evidenceType: 'professional', evidence: ['Azure DevOps release ownership'] }]
  });
  const mergedFirst = buildMergedResult(firstResult, {
    reasoningNarrative: 'Old reasoning should never replace the newer JD result.'
  });
  const mergedSecond = buildMergedResult(secondResult, {
    deterministicScore: 58,
    verifiedScore: 54,
    transferableScore: 63,
    compositeScore: 63,
    reasoningNarrative: 'Second reasoning placeholder.',
    sections: {
      verifiedStrengths: [{ term: 'React', recruiterFraming: 'Newer JD strengths must take priority over the stale analysis.' }],
      transferableAdvantages: [],
      explicitGaps: [],
      unverifiedRequirements: [],
      interviewQuestions: []
    }
  });
  let requestCount = 0;
  const { context, elements } = createChatContext({
    fetchImpl(url, init) {
      const target = String(url);
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) {
        requestCount += 1;
        if (requestCount === 1) return firstReasoning.promise;
        return Promise.resolve(makeJsonResponse({ reasoning: JSON.stringify({ narrative: 'newer reasoning', requirements: [] }) }));
      }
      return Promise.resolve(makeTextResponse('AIMeer knowledge base'));
    }
  });
  context.window.JDExtractor = {
    extract() {
      return Promise.resolve({ text: '', source: 'pdf', warnings: [] });
    },
    normalize(text) {
      return { normalizedText: text, warnings: [] };
    }
  };
  context.window.JDMatcher = {
    scoreJobDescription(normalized) {
      return normalized.normalizedText.includes('React') ? clone(secondResult) : clone(firstResult);
    }
  };
  context.window.JDReasoning = {
    buildInput(normalized, result, profile, language) {
      return {
        language,
        jdText: normalized.normalizedText,
        requirements: result.requirements || [],
        evidenceRegistry: profile.recruiterEvidence || []
      };
    },
    validateModelOutput() {
      return {
        ok: true,
        reasoning: {
          narrative: 'validated reasoning',
          requirements: []
        }
      };
    },
    mergeResult(result) {
      return clone(result.score === 58 ? mergedSecond : mergedFirst);
    }
  };

  await loadChat(context);
  await flushAsync();

  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();
  assert.equal(requestCount, 1, 'the first analysis should start its own cloud scoring request');

  elements['chat-jd-input'].value = 'Need React architecture ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  const newerReport = collectText(elements['chat-jd-result']);
  assert.match(newerReport, /58%/, 'the report on the newer posting should be on the page');
  assert.match(newerReport, /React/);
  assert.match(newerReport, /Second reasoning placeholder\./);

  firstReasoning.resolve(makeJsonResponse({ reasoning: JSON.stringify({ narrative: 'stale cloud reasoning', requirements: [] }) }));
  await flushAsync();

  assert.equal(
    collectText(elements['chat-jd-result']),
    newerReport,
    'the answer about the earlier posting must change nothing in the newer report'
  );
});

test('a language change invalidates an in-flight recruiter reasoning response', async () => {
  const pendingReasoning = deferred();
  let mergeCalls = 0;
  const deterministicResult = buildDeterministicResult();
  const { context, elements, setLanguage } = createChatContext({
    fetchImpl(url) {
      const target = String(url);
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) return pendingReasoning.promise;
      return Promise.resolve(makeTextResponse('AIMeer knowledge base'));
    }
  });
  context.window.JDExtractor = {
    extract() {
      return Promise.resolve({ text: '', source: 'pdf', warnings: [] });
    },
    normalize(text) {
      return { normalizedText: text, warnings: [] };
    }
  };
  context.window.JDMatcher = {
    scoreJobDescription() {
      return clone(deterministicResult);
    }
  };
  context.window.JDReasoning = {
    buildInput(normalized, result, profile, language) {
      return { language, jdText: normalized.normalizedText, requirements: result.requirements || [], evidenceRegistry: profile.recruiterEvidence || [] };
    },
    validateModelOutput() {
      return { ok: true, reasoning: { narrative: 'stale language reasoning', requirements: [] } };
    },
    mergeResult() {
      mergeCalls += 1;
      return buildMergedResult(deterministicResult, { reasoningNarrative: 'stale language reasoning' });
    }
  };

  await loadChat(context);
  await flushAsync();
  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  setLanguage('ms');
  pendingReasoning.resolve(makeJsonResponse({ reasoning: JSON.stringify({ narrative: 'stale language reasoning', requirements: [] }) }));
  await flushAsync();

  assert.equal(mergeCalls, 0, 'a response generated for the old language must not merge');
  const renderedMs = collectText(elements['chat-jd-result']);
  assert.match(renderedMs, /^Anggaran kata kunci 72% padanan\./, 'the report settles as the keyword estimate in the new language');
  assert.doesNotMatch(renderedMs, /stale language reasoning/i);
  assert.equal(
    elements['chat-jd-status'].textContent,
    'Laporan padanan sedia daripada teks tampalan.',
    'the status line must not stay stuck on the AI-analyzing message after the language change'
  );
  assert.match(
    renderedMs,
    /Semakan AI tidak tersedia sekarang/,
    'no AI result applies to the new language, so the report should say that the AI check is not available'
  );
  /* The privacy line is a second claim, apart from the status line above it. The switch lands while the
     request is on its way, so what happened to the DATA cannot be known here: the line may only say
     what happened to the RESULT. */
  assert.doesNotMatch(
    renderedMs,
    /dihantar/i,
    'the "unavailable" privacy line must not claim anything about whether data was or was not transmitted — the request may already be in flight to the Worker when this state renders'
  );
  assert.match(
    renderedMs,
    /Analisis ini tidak dapat diselesaikan, jadi tiada keputusan AI dipaparkan/i,
    'the localized "unavailable" privacy line should describe the missing result, not a data-transmission claim'
  );

  setLanguage('en');
  const renderedEn = collectText(elements['chat-jd-result']);
  assert.match(renderedEn, /The AI check isn’t available right now/, 'the English "unavailable" status should render after toggling back');
  assert.doesNotMatch(
    renderedEn,
    /was (?:not )?sent/i,
    'the "unavailable" privacy line must not claim anything about whether data was or was not transmitted, in English either'
  );
  assert.match(
    renderedEn,
    /This analysis could not be completed, so no AI result is shown/i,
    'the English "unavailable" privacy line should describe the missing result, not a data-transmission claim'
  );
});

test('the main buttons of the page, the chat and the matcher all give way under the finger', () => {
  const pressed = cssRules().filter((rule) => !rule.block && /transform:\s*translateY\([1-9]/.test(rule.body));
  for (const button of ['.btn', '.chat-send', '.chat-jd-action', '.chat-jd-file-btn']) {
    assert.ok(
      pressed.some((rule) => rule.selectors.includes(`${button}:active`)),
      `${button} should move down while it is pressed`
    );
  }
});

/* The score and its confidence must describe the same pass. On the AI path the label comes from
   the model's own per-requirement confidence; on the fallback path the keyword ratio IS what the
   displayed number means, so it stays. */
test('recruiter report takes confidence from whichever pass produced the score', async () => {
  const { context } = createChatContext();
  await loadChat(context);
  const resolve = context.window.AIMeerRecruiter.resolveConfidenceLevel;

  const aiResult = { finalScore: 82, aiConfidence: 'medium' };
  const baseline = { score: 48, confidence: { label: 'low' } };

  assert.equal(resolve('ai', aiResult, baseline), 'medium',
    'a merged AI report should report the AI confidence');
  assert.equal(resolve('fallback', { score: 48 }, baseline), 'low',
    'the keyword estimate should keep the keyword confidence');
  assert.equal(resolve('pending', { score: 48 }, baseline), 'low',
    'before the AI settles there is no AI confidence to show');

  /* A merged report whose requirements carried no usable confidence has no aiConfidence at all.
     Falling back beats inventing one. */
  assert.equal(resolve('ai', { finalScore: 82 }, baseline), 'low');
  assert.equal(resolve('ai', { finalScore: 82, aiConfidence: '' }, baseline), 'low');
  assert.equal(resolve('ai', null, null), '');
});

/* Analyze match starts a cloud round trip that can run ten seconds or more — two model calls
   server-side plus one silent retry. A line of text alone made a slow analysis indistinguishable
   from a hang. The bar is derived from statusKind rather than tracked separately, so there is no
   second piece of state to fall out of sync. */
test('the recruiter progress bar is visible exactly while the matcher is working', async () => {
  const { context } = createChatContext();
  await loadChat(context);
  const visible = context.window.AIMeerRecruiter.isJdProgressVisible;

  for (const working of ['reading', 'scoring', 'aiScoring', 'aiRetrying']) {
    assert.equal(visible(working), true, `${working} is an in-flight phase`);
  }
  for (const settled of ['idle', 'loaded', 'pasted', 'scored', 'error', '', undefined]) {
    assert.equal(visible(settled), false, `${settled} is not an in-flight phase`);
  }
});

/* The two tests above only exercise the pure helpers. Neither asserts they are actually wired
   into the real render path — deleting the renderJdProgress() call in renderJdStatus, or
   printing the confidence of the baseline alone, would leave both helper-level tests green while the
   visible behaviour regressed. This test drives the real click-through flow (extractor/matcher/
   JDReasoning wired up, a deferred cloud fetch) so it fails if either call site is removed. */
test('the progress bar shows while the AI is scoring and hides once it settles, and the report prints the confidence of the AI, not of the keyword pass', async () => {
  const deterministicResult = buildDeterministicResult({
    confidence: { label: 'low', reasons: ['Published evidence covers core requirements.'] }
  });
  const pendingScoring = deferred();
  const { context, elements } = createChatContext({
    fetchImpl(url) {
      const target = String(url);
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) return pendingScoring.promise;
      return Promise.resolve(makeTextResponse('AIMeer knowledge base'));
    }
  });
  context.window.JDExtractor = {
    extract() {
      return Promise.resolve({ text: '', source: 'pdf', warnings: [] });
    },
    normalize(text) {
      return { normalizedText: text, warnings: [] };
    }
  };
  context.window.JDMatcher = {
    scoreJobDescription() {
      return clone(deterministicResult);
    }
  };
  vm.runInNewContext(jdReasoning, context);

  await loadChat(context);
  await flushAsync();

  /* Idle, before the form is even used: not an in-flight phase, so the call site must hide it. */
  assert.equal(elements['chat-jd-progress'].hidden, true,
    'the progress bar must be hidden while the matcher is idle');

  elements['chat-jd-input'].value = 'Need ASP.NET Core MVC and Kubernetes ownership.';
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();

  assert.equal(elements['chat-jd-progress'].hidden, false,
    'the progress bar must be visible while AI scoring is in flight — call-site coverage for isJdProgressVisible');

  /* Both requirements report "medium" so aggregateAiConfidence's mean lands at exactly 0.5 —
     comfortably inside the "medium" band and unambiguously different from the deterministic
     baseline's "low", so the assertion below can only pass if the AI value actually replaced it. */
  const scoringOutput = buildScoringModelOutput({
    requirements: [
      {
        requirementId: 'req-aspnet-core',
        recruiterIntent: 'Own production-grade web delivery on the current stack.',
        expectedOutcome: 'Sustain and extend the current ASP.NET Core platform.',
        matchLevel: 'direct-professional',
        evidenceRefs: ['ev-retailaim-plus'],
        transferableCapabilities: [],
        limitation: 'Published evidence confirms the current stack but not every future module.',
        recruiterFraming: 'Direct published production evidence is already available.',
        verificationQuestion: 'Which high-scale production modules did he own directly?',
        confidence: 'medium'
      },
      {
        requirementId: 'req-kubernetes',
        recruiterIntent: 'Support containerized deployment and operations.',
        expectedOutcome: 'Ramp into Kubernetes-backed delivery with adjacent cloud ownership.',
        matchLevel: 'adjacent-professional',
        evidenceRefs: ['ev-azure-devops'],
        transferableCapabilities: ['Azure DevOps', 'Release automation'],
        limitation: 'Published work does not yet confirm a production Kubernetes rollout.',
        recruiterFraming: 'Adjacent cloud delivery shortens the ramp, but screening should confirm direct cluster experience.',
        verificationQuestion: 'What hands-on Kubernetes rollout, if any, has he completed directly?',
        confidence: 'low'
      }
    ]
  });
  pendingScoring.resolve(makeJsonResponse({ reasoning: scoringOutput }));
  await flushAsync();

  assert.equal(elements['chat-jd-progress'].hidden, true,
    'the progress bar must hide once AI scoring settles — call-site coverage for isJdProgressVisible');
  assert.match(collectText(elements['chat-jd-result']), /% match\. Confidence: Medium/,
    'the merged AI confidence must stand beside the AI score — call-site coverage for resolveConfidenceLevel');
});

/* The retry is a second full round trip. Without a line of its own a slow run looks like a dead one. */
test('the status line says that a second attempt is running, in both languages', async () => {
  for (const [language, words] of [
    ['en', 'The first attempt didn’t work. AIMeer is trying once more…'],
    ['ms', 'Percubaan pertama tidak berjaya. AIMeer sedang mencuba sekali lagi…']
  ]) {
    const secondAttempt = deferred();
    const { context, elements, cloudCalls, setLanguage } = createScoringFailureContext(
      (count) => (count === 1 ? Promise.reject(new TypeError('Failed to fetch')) : secondAttempt.promise)
    );
    await loadChat(context);
    setLanguage(language);
    elements['chat-jd-input'].value = 'Need ASP.NET Core MVC ownership.';
    elements['chat-jd-analyze'].dispatch('click');
    await flushAsync();

    assert.equal(cloudCalls.length, 2);
    assert.equal(elements['chat-jd-status'].textContent, words);
    assert.equal(elements['chat-jd-progress'].hidden, false, 'the bar keeps moving through the second attempt');
  }
});

/* A key missing from the Malay half puts "undefined" on the page, and a lost {blank} prints without its
   number. */
test('every phrase chatbot.js composes exists in both languages, with the same blanks to fill', async () => {
  const { context } = createChatContext();
  const source = chatbot.replace('function lang() {', 'window.CHAT_PHRASES = T;\n  function lang() {');
  await loadChat(context, { source });
  const { en, ms } = context.window.CHAT_PHRASES;

  assert.deepEqual(Object.keys(ms).sort(), Object.keys(en).sort());
  const blanks = (phrase) => (phrase.match(/\{\w+\}/g) || []).sort();
  for (const key of Object.keys(en)) assert.deepEqual(blanks(ms[key]), blanks(en[key]), `${key} has the same blanks in both languages`);
});

/* Project rule: prefers-reduced-motion must disable animation everywhere. Every moving part of the chat
   and the matcher is found in the style sheet itself, so a new one cannot be forgotten. */
test('nothing in the chat or the matcher moves under reduced motion', () => {
  const rules = cssRules();
  const calm = rules.filter((rule) => /prefers-reduced-motion:\s*reduce/.test(rule.block));
  const isStill = (selector) => calm.some((rule) => rule.selectors.includes(selector) && /animation:\s*none/.test(rule.body));
  const moving = rules
    .filter((rule) => !rule.block && /animation(?:-name)?:(?!\s*none)/.test(rule.body))
    .flatMap((rule) => rule.selectors)
    .filter((selector) => /chat-|jd-|lk-/.test(selector));

  for (const known of ['.chat-msg', '.chat-typing i', '.chat-jd-progress-bar', '.chat-private-cube']) {
    assert.ok(moving.includes(known), `${known} should be found as a moving part`);
  }
  assert.deepEqual(moving.filter((selector) => !isStill(selector)), [], 'these parts keep moving under reduced motion');

  const everything = calm.find((rule) => ['*', '*::before', '*::after'].every((selector) => rule.selectors.includes(selector)));
  assert.match(everything ? everything.body : '', /transition:\s*none\s*!important/, 'and nothing may slide or fade either');
  /* a reply that settles is faded in from this class; without the transition it would stay faint */
  assert.ok(calm.some((rule) => rule.selectors.includes('.chat-msg-settle') && /opacity:\s*1\b/.test(rule.body)),
    'a settled reply must be at full strength at once');
  assert.ok(calm.some((rule) => rule.selectors.includes('.chat-log') && /scroll-behavior:\s*auto/.test(rule.body)),
    'and the chat jumps to a new message instead of gliding there');
});

/* A restrained ease-out: next to large plain type an overshoot reads as toy-like. */
test('chat bubbles animate in from their own corner', () => {
  assert.match(css, /@keyframes chat-msg-in\s*\{[\s\S]*?scale\(0\.96\)/,
    'chat-msg-in should scale up from 0.96');
  assert.match(css, /\.chat-msg\b[^{]*\{[^}]*animation:\s*chat-msg-in/,
    '.chat-msg should use the entrance animation');
  assert.match(css, /\.chat-msg-bot\b[^{]*\{[^}]*transform-origin:\s*bottom left/,
    'bot bubbles should grow from the bottom-left');
  assert.match(css, /\.chat-msg-user\b[^{]*\{[^}]*transform-origin:\s*bottom right/,
    'user bubbles should grow from the bottom-right');
});

/* `animation` is a shorthand: on .chat-msg-settle, equal in weight and later in the file, it would cancel
   the entrance of a bubble whose reply arrives at once. So the settle fade rides on a transition. */
test('the settle fade cannot clobber the bubble entrance animation', () => {
  assert.match(css, /\.chat-msg\b[^{]*\{[^}]*transition:\s*opacity/,
    '.chat-msg should carry the opacity transition the settle fade rides on');
  const rule = css.match(/\.chat-msg-settle\s*\{[^}]*\}/);
  assert.ok(rule, '.chat-msg-settle rule should exist');
  assert.doesNotMatch(rule[0], /animation\s*:/,
    '.chat-msg-settle must not set the animation shorthand');
});

/* The bar stands above the status line. Taken out of the flow, it would shift every line below it each
   time it comes and goes. The page hides [hidden] elements with display: none !important, so this rule has
   to win that back as well. */
test('hiding the JD progress bar reserves its space instead of collapsing the layout', () => {
  const rule = cssRules().find((entry) => !entry.block && entry.selectors.includes('.chat-jd-progress[hidden]'));
  assert.ok(rule, 'the hidden progress bar needs a rule of its own');
  assert.match(rule.body, /visibility:\s*hidden/, 'it should be invisible');
  assert.match(rule.body, /display:\s*block\s*!important/, 'and keep its place in the flow');
});

/* Done in CSS so the log.scrollTop = log.scrollHeight calls ease instead of jumping — no reduced-motion
   branch is needed in JS either. */
test('the chat log scrolls smoothly', () => {
  assert.match(css, /\.chat-log\b[^{]*\{[^}]*scroll-behavior:\s*smooth/,
    '.chat-log should scroll smoothly');
});

/* The dots are for the eye. The word they stand for moves to aria-label, so waiting is still announced;
   without it, waiting would be silent to assistive technology. */
test('the waiting bubble shows three dots and still announces itself', async () => {
  const { context, elements, setLanguage } = createChatContext();
  await loadChat(context);
  elements['chat-launcher'].dispatch('click');

  elements['chat-input'].value = 'What did he build at Abbott?';
  elements['chat-form'].dispatch('submit');

  const bubbles = elements['chat-log'].children;
  const waiting = bubbles[bubbles.length - 1];
  assert.equal(waiting.classList.contains('thinking'), true, 'the last bubble should be the waiting one');

  const dots = waiting.children.find((child) => child.className === 'chat-typing');
  assert.ok(dots, 'the waiting bubble should contain a .chat-typing group');
  assert.equal(dots.children.length, 3, 'three dots');
  assert.equal(dots.getAttribute('role'), 'img', 'a bare span may not carry a name');
  assert.equal(dots.getAttribute('aria-label'), 'Thinking…',
    'the dots must carry the thinking string for screen readers');
  assert.equal(waiting.textContent, '', 'and the word itself is not written in the bubble');

  setLanguage('ms');
  assert.equal(dots.getAttribute('aria-label'), 'Sedang berfikir…', 'a switch while waiting changes the announcement too');
});

test('the typing dots are styled and staggered', () => {
  assert.match(css, /@keyframes chat-typing-bounce/, 'the dots need a bounce keyframe');
  assert.match(css, /\.chat-typing i\b[^{]*\{[^}]*animation:\s*chat-typing-bounce/,
    'each dot should run the bounce');
  assert.match(css, /\.chat-typing i:nth-child\(2\)[^{]*\{[^}]*animation-delay/,
    'the second dot should be offset');
  assert.match(css, /\.chat-typing i:nth-child\(3\)[^{]*\{[^}]*animation-delay/,
    'the third dot should be offset');

  /* the dots carry the motion; a pulse on the bubble around them would double it */
  assert.doesNotMatch(css, /\.chat-msg\.thinking\s*\{[^}]*animation\s*:/, 'the waiting bubble itself should hold still');
});

/* ---------------- private mode: the opt-in on-device model ---------------- */

test('Private mode is a named switch in the chat head, off and hidden until it can work', () => {
  const header = html.match(/<header class="chat-head">([\s\S]*?)<\/header>/);
  assert.ok(header, 'the chat header should exist');
  const button = header[1].match(/<button class="chat-private"[^>]*>/);
  assert.ok(button, 'the switch should stand in the chat header');
  assert.match(button[0], /id="chat-private" type="button" role="switch" aria-checked="false"/);
  assert.match(button[0], / hidden>$/, 'chatbot.js shows the switch once the on-device core has loaded');
  assert.match(button[0], /aria-describedby="chat-private-desc"/, 'one word needs a longer description for screen readers');
  assert.match(header[1], /<span class="sr-only" id="chat-private-desc" data-i18n="chat\.private\.desc">[^<]+<\/span>/);
  /* the padlock is one SVG posed by CSS: a shackle that swings, a body, a keyhole, a pulse ring */
  assert.match(header[1], /<span class="chat-private-icon" aria-hidden="true">/);
  assert.match(header[1], /<svg class="chat-private-lock"[^>]*focusable="false"/);
  for (const part of ['lk-ring', 'lk-shackle', 'lk-body', 'lk-key']) assert.match(header[1], new RegExp(`class="${part}"`));
  assert.match(header[1], /<g clip-path="url\(#lk-clip\)"><path class="lk-shackle"/);
  assert.match(header[1], /<span class="chat-private-label" data-i18n="chat.private.label">Private<\/span>/);
  assert.match(html, /id="chat-private-box"[^>]*role="status"/);
  for (const key of ['chat.private.label', 'chat.private.desc']) {
    assert.match(i18n, new RegExp(`"${key.replace(/\./g, '\\.')}":`), `${key} has a Bahasa Melayu string`);
  }
});

const localCore = require(path.join(__dirname, '..', 'assets', 'js', 'aimeer-local-core.js'));
const KB_TEXT = fs.readFileSync(path.join(__dirname, '..', 'assets', 'data', 'aimeer-kb.txt'), 'utf8');

/* A browser with WebGPU, a stub model Worker that answers every prompt with `reply`, and a
   recorder for every Worker-relay (workers.dev) request. */
/* No single line of the knowledge file covers this one, so it is a question for the model. */
const FOR_THE_MODEL = 'How much notice does he have to give?';
const NOTICE = 'His notice period is three months after confirmation.';

/* reply: what the model says; null leaves it thinking */
function createPrivateContext({ reply = NOTICE, storage = {}, cloudFails = false, autoLoad = true, currentScriptSrc } = {}) {
  const cloudBodies = [];
  const workers = [];
  const harness = createChatContext({
    storage,
    currentScriptSrc,
    fetchImpl(url, init) {
      const target = String(url);
      if (target.includes('workers.dev')) {
        cloudBodies.push(JSON.parse(init.body));
        if (cloudFails) return Promise.reject(new Error('offline'));
        return Promise.resolve(makeJsonResponse({ reply: 'cloud answer', action: 'answer' }));
      }
      if (target.includes('aimeer-kb.txt')) return Promise.resolve(makeTextResponse(KB_TEXT));
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      return Promise.resolve(makeTextResponse(''));
    }
  });
  ['chat-private', 'chat-private-box'].forEach((id) => { harness.elements[id] = createElement(); harness.elements[id].id = id; });
  class StubWorker {
    constructor(url, options) { this.url = url; this.options = options; this.posted = []; workers.push(this); }
    postMessage(msg) {
      this.posted.push(msg);
      const send = (data) => Promise.resolve().then(() => this.onmessage && this.onmessage({ data }));
      if (msg.type === 'load' && autoLoad) send({ type: 'progress', loaded: 50, total: 100 }).then(() => send({ type: 'ready', device: msg.device, dtype: msg.dtype }));
      if (msg.type === 'generate' && reply !== null) send({ type: 'done', id: msg.id, text: reply });
    }
    terminate() { this.terminated = true; }
  }
  const { context } = harness;
  context.window.AIMEER_LOCAL = localCore;
  context.window.Worker = StubWorker;
  context.window.WebAssembly = {};
  context.Worker = StubWorker;
  context.WebAssembly = {};
  context.URL = URL;
  context.location = { href: 'http://127.0.0.1:8080/' };
  context.navigator.gpu = { requestAdapter: () => Promise.resolve({ features: new Set(['shader-f16']) }) };
  return { ...harness, cloudBodies, workers };
}

/* Asks, and lets the short beat pass that an answer waits for. */
async function askHere(harness, question) {
  await ask(harness, question);
  harness.timers.splice(0).forEach((timer) => { if (timer.delay < 1000) timer.fn(); });
  await flushAsync();
  const texts = botTexts(harness.elements);
  return texts[texts.length - 1];
}
async function openPrivate(options) {
  const harness = createPrivateContext({ storage: { 'aimeer-private': '1', 'aimeer-local-ready': '1' }, ...options });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  await flushAsync();
  return harness;
}
const generated = (harness) => harness.workers.flatMap((worker) => worker.posted).filter((msg) => msg.type === 'generate');

test('the Private switch offers the download with its size before anything loads', async () => {
  const harness = createPrivateContext();
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  assert.equal(harness.elements['chat-private'].hidden, false, 'the switch shows once the core is present');
  harness.elements['chat-private'].dispatch('click');
  await flushAsync();
  assert.equal(harness.workers.length, 0, 'no Worker before consent');
  const box = harness.elements['chat-private-box'];
  assert.equal(box.hidden, false);
  assert.match(collectText(box), /about 259 MB/, 'the q4f16 size for an f16-capable GPU is stated');
  const start = box.children.find((child) => /chat-private-actions/.test(child.className)).children[0];
  start.dispatch('click');
  await flushAsync();
  assert.equal(harness.workers.length, 1);
  const load = harness.workers[0].posted[0];
  assert.equal(load.type, 'load');
  assert.equal(load.device, 'webgpu');
  assert.equal(load.dtype, 'q4f16');
  assert.equal(load.model, 'onnx-community/LFM2.5-350M-ONNX');
  assert.equal(load.libUrl, 'http://127.0.0.1:8080/assets/vendor/transformers/transformers.min.js', 'the runtime comes from this site');
  assert.equal(load.wasmBase, 'http://127.0.0.1:8080/assets/vendor/transformers/');
  assert.match(harness.workers[0].url, /^http:\/\/127\.0\.0\.1:8080\/assets\/js\/aimeer-local-worker\.js$/);
  assert.equal(harness.workers[0].options.type, 'module');
  assert.equal(harness.stored.get('aimeer-private'), '1');
  assert.equal(harness.stored.get('aimeer-local-ready'), '1');
  assert.equal(harness.statusText.textContent, 'Answers from this device');
});

test('turning the Private switch off during the download stops the download', async () => {
  const harness = createPrivateContext({ autoLoad: false });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  harness.elements['chat-private'].dispatch('click');
  await flushAsync();
  const box = harness.elements['chat-private-box'];
  box.children.find((child) => /chat-private-actions/.test(child.className)).children[0].dispatch('click');
  await flushAsync();
  assert.equal(harness.workers.length, 1);
  assert.ok(!harness.workers[0].terminated);
  harness.elements['chat-private'].dispatch('click');
  await flushAsync();
  assert.equal(harness.workers[0].terminated, true);
  assert.equal(harness.stored.get('aimeer-private'), undefined, 'and Private mode is off');
});

test('with Private mode on, chat and the handoff summary never reach the Worker relay', async () => {
  const harness = await openPrivate();
  assert.equal(harness.workers.length, 1, 'a stored choice warms the model when the chat opens');
  assert.match(await askHere(harness, 'Does he know Flutter?'), /^Projects made with Flutter: SIRIM Check Your Label/, 'the knowledge file answers');
  assert.equal(generated(harness).length, 0, 'without the model');

  assert.equal(await askHere(harness, FOR_THE_MODEL), NOTICE);
  assert.match(generated(harness)[0].messages[0].content, /notice period: three months/, 'the retrieved KB lines reach the prompt');

  await askHere(harness, 'What is his expected salary?');
  assert.ok(botTexts(harness.elements).some((text) => /prefers to discuss compensation directly/.test(text)), 'salary is the curated answer');
  assert.equal(generated(harness).length, 1, 'salary never reaches the model');
  const handoff = harness.elements['chat-log'].children.find((child) => /chat-handoff/.test(child.className));
  assert.ok(handoff, 'salary still offers the handoff');
  harness.context.window.open = () => {};
  handoff.children.find((child) => /chat-handoff-btns/.test(child.className)).children[0].dispatch('click');
  await flushAsync();
  assert.deepEqual(harness.cloudBodies, [], 'no chat, triage or summary request left the device');

  /* the same question with Private mode off does go out, so the empty list above means something */
  harness.elements['chat-private'].dispatch('click');
  await flushAsync();
  await ask(harness, 'Does he know Flutter?');
  assert.deepEqual(harness.cloudBodies.map((body) => body.mode), ['chat']);
});

test('a question asked while the model is still loading is answered from the file and stays here', async () => {
  const harness = await openPrivate({ autoLoad: false });
  assert.match(harness.statusText.textContent, /0%/, 'the chat should say that the model is loading');
  assert.match(await askHere(harness, 'Does he know Flutter?'), /^Projects made with Flutter: /, 'the visitor should not have to wait for the download');
  assert.deepEqual(harness.cloudBodies, [], 'the cloud must not stand in for a model that is not ready');

  /* on the first download there is nothing on disk to wait for, so a question for the model goes to Ameer */
  const first = createPrivateContext({ autoLoad: false });
  await loadChat(first.context);
  first.elements['chat-launcher'].dispatch('click');
  first.elements['chat-private'].dispatch('click');
  await flushAsync();
  clickBoxButton(first, 0);
  await flushAsync();
  await askHere(first, FOR_THE_MODEL);
  assert.ok(botTexts(first.elements).some((text) => /can.t answer that from Ameer/.test(text)));
  assert.equal(generated(first).length, 0);
  assert.deepEqual(first.cloudBodies, []);
});

test('a deploy reaches the model runner: its address carries the cache tag of the page, the pinned runtime has none', async () => {
  const harness = createPrivateContext({
    storage: { 'aimeer-private': '1', 'aimeer-local-ready': '1' },
    currentScriptSrc: 'http://127.0.0.1:8080/assets/js/chatbot.js?v=2026-07-30a'
  });
  const fetched = [];
  const { fetch } = harness.context;
  harness.context.fetch = (url, init) => { fetched.push(String(url)); return fetch(url, init); };
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  await flushAsync();
  assert.equal(harness.workers[0].url, 'http://127.0.0.1:8080/assets/js/aimeer-local-worker.js?v=2026-07-30a');
  assert.equal(harness.workers[0].posted[0].libUrl, 'http://127.0.0.1:8080/assets/vendor/transformers/transformers.min.js');

  await ask(harness, 'Does he know Flutter?');
  assert.deepEqual(fetched, ['assets/data/aimeer-kb.txt?v=2026-07-30a'], 'and so does the knowledge file it answers from');
});

test('what the model makes up is never shown: the sentence goes, or the whole answer does', async () => {
  const harness = await openPrivate({ reply: `${NOTICE} He also built apps at liveaim.com.` });
  assert.equal(await askHere(harness, FOR_THE_MODEL), NOTICE);

  const invented = await openPrivate({ reply: 'He can start tomorrow.' });
  await askHere(invented, FOR_THE_MODEL);
  const answers = botTexts(invented.elements);
  assert.ok(!answers.some((text) => /tomorrow/.test(text)));
  assert.ok(answers.some((text) => /can.t answer that from Ameer/.test(text)), 'Ameer is offered instead');
  assert.equal(findByClass(invented.elements['chat-log'], 'chat-handoff').length, 1);
});

test('when the cloud fails, a browser that has the model answers here, before the prepared answers do', async () => {
  const harness = createPrivateContext({ storage: { 'aimeer-local-ready': '1' }, cloudFails: true });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  await flushAsync();
  assert.equal(harness.workers.length, 0, 'Private mode is off, so nothing loads up front');
  assert.match(await askHere(harness, 'Does he know Flutter?'), /^Projects made with Flutter: /);
  assert.equal(harness.cloudBodies.length, 1, 'the cloud was tried first');
  assert.equal(harness.workers.length, 0, 'the file has the answer, so the model stays on disk');
  assert.equal(await askHere(harness, FOR_THE_MODEL), NOTICE);
  assert.equal(harness.workers.length, 1, 'and is loaded for the first question that needs it');
});

/* ---- Private mode motion: chatbot.js toggles classes and announces; motion.js choreographs ---- */

function recordPrivateEvents(harness) {
  const log = [];
  harness.context.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
  harness.context.document.dispatchEvent = (e) => {
    if (e.type !== 'aimeer:private') return;
    const box = harness.elements['chat-private-box'];
    log.push({ ...e.detail, chipBefore: box.children.some((c) => /chat-private-chip/.test(c.className)), boxHidden: box.hidden });
  };
  return log;
}

function clickBoxButton(harness, index) {
  const actions = harness.elements['chat-private-box'].children.find((c) => /chat-private-actions/.test(c.className));
  actions.children[index].dispatch('click');
}

test('Private mode announces each visible change to motion.js before the DOM moves', async () => {
  const harness = createPrivateContext();
  const log = recordPrivateEvents(harness);
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  harness.elements['chat-private'].dispatch('click');
  await flushAsync();
  clickBoxButton(harness, 0);
  await flushAsync();
  harness.setLanguage('ms');
  harness.elements['chat-private'].dispatch('click');
  await flushAsync();
  const steps = log.map((e) => `${e.from.sw}/${e.from.view} > ${e.to.sw}/${e.to.view}`);
  assert.deepEqual(steps, [
    'off/ > off/offer',
    'off/offer > on/progress',
    'on/progress > loading/progress',
    'loading/progress > ready/',
    'ready/ > off/'
  ]);
  const ready = log[3];
  assert.equal(ready.chipBefore, true, 'the chip is still in the box when motion.js hears about ready');
  assert.equal(ready.boxHidden, false);
});

test('with nobody listening, the switch, panel and launcher still land in their final states', async () => {
  const harness = createPrivateContext({ autoLoad: false });
  await loadChat(harness.context);
  const { elements } = harness;
  elements['chat-launcher'].dispatch('click');
  elements['chat-private'].dispatch('click');
  await flushAsync();
  clickBoxButton(harness, 0);
  await flushAsync();
  const sw = elements['chat-private'].classList, panelClasses = elements['chat-panel'].classList;
  assert.ok(sw.contains('is-on') && sw.contains('is-loading') && !sw.contains('is-ready'));
  assert.ok(panelClasses.contains('is-private') && !panelClasses.contains('is-private-ready'));
  harness.workers[0].onmessage({ data: { type: 'ready', device: 'webgpu', dtype: 'q4f16' } });
  await flushAsync();
  assert.ok(sw.contains('is-on') && sw.contains('is-ready') && !sw.contains('is-loading'));
  assert.equal(elements['chat-private'].getAttribute('aria-checked'), 'true');
  assert.ok(panelClasses.contains('is-private') && panelClasses.contains('is-private-ready'));
  assert.ok(elements['chat-launcher'].classList.contains('is-private'));
  elements['chat-private'].dispatch('click');
  await flushAsync();
  assert.ok(!sw.contains('is-on') && !sw.contains('is-ready'));
  assert.equal(elements['chat-private'].getAttribute('aria-checked'), 'false');
  assert.ok(!panelClasses.contains('is-private') && !panelClasses.contains('is-private-ready'));
  assert.ok(!elements['chat-launcher'].classList.contains('is-private'));
});

test('download progress repaints the chip and the bar in place instead of rebuilding the box', async () => {
  const harness = createPrivateContext({ autoLoad: false });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  harness.elements['chat-private'].dispatch('click');
  await flushAsync();
  clickBoxButton(harness, 0);
  await flushAsync();
  const box = harness.elements['chat-private-box'];
  const worker = harness.workers[0];
  worker.onmessage({ data: { type: 'progress', loaded: 10, total: 100 } });
  const chip = box.children[0];
  const bar = box.children.find((c) => c.className === 'chat-private-bar');
  assert.match(chip.className, /chat-private-chip/);
  assert.equal(bar.getAttribute('aria-valuenow'), '10');
  worker.onmessage({ data: { type: 'progress', loaded: 60, total: 100 } });
  assert.equal(box.children[0], chip, 'the same chip node: its spin never restarts');
  assert.equal(bar.getAttribute('aria-valuenow'), '60');
});

test('nothing the model says is shown before it has been checked', async () => {
  const harness = await openPrivate({ reply: null });
  await askHere(harness, FOR_THE_MODEL);
  const bubble = harness.elements['chat-log'].children.find((c) => c.classList.contains('chat-msg-local'));
  assert.ok(bubble.classList.contains('thinking'), 'the dots stay until the whole reply is in');
  const [request] = generated(harness);
  harness.workers[0].onmessage({ data: { type: 'done', id: request.id, text: `He can start tomorrow. ${NOTICE}` } });
  await flushAsync();
  assert.equal(bubble.textContent, NOTICE);
  assert.ok(!bubble.classList.contains('thinking'));
});

test('only answers worked out on this device carry its mark', async () => {
  const harness = await openPrivate();
  const marked = () => harness.elements['chat-log'].children.filter((c) => c.classList.contains('chat-msg-local')).length;
  await askHere(harness, 'What is his expected salary?');
  await askHere(harness, 'What is his latest project?');
  await askHere(harness, 'Is he willing to relocate?');
  assert.equal(marked(), 0, 'the salary copy, a prepared answer and the handoff are the same everywhere');
  await askHere(harness, 'Does he know Flutter?');
  assert.equal(marked(), 1, 'a line of the knowledge file');
  await askHere(harness, FOR_THE_MODEL);
  assert.equal(marked(), 2, 'the model');
});

test('a greeting, a thank-you and "who are you" have a prepared answer in every tier', async () => {
  const harness = createPrivateContext();
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  for (const text of ['Hello', 'hi there!', 'Selamat pagi', 'Who are you?', 'Are you ChatGPT?', 'Tell me about yourself']) {
    assert.match(await askHere(harness, text), /^Hello, I'm AIMeer/, text);
  }
  for (const text of ['Thanks!', 'thank you so much', 'Terima kasih']) assert.match(await askHere(harness, text), /^You're welcome/, text);
  assert.deepEqual(harness.cloudBodies, [], 'none of them needs the cloud');
  assert.equal(findByClass(harness.elements['chat-log'], 'chat-handoff').length, 0, 'nor Ameer');
  /* with something to answer, it is a question */
  await askHere(harness, 'Hi, which projects used Flutter?');
  await askHere(harness, 'Thanks. Does he know React?');
  assert.equal(harness.cloudBodies.length, 2);
});

test('Private mode stays out of the detector\'s blue, and on the narrowest phones only its label is hidden from the eye', () => {
  const rules = cssRules();
  const own = rules.filter((rule) => rule.selectors.some((selector) => /\.lk-|chat-private|chat-seal|chat-msg-local|badge-lock|is-private/.test(selector)));
  assert.ok(own.length > 20);
  assert.deepEqual(
    own.filter((rule) => /--mark\b/.test(rule.body)).flatMap((rule) => rule.selectors),
    [],
    'that blue means "the detector found this", selection or focus'
  );

  const narrow = rules.filter((rule) => /max-width: 390px/.test(rule.block));
  const label = narrow.find((rule) => rule.selectors.includes('.chat-private-label'));
  assert.ok(label, 'the word beside the lock gives way first');
  assert.match(label.body, /clip-path:\s*inset\(50%\)/);
  for (const rule of narrow.filter((entry) => entry.selectors.some((selector) => /chat-private/.test(selector)))) {
    assert.doesNotMatch(rule.body, /display:\s*none|visibility:\s*hidden/, 'the label is the name of the switch, and must stay for screen readers');
  }
});

test('a browser without WebGPU is told why, and nothing downloads', async () => {
  const harness = createPrivateContext();
  delete harness.context.navigator.gpu;
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  harness.elements['chat-private'].dispatch('click');
  await flushAsync();
  assert.match(collectText(harness.elements['chat-private-box']), /needs WebGPU/);
  assert.equal(harness.workers.length, 0);
  assert.equal(harness.stored.get('aimeer-private'), undefined);
});

test('the status line says where the answers come from: a cloud AI, or prepared answers when no Worker is set', async () => {
  const cloud = createChatContext();
  await loadChat(cloud.context);
  assert.equal(cloud.statusText.textContent, 'Answers from a cloud AI');
  assert.equal(cloud.elements['chat-status'].className, 'chat-status chat-status-cloud');

  const offline = createChatContext({ cloudEndpoint: '' });
  await loadChat(offline.context);
  assert.equal(offline.statusText.textContent, 'Prepared answers');
  offline.setLanguage('ms');
  assert.equal(offline.statusText.textContent, 'Jawapan yang disediakan');
});

test('the legacy reasoning-mode helper now reports only cloud or unavailable', async () => {
  const { context } = createChatContext();
  await loadChat(context);
  const mode = context.window.AIMeerRecruiter.getReasoningMode;
  assert.equal(mode({ hasResult: true, hasNormalizedText: true, cloudOk: true, localOK: true, dlActive: true, route: 'local' }), 'cloud');
  assert.equal(mode({ hasResult: true, hasNormalizedText: true, cloudOk: false }), 'unavailable');
  assert.equal(mode({ hasResult: false, hasNormalizedText: true, cloudOk: true }), 'unavailable');
});

function createTriageContext(answer) {
  const chatBodies = [];
  const opened = [];
  const harness = createChatContext({
    fetchImpl(url, init) {
      const target = String(url);
      if (target.includes('workers.dev')) {
        const body = JSON.parse(init.body);
        chatBodies.push(body);
        return Promise.resolve(makeJsonResponse(body.mode === 'summary' ? { reply: 'sum' } : answer));
      }
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      return Promise.resolve(makeTextResponse('KB'));
    }
  });
  harness.context.window.open = (href) => opened.push(href);
  return { ...harness, chatBodies, opened };
}

async function ask(harness, question) {
  harness.elements['chat-input'].value = question;
  harness.elements['chat-form'].dispatch('submit');
  await flushAsync();
}

function botTexts(elements) {
  return elements['chat-log'].children.map((child) => collectText(child));
}

test('a triaged salary question gets the curated compensation answer and the handoff, nothing generated', async () => {
  const harness = createTriageContext({ reply: '', action: 'salary', intent: 'compensation' });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  await ask(harness, 'What sort of package is he after?');

  const texts = botTexts(harness.elements);
  assert.ok(texts.some((text) => /prefers to discuss compensation directly/.test(text)), texts.join(' | '));
  assert.equal(findByClass(harness.elements['chat-log'], 'chat-handoff').length, 1, 'one card, not one for each reason to offer it');
  assert.equal(harness.chatBodies[0].mode, 'chat');
});

test('a triaged out-of-knowledge question is handed to Ameer and recorded as unanswered', async () => {
  const harness = createTriageContext({ reply: '', action: 'handoff', intent: 'personal' });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  await ask(harness, 'What is his blood type?');

  const texts = botTexts(harness.elements);
  assert.ok(texts.some((text) => /I can’t answer that from Ameer’s published profile/.test(text)));
  const card = harness.elements['chat-log'].children.find((child) => /chat-handoff/.test(child.className));
  assert.ok(card);
  const wa = card.children[1].children[0];
  wa.dispatch('click');
  await flushAsync();
  assert.match(decodeURIComponent(harness.opened[0]), /AIMeer couldn't answer this one: "What is his blood type\?"/);
});

/* A reply bubble is appended as three dots and only reaches its full height when the answer lands.
   Scrolling at append time alone left a long answer running past the bottom of the log, so the
   visitor had to scroll down to read what AIMeer just said. */
test('the chat log scrolls to the bottom once an answer lands, not only when the dots appear', async () => {
  const harness = createTriageContext({ reply: 'He led the .NET delivery for a retail audit platform across five markets.', action: 'answer', intent: 'experience' });
  await loadChat(harness.context);
  const log = harness.elements['chat-log'];
  /* Height grows with the text in the log, the way a real bubble grows when its text lands. */
  Object.defineProperty(log, 'scrollHeight', {
    get() { return 100 + log.children.map((child) => collectText(child)).join('').length; }
  });
  harness.elements['chat-launcher'].dispatch('click');
  await ask(harness, 'What did he build?');

  assert.ok(botTexts(harness.elements).some((text) => /five markets/.test(text)), 'the answer should land');
  assert.equal(log.scrollTop, log.scrollHeight, 'the log should end scrolled to the bottom of the settled answer');
});

test('a job-match question gets its answer plus a one-time offer of the JD matcher', async () => {
  const harness = createTriageContext({ reply: 'He has strong .NET delivery.', action: 'jd', intent: 'job-match' });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  await ask(harness, 'Would he fit our backend role?');
  await ask(harness, 'And for a lead role?');

  const offers = harness.elements['chat-log'].children.filter((child) => /chat-jd-offer/.test(child.className));
  assert.equal(offers.length, 1, 'the matcher is offered once per session');
  assert.match(collectText(offers[0]), /an answer on each requirement/);
  offers[0].children[1].dispatch('click');
  assert.equal(harness.elements['chat-panel'].classList.contains('open'), false, 'the offer closes the chat');
  assert.equal(harness.elements.match.scrolledTo, 1, 'and leads to the matcher');
  assert.equal(harness.context.document.activeElement, harness.elements['chat-jd-input']);
  assert.ok(botTexts(harness.elements).includes('He has strong .NET delivery.'));
});

test('a Worker from before triage (no action) still answers normally', async () => {
  const harness = createTriageContext({ reply: 'Plain cloud answer.' });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  await ask(harness, 'Tell me about Azure.');
  assert.ok(botTexts(harness.elements).includes('Plain cloud answer.'));
  assert.ok(!harness.elements['chat-log'].children.some((child) => /chat-jd-offer|chat-handoff/.test(child.className)));
});

/* jd-decide: the Clef-decided report, merged against the wider decision input. */
function buildDecideModelOutput(overrides = {}) {
  return JSON.stringify(Object.assign({
    narrative: 'Direct ASP.NET Core delivery, with Kubernetes adjacent through Azure DevOps release work.',
    requirements: [
      {
        requirementId: 'req-aspnet-core', recruiterIntent: '', expectedOutcome: '',
        matchLevel: 'direct-professional', evidenceRefs: ['ev-retailaim-plus'], transferableCapabilities: [],
        limitation: '', recruiterFraming: 'Published professional evidence covers ASP.NET Core MVC directly.',
        verificationQuestion: 'Which recent piece of work best shows ASP.NET Core MVC?', confidence: 'high', probability: 0.93
      },
      {
        requirementId: 'req-kubernetes', recruiterIntent: '', expectedOutcome: '',
        matchLevel: 'adjacent-professional', evidenceRefs: ['ev-azure-devops'], transferableCapabilities: ['Release automation'],
        limitation: 'An adjacent judgement, not proof of direct delivery with Kubernetes.',
        recruiterFraming: 'Closely related professional work (Azure DevOps) sits next to Kubernetes.',
        verificationQuestion: 'How would Azure DevOps work carry over to Kubernetes?', confidence: 'medium', probability: 0.71
      }
    ],
    overall: { score: 70, fitBand: 'good', narrative: 'Direct ASP.NET Core delivery, with Kubernetes adjacent through Azure DevOps release work.' },
    engine: 'clef'
  }, overrides));
}

function createDecideContext(responder) {
  const deterministicResult = buildDeterministicResult();
  const cloudCalls = [];
  const harness = createChatContext({
    fetchImpl(url, init) {
      const target = String(url);
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PROFILE_FIXTURE));
      if (target.includes('workers.dev')) {
        const body = JSON.parse(init.body);
        cloudCalls.push(body);
        return responder(body, cloudCalls.length);
      }
      return Promise.resolve(makeTextResponse('KB'));
    }
  });
  harness.context.window.JDExtractor = {
    extract() { return Promise.resolve({ text: '', source: 'pdf', warnings: [] }); },
    normalize(text) { return { normalizedText: text, warnings: [] }; }
  };
  harness.context.window.JDMatcher = { scoreJobDescription() { return clone(deterministicResult); } };
  vm.runInNewContext(jdReasoning, harness.context);
  return { ...harness, cloudCalls };
}

async function analyze(harness) {
  await loadChat(harness.context);
  await flushAsync();
  harness.elements['chat-launcher'].dispatch('click');
  harness.elements['chat-jd-input'].value = 'Need ASP.NET Core MVC and Kubernetes ownership.';
  harness.elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();
}

function failure(status, body) {
  return Promise.resolve({ ok: false, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) });
}

test('JD analysis asks for Clef decisions first and renders the decision confidence per requirement', async () => {
  const harness = createDecideContext(() => Promise.resolve(makeJsonResponse({ reasoning: buildDecideModelOutput() })));
  await analyze(harness);

  assert.deepEqual(harness.cloudCalls.map((call) => call.mode), ['jd-decide']);
  assert.deepEqual(Object.keys(harness.cloudCalls[0]).sort(), ['deterministicInput', 'evidenceIds', 'jdText', 'language', 'mode']);
  const rendered = collectText(harness.elements['chat-jd-result']);
  assert.match(rendered, /Good fit/);
  assert.match(rendered, /decided by Clef, Cloudflare's decision model/);
  assert.match(rendered, /where it was unsure, the keyword match stands instead/);
  assert.match(rendered, /93% decision confidence/);
  assert.match(rendered, /71% decision confidence/);
  assert.match(rendered, /Owns release pipelines and cloud delivery workflows\./, 'adjacent evidence resolves from the decision registry');

  harness.setLanguage('ms');
  assert.match(collectText(harness.elements['chat-jd-result']), /93% keyakinan keputusan/);
});

test('a jd-decide failure falls through to the jd-scoring flow, which keeps its own retry', async () => {
  for (const decideFailure of [
    () => failure(502, { error: 'decide-unavailable', stage: 'clef', reason: 'clef-run-failed:x' }),
    () => failure(400, { error: 'empty' }), /* a Worker from before jd-decide reads jd-decide as chat */
    () => Promise.resolve(makeJsonResponse({ reasoning: buildDecideModelOutput({ engine: 'gpt' }) }))
  ]) {
    const harness = createDecideContext((body, count) => {
      if (body.mode === 'jd-decide') return decideFailure();
      if (count === 2) return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve(makeJsonResponse({ reasoning: buildScoringModelOutput() }));
    });
    await analyze(harness);
    assert.deepEqual(harness.cloudCalls.map((call) => call.mode), ['jd-decide', 'jd-scoring', 'jd-scoring']);
    const rendered = collectText(harness.elements['chat-jd-result']);
    assert.match(rendered, /Strong fit/);
    assert.match(rendered, /used secure cloud AI/);
    assert.doesNotMatch(rendered, /decision confidence/);
  }
});

test('a payload the Worker refuses on a jd- rule is not re-sent to jd-scoring', async () => {
  const harness = createDecideContext(() => failure(400, { error: 'jd-privacy-invalid' }));
  await analyze(harness);
  assert.deepEqual(harness.cloudCalls.map((call) => call.mode), ['jd-decide']);
  assert.match(collectText(harness.elements['chat-jd-result']), /Keyword estimate/);
});

test('a file dropped on the upload card takes the same checks as the picker', async () => {
  const { context, elements } = createChatContext();
  const extracted = [];
  context.window.JDExtractor = {
    extract(file) { extracted.push(file.name); return Promise.resolve({ text: 'JD text', source: 'docx', warnings: [] }); },
    normalize(text) { return { normalizedText: text, warnings: [] }; }
  };
  await loadChat(context);
  const drop = elements['chat-jd-drop'];

  drop.dispatch('dragover', drop, { dataTransfer: {} });
  assert.equal(drop.classList.contains('is-dragover'), true);
  drop.dispatch('drop', drop, { dataTransfer: { files: [{ name: 'notes.txt', size: 10 }] } });
  assert.equal(drop.classList.contains('is-dragover'), false);
  assert.match(elements['chat-jd-status'].textContent, /Only PDF and DOCX files are supported/);

  drop.dispatch('drop', drop, { dataTransfer: { files: [{ name: 'role.docx', size: 2048 }] } });
  await flushAsync();
  assert.deepEqual(extracted, ['role.docx']);
  assert.equal(elements['chat-jd-file-name'].textContent, 'role.docx');
  assert.match(elements['chat-jd-status'].textContent, /^The file is ready to check\./);

  drop.dispatch('drop', drop, { dataTransfer: { files: [] } });
  assert.deepEqual(extracted, ['role.docx'], 'an empty drop changes nothing');
});

/* ---------------- the matcher and the chat with their real parts ---------------- */

/* The project names a visitor reads, from the list in the page. */
const PROJECT_NAMES = Object.fromEntries(
  [...html.matchAll(/<li class="project" id="p-(\w+)"[\s\S]*?<h4[^>]*>([^<]*)<\/h4>/g)].map((match) => [match[1], match[2]])
);

/* What shelf-core.js and shop.js offer once they have loaded: the projects a text names, and links that
   take those packs off the shelf. Returns the list of packs taken. */
function addShelf(context) {
  const picked = [];
  context.window.SHELF = SHELF;
  context.window.SHOP = {
    names(ids, first) {
      return ids.flatMap((id, index) => {
        const link = context.document.createElement('a');
        link.textContent = PROJECT_NAMES[id];
        link.href = `#p-${id}`;
        link.addEventListener('click', () => { if (first) first(); picked.push(id); });
        return index ? [', ', link] : [link];
      });
    }
  };
  return picked;
}

/* The real extractor, keyword pass and merge, over the published profile. Only the Worker is stood in for. */
function createMatcherContext({ cloud, cloudEndpoint } = {}) {
  const cloudCalls = [];
  const harness = createChatContext({
    cloudEndpoint,
    fetchImpl(url, init) {
      const target = String(url);
      if (target.endsWith('aimeer-profile.json')) return Promise.resolve(makeJsonResponse(PUBLISHED_PROFILE));
      if (target.includes('workers.dev')) {
        const body = JSON.parse(init.body);
        cloudCalls.push(body);
        return cloud(body, cloudCalls.length);
      }
      throw new Error(`Unexpected fetch: ${target}`);
    }
  });
  [jdExtractor, jdMatcher, jdReasoning].forEach((source) => vm.runInNewContext(source, harness.context));
  return { ...harness, cloudCalls, picked: addShelf(harness.context) };
}

async function checkJob({ elements }, posting) {
  elements['chat-jd-input'].value = posting;
  elements['chat-jd-analyze'].dispatch('click');
  await flushAsync();
}

/* An answer of the Worker that the browser accepts, for whatever requirements it was sent. `judge` may
   name the level and the evidence of a requirement; otherwise the AI finds what the keyword pass
   proved, and nothing beyond it. */
function judgedAnswer(body, judge = () => null) {
  const requirements = body.deterministicInput.requirements.map((requirement) => {
    const proven = requirement.classification === 'strong' && requirement.evidenceRefs.length > 0;
    return {
      requirementId: requirement.id,
      recruiterIntent: '',
      expectedOutcome: '',
      transferableCapabilities: [],
      limitation: `What is not known about ${requirement.term}.`,
      recruiterFraming: `Work related to ${requirement.term}.`,
      verificationQuestion: `What has he done with ${requirement.term}?`,
      confidence: 'high',
      matchLevel: !proven ? 'unverified' : requirement.evidenceType === 'academic' ? 'academic-foundation' : 'direct-professional',
      evidenceRefs: proven ? requirement.evidenceRefs : [],
      ...judge(requirement)
    };
  });
  const narrative = 'Most of this job is work he has done.';
  const answer = { narrative, requirements, overall: { score: 70, fitBand: 'good', narrative } };
  if (body.mode === 'jd-decide') {
    answer.engine = 'clef';
    requirements.forEach((requirement) => { requirement.probability = 0.9; });
  }
  return Promise.resolve(makeJsonResponse({ reasoning: JSON.stringify(answer) }));
}

/* Clef is out, so the language model judges each requirement and writes its own questions. */
function judgedByLanguageModel(body, judge) {
  return body.mode === 'jd-decide' ? failure(502, { error: 'decide-unavailable' }) : judgedAnswer(body, judge);
}

const POSTING = [
  'Senior Developer', '',
  'Requirements:',
  '- 5+ years of software development with C#',
  '- React and TypeScript',
  '- CI/CD pipelines',
  '- Tesseract OCR',
  '- Agile',
  '- Kubernetes and Kafka',
  '- Comfortable speaking at conferences'
].join('\n');

const LISTS = ['Done before', 'Close, but not the same', 'Missing or not shown'];

/* What stands in each list, by name. */
function readTerms(elements) {
  return LISTS.map((heading) => (readList(elements, heading) || []).map((item) => item.term));
}

/* The proof the published profile holds for a skill, as the report should print it. */
function publishedProof(skillName) {
  const entries = PUBLISHED_PROFILE.skills.find((skill) => skill.name === skillName).evidence;
  return { entries, packs: entries.map((entry) => SHELF.mentions(entry)[0]).slice(0, 3) };
}

test('the chat stops promising the cloud while it is failing, and says so again once it answers', async () => {
  let online = false;
  const harness = createChatContext({
    fetchImpl() {
      return online
        ? Promise.resolve(makeJsonResponse({ reply: 'He runs release pipelines in Azure DevOps.', action: 'answer' }))
        : Promise.reject(new TypeError('Failed to fetch'));
    }
  });
  const { context, elements, statusText, setLanguage } = harness;
  await loadChat(context);
  elements['chat-launcher'].dispatch('click');
  assert.equal(statusText.textContent, 'Answers from a cloud AI');

  await ask(harness, 'Tell me about his Azure work.');
  assert.equal(statusText.textContent, 'Prepared answers', 'the answer on screen did not come from the cloud');
  assert.equal(elements['chat-status'].className, 'chat-status chat-status-instant');
  setLanguage('ms');
  assert.equal(statusText.textContent, 'Jawapan yang disediakan', 'a language switch must not bring the promise back');
  setLanguage('en');

  online = true;
  await ask(harness, 'And his pipelines?');
  assert.ok(botTexts(elements).includes('He runs release pipelines in Azure DevOps.'));
  assert.equal(statusText.textContent, 'Answers from a cloud AI');
  assert.equal(elements['chat-status'].className, 'chat-status chat-status-cloud');
});

test('a check after a failed one leaves nothing of the failed one behind', async () => {
  let online = false;
  const harness = createMatcherContext({ cloud: (body) => (online ? judgedAnswer(body) : Promise.reject(new TypeError('Failed to fetch'))) });
  const { context, elements } = harness;
  await loadChat(context);

  await checkJob(harness, POSTING);
  const failed = collectText(elements['chat-jd-result']);
  assert.match(failed, /^Keyword estimate/);
  assert.match(failed, /The AI check didn’t finish, so this score comes from matching keywords only\./);
  assert.equal(elements['chat-jd-status'].textContent, 'Match report ready from pasted text.');

  online = true;
  await checkJob(harness, POSTING);
  const succeeded = collectText(elements['chat-jd-result']);
  assert.match(succeeded, /^Good fit Most of this job is work he has done\. 70% match\. Confidence: High/);
  assert.doesNotMatch(succeeded, /Keyword estimate|didn’t finish|isn’t available|could not be completed/);
  assert.equal(elements['chat-jd-status'].textContent, 'Match report ready from pasted text.');
  assert.equal(elements['chat-jd-status'].className, 'chat-jd-status is-success');

  online = false;
  await checkJob(harness, POSTING);
  assert.doesNotMatch(
    collectText(elements['chat-jd-result']),
    /Good fit|Most of this job|decided by Clef/,
    'and a failed check after a good one must not borrow the verdict of the AI'
  );
});

test('"Try an example" fills the text box, runs the check, and shows both what fits and what is missing', async () => {
  for (const [language, done, missing] of [
    ['en', 'Done before', 'Missing or not shown'],
    ['ms', 'Pernah dilakukan', 'Tiada atau tidak dinyatakan']
  ]) {
    const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
    const { context, elements, cloudCalls, setLanguage } = harness;
    await loadChat(context);
    setLanguage(language);
    elements['chat-jd-example'].dispatch('click');
    await flushAsync();

    const example = elements['chat-jd-input'].value;
    assert.ok(example.split('\n').length > 5, 'the visitor should see the posting that is being checked');
    assert.equal(cloudCalls.length, 1, 'one press fills the box and runs the check');
    assert.equal(cloudCalls[0].language, language);
    assert.ok(cloudCalls[0].jdText.includes(example.split('\n')[0]));
    assert.ok(readList(elements, done).length >= 5, 'the example is mostly work he has done');
    assert.ok(readList(elements, missing).length >= 1, 'and asks for something he has not, so that the report shows its use');
  }
});

test('the example takes the place of a chosen file', async () => {
  const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
  const { context, elements, cloudCalls } = harness;
  context.window.JDExtractor.extract = () => Promise.resolve({ text: 'Requirements:\n- Cobol', source: 'pdf', warnings: [] });
  await loadChat(context);
  elements['chat-jd-drop'].dispatch('drop', elements['chat-jd-drop'], { dataTransfer: { files: [{ name: 'role.pdf', size: 2048 }] } });
  await flushAsync();
  assert.equal(elements['chat-jd-file-name'].textContent, 'role.pdf');

  elements['chat-jd-example'].dispatch('click');
  await flushAsync();
  assert.equal(elements['chat-jd-file-name'].textContent, 'No file selected', 'the file is not what the report is about');
  assert.doesNotMatch(cloudCalls[0].jdText, /Cobol/);
  assert.equal(elements['chat-jd-status'].textContent, 'Match report ready from pasted text.');
});

test('each requirement he has met shows where: packs to pick up, the years of work, or a sentence', async () => {
  const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
  await loadChat(harness.context);
  await checkJob(harness, `${POSTING}\n- Government systems`);
  const done = Object.fromEntries(readList(harness.elements, 'Done before').map((item) => [item.term, item]));

  const { packs } = publishedProof('C#');
  assert.ok(packs.length > 1 && packs.every(Boolean));
  assert.equal(done['C#'].where, packs.map((id) => PROJECT_NAMES[id]).join(', '));
  assert.deepEqual(done['C#'].links.map((link) => link.href), packs.map((id) => `#p-${id}`));
  done['C#'].links[1].dispatch('click');
  assert.deepEqual(harness.picked, [packs[1]], 'a project name takes that pack off the shelf');

  const government = publishedProof('Government systems');
  assert.ok(government.entries.length > 3);
  assert.equal(done['Government systems'].where, government.packs.map((id) => PROJECT_NAMES[id]).join(', '), 'three examples are enough');

  assert.match(done['5+ years'].where, /^\d+ years of professional work since 2013$/);
  assert.deepEqual(done['5+ years'].links.map((link) => link.href), ['#years']);
  assert.match(html, /id="years"/, 'the link should lead to the jobs those years are counted from');

  assert.equal(done['CI/CD'].links.length, 0);
  assert.ok(evidenceTexts().published.includes(done['CI/CD'].where), 'what is not a project is told in the words of the profile');
});

test('a posting that asks for any published skill gets an answer with proof, never "missing"', async () => {
  const harness = createMatcherContext({ cloudEndpoint: '' });
  await loadChat(harness.context);
  await checkJob(harness, `Requirements:\n${PUBLISHED_PROFILE.skills.map((skill) => `- ${skill.name}`).join('\n')}`);

  const [done, close, missing] = LISTS.map((heading) => readList(harness.elements, heading));
  assert.ok(done.length + close.length >= PUBLISHED_PROFILE.skills.length, 'every skill should be found');
  assert.deepEqual(missing.map((item) => item.term), []);
  assert.deepEqual(done.concat(close).filter((item) => !item.where).map((item) => item.term), [], 'these say nothing about where');
});

test('a chat answer links the projects it names, at most four, and following a link closes the chat', async () => {
  const replies = [
    'He built RetailAIM Plus and the Abbott CRM.',
    'Kastam eCAF, SPAN eCLAPS, CIDB CCPM, the MARii EEV Label, Check Your Label and Service 73.',
    'Retail audits, mostly.'
  ];
  const harness = createChatContext({
    fetchImpl: () => Promise.resolve(makeJsonResponse({ reply: replies.shift(), action: 'answer' }))
  });
  const { context, elements, setLanguage } = harness;
  const picked = addShelf(context);
  await loadChat(context);
  elements['chat-launcher'].dispatch('click');
  const seeLines = () => findByClass(elements['chat-log'], 'chat-see');

  await ask(harness, 'What did he build?');
  assert.equal(seeLines().length, 1);
  assert.equal(seeLines()[0].textContent, `See: ${PROJECT_NAMES.plus}, ${PROJECT_NAMES.abbott}`);
  assert.equal(seeLines()[0].parentNode.childNodes[0], 'He built RetailAIM Plus and the Abbott CRM.', 'the links stand under the answer');

  setLanguage('ms');
  await ask(harness, 'Sistem kerajaan?');
  assert.equal(seeLines()[1].textContent, `Lihat: ${['ecaf', 'eclaps', 'ccpm', 'eev'].map((id) => PROJECT_NAMES[id]).join(', ')}`);

  await ask(harness, 'What is it for?');
  assert.equal(seeLines().length, 2, 'an answer that names no project gets no line');

  seeLines()[0].children[1].dispatch('click');
  assert.deepEqual(picked, ['abbott']);
  assert.equal(elements['chat-panel'].classList.contains('open'), false, 'the open chat would hide the pack');
});

test('an answer AIMeer could not give is handed over without project links', async () => {
  const harness = createTriageContext({ reply: "I don't know who else worked on the Abbott CRM.", action: 'answer', intent: 'experience' });
  addShelf(harness.context);
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  await ask(harness, 'Who else worked on it?');

  assert.equal(findByClass(harness.elements['chat-log'], 'chat-handoff').length, 1);
  assert.equal(findByClass(harness.elements['chat-log'], 'chat-see').length, 0);
});

test('without the shelf the report and the chat answer are complete, in words', async () => {
  const cloud = (body) => (body.mode === 'chat'
    ? Promise.resolve(makeJsonResponse({ reply: 'He built RetailAIM Plus and the Abbott CRM.', action: 'answer' }))
    : judgedAnswer(body));
  const whole = createMatcherContext({ cloud });
  await loadChat(whole.context);
  await checkJob(whole, POSTING);

  for (const missing of [['SHOP', 'SHELF'], ['SHOP'], ['SHELF']]) {
    const harness = createMatcherContext({ cloud });
    missing.forEach((name) => { delete harness.context.window[name]; });
    await loadChat(harness.context);
    await checkJob(harness, POSTING);

    assert.deepEqual(readTerms(harness.elements), readTerms(whole.elements), `the lists do not need ${missing.join(' and ')}`);
    const csharp = readList(harness.elements, 'Done before').find((item) => item.term === 'C#');
    assert.equal(csharp.where, publishedProof('C#').entries.join('; '), 'the proof is still named');
    assert.equal(csharp.links.length, 0);

    harness.elements['chat-launcher'].dispatch('click');
    await ask(harness, 'What did he build?');
    assert.ok(botTexts(harness.elements).includes('He built RetailAIM Plus and the Abbott CRM.'));
    assert.equal(findByClass(harness.elements['chat-log'], 'chat-see').length, 0);
  }
});

test('nothing is on the receipt while a check runs, and a second check replaces the first report', async () => {
  let waiting = null;
  const harness = createMatcherContext({ cloud: (body) => { waiting = { ...deferred(), body }; return waiting.promise; } });
  const { context, elements } = harness;
  const settle = async () => { waiting.resolve(await judgedAnswer(waiting.body)); await flushAsync(); };
  await loadChat(context);

  await checkJob(harness, 'Requirements:\n- C#\n- Kubernetes');
  assert.deepEqual(elements['chat-jd-result'].childNodes, [], 'no report, score or card while the first check runs');
  assert.equal(elements['chat-jd-progress'].hidden, false);
  await settle();
  assert.deepEqual(readTerms(elements), [['C#'], [], ['Kubernetes']]);

  await checkJob(harness, 'Requirements:\n- Flutter\n- Kafka');
  assert.deepEqual(elements['chat-jd-result'].childNodes, [], 'the first report must not stand beside a check of another job');
  assert.equal(elements['chat-jd-status'].textContent, 'AIMeer is checking each requirement with secure cloud AI…');
  await settle();
  assert.deepEqual(readTerms(elements), [['Flutter'], [], ['Kafka']]);
  assert.equal(findByClass(elements['chat-jd-result'], 'jd-report').length, 1);
  assert.equal(jdHandoffCards(elements).length, 1);

  /* The receipt holds two papers, "What the report tells you" and "Match report". Which one shows hangs
     on the class that every report carries. */
  assert.match(
    html,
    /<div class="receipt" id="receipt">\s*<div class="paper paper-how"[\s\S]*?<div class="paper paper-report">\s*<h3[^>]*>Match report<\/h3>\s*<div class="chat-jd-result" id="chat-jd-result">/
  );
  const hidden = cssRules().find((rule) => rule.selectors.includes('.receipt:not(:has(.jd-report)) .paper-report'));
  assert.ok(hidden && hidden.selectors.includes('.receipt:has(.jd-report) .paper-how'));
  assert.match(hidden.body, /display:\s*none/);
});

test('the keyword estimate has the same lists as the AI report, with the same proof, and says how it was scored', async () => {
  const judged = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
  await loadChat(judged.context);
  await checkJob(judged, POSTING);
  const estimate = createMatcherContext({ cloud: () => Promise.reject(new TypeError('Failed to fetch')) });
  await loadChat(estimate.context);
  await checkJob(estimate, POSTING);

  const proof = ({ elements }, heading) => readList(elements, heading).map((item) => [item.term, item.where, item.note]);
  assert.deepEqual(readTerms(estimate.elements), [
    ['5+ years', 'C#', 'React', 'TypeScript', 'CI/CD'],
    ['Tesseract OCR', 'Agile'],
    ['Kubernetes', 'Kafka']
  ]);
  for (const heading of ['Done before', 'Close, but not the same']) {
    assert.deepEqual(proof(estimate, heading), proof(judged, heading), `"${heading}" reads the same in both reports`);
  }

  const how = (harness) => collectText(findByClass(harness.elements['chat-jd-result'], 'chat-jd-reasoning')[0]);
  assert.equal(
    how(estimate),
    'How this was scored The AI check didn’t finish, so this score comes from matching keywords only. ' +
      'Read, but not checked one by one: Comfortable speaking at conferences. ' +
      'The job description wording was sent to secure cloud AI for this analysis; personal identifiers are withheld rather than sent.',
    'the line about conferences was not judged, and the reader should know'
  );
  assert.match(how(judged), /^How this was scored Each requirement was decided by Clef/);

  const lines = ['Comfortable speaking at conferences', 'Willing to travel across the region', 'Able to mentor two graduates',
    'Calm under pressure', 'Curious by nature', 'Keen on early mornings', 'Fond of long meetings'];
  await checkJob(estimate, `Requirements:\n- C#\n${lines.slice(0, 5).map((line) => `- ${line}`).join('\n')}`);
  assert.ok(how(estimate).includes(`Read, but not checked one by one: ${lines.slice(0, 5).join('; ')}. `));
  await checkJob(estimate, `Requirements:\n- C#\n${lines.map((line) => `- ${line}`).join('\n')}`);
  assert.ok(how(estimate).includes(`Read, but not checked one by one: ${lines.slice(0, 5).join('; ')}; and 2 more. `), 'the first five by name');
});

test('what was read but not judged is introduced on its own when a list has nothing else, and reads in Malay', async () => {
  /* twelve proven skills fill what the AI judges, so the rest is only named */
  const posting = ['Requirements:', '- 5 tahun pengalaman', ...['C#', 'ASP.NET Core', 'Entity Framework', 'React', 'TypeScript', 'SQL Server',
    'PostgreSQL', 'Azure DevOps', 'Git', 'Flutter', 'Laravel', 'Angular', 'Agile'].map((skill) => `- ${skill}`)].join('\n');
  const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
  await loadChat(harness.context);
  await checkJob(harness, posting);
  const also = () => findByClass(harness.elements['chat-jd-result'], 'chat-jd-also').map((node) => node.textContent);
  assert.deepEqual(also(), ['Partly in the profile: Agile.', 'Not in the profile: Angular.'], 'no "also" with nothing before it');
  assert.equal(
    collectText(findByClass(harness.elements['chat-jd-result'], 'chat-jd-topic-list')[0]),
    'Has Ameer used Angular in work that this site does not show? How far does Ameer’s experience with Agile go in practice? ' +
      'Which project shows C# best, and which parts did Ameer build?',
    'a gap is worth a question whether the AI judged it or not'
  );
  assert.equal(readList(harness.elements, 'Done before')[0].term, '5 years');

  harness.setLanguage('ms');
  await checkJob(harness, posting);
  assert.deepEqual(also(), ['Sebahagiannya dalam profil: Agile.', 'Tiada dalam profil: Angular.']);
  assert.equal(readList(harness.elements, 'Pernah dilakukan')[0].term, '5 tahun', 'a duration is read into English, and shown in the language of the page');
});

test('the last question is about something a project shows, not about a language, a degree or a way of working', async () => {
  const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
  await loadChat(harness.context);
  await checkJob(harness, "Requirements:\n- Work with business users to gather requirements\n- Bachelor's degree\n- Good English\n- React\n");
  const questions = findByClass(harness.elements['chat-jd-result'], 'chat-jd-topic-list')[0];
  assert.equal(readTerms(harness.elements)[0][0], 'Work with business users');
  assert.equal(collectText(questions), 'Which project shows React best, and which parts did Ameer build?');
});

test('clearing the form or typing in it takes the report away and stops a check that is running', async () => {
  for (const [name, change, box] of [
    ['Clear', ({ elements }) => elements['chat-jd-clear'].dispatch('click'), ''],
    ['typing', ({ elements }) => { elements['chat-jd-input'].value = 'Another job'; elements['chat-jd-input'].dispatch('input'); }, 'Another job']
  ]) {
    let waiting = null;
    const harness = createMatcherContext({ cloud: (body) => { waiting = { ...deferred(), body }; return waiting.promise; } });
    const { context, elements } = harness;
    await loadChat(context);
    await checkJob(harness, POSTING);
    change(harness);
    waiting.resolve(await judgedAnswer(waiting.body));
    await flushAsync();
    assert.deepEqual(elements['chat-jd-result'].childNodes, [], `${name}: a late answer must not print a report on a job that is no longer in the box`);
    assert.equal(elements['chat-jd-progress'].hidden, true);
    assert.equal(elements['chat-jd-input'].value, box);

    await checkJob(harness, POSTING);
    waiting.resolve(await judgedAnswer(waiting.body));
    await flushAsync();
    assert.equal(findByClass(elements['chat-jd-result'], 'jd-report').length, 1);
    change(harness);
    assert.deepEqual(elements['chat-jd-result'].childNodes, [], `${name}: the report belongs to the job that was checked`);
  }
});

test('with nothing to check the form says so, and nothing is sent', async () => {
  const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
  const { context, elements, cloudCalls, setLanguage } = harness;
  await loadChat(context);
  await checkJob(harness, '  \n ');
  assert.equal(elements['chat-jd-status'].textContent, 'Paste a job description or choose a file first.');
  assert.equal(elements['chat-jd-status'].className, 'chat-jd-status is-error');
  setLanguage('ms');
  assert.equal(elements['chat-jd-status'].textContent, 'Tampalkan huraian jawatan atau pilih fail dahulu.');
  assert.equal(cloudCalls.length, 0);
});

/* The extractor reports in English; chatbot.js recognizes its messages by their wording. */
test('a scanned file is not called ready: the form says what to do instead, in the language of the page', async () => {
  const messages = [...jdExtractor.matchAll(/"(No readable text was found[^"]*)"/g)].map((match) => match[1]);
  assert.equal(messages.length, 2, 'one for PDF and one for DOCX');
  for (const message of messages) {
    const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
    const { context, elements, setLanguage } = harness;
    const drop = async () => {
      elements['chat-jd-drop'].dispatch('drop', elements['chat-jd-drop'], { dataTransfer: { files: [{ name: 'scan.pdf', size: 2048 }] } });
      await flushAsync();
      return elements['chat-jd-status'].textContent;
    };
    context.window.JDExtractor.extract = () => Promise.resolve({ text: '', source: 'pdf', warnings: [message] });
    await loadChat(context);
    assert.match(await drop(), /^This (?:PDF|DOCX file) has no readable text.*Paste the text instead\.$/);
    assert.equal(elements['chat-jd-status'].className, 'chat-jd-status is-error');
    setLanguage('ms');
    assert.match(await drop(), /tiada teks yang boleh dibaca/);
  }
});

test('a cloud reply written in Markdown reads as plain writing in the bubble', async () => {
  const cases = [
    ['bold and italics', 'He leads **RetailAIM** work and knows __Flutter__ *well*.', 'He leads RetailAIM work and knows Flutter well.'],
    ['a list', 'He built:\n- a CRM\n* an app\n1. in that order', 'He built:\n• a CRM\n• an app\n1. in that order'],
    ['a heading', '## Work\nTwelve years.', 'Work\nTwelve years.'],
    ['a table', '| Project | Stack |\n|---|:---:|\n| CRM | React |\n| App | Flutter |', 'Project, Stack\n\nCRM, React\nApp, Flutter'],
    ['a link', 'See [the live site](https://www.retailaim.com) for more.', 'See the live site (www.retailaim.com) for more.'],
    ['a link that is its own label', 'Write to [a@example.com](mailto:a@example.com) or see [www.retailaim.com](https://www.retailaim.com/).', 'Write to a@example.com or see www.retailaim.com.'],
    ['code', 'Run `npm test`:\n```bash\nnpm test\n```', 'Run npm test:\nnpm test'],
    ['blank lines', 'One.\n\n\n\nTwo.', 'One.\n\nTwo.'],
    ['text that only looks like Markdown', 'C# and F#, snake_case_names, 2 * 3 * 4, 5* hotels, 2015 - 2023, a_b and ASP.NET.', 'C# and F#, snake_case_names, 2 * 3 * 4, 5* hotels, 2015 - 2023, a_b and ASP.NET.']
  ];
  const harness = createChatContext({
    fetchImpl: (url, init) => {
      const { messages } = JSON.parse(init.body);
      const asked = cases.find(([name]) => name === messages[messages.length - 1].content);
      return Promise.resolve(makeJsonResponse({ reply: asked[1], action: 'answer' }));
    }
  });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  for (const [name, , plain] of cases) {
    await ask(harness, name);
    const bubbles = findByClass(harness.elements['chat-log'], 'chat-msg-bot');
    assert.equal(bubbles[bubbles.length - 1].textContent, plain, name);
  }
});

test('markup in a reply or in a posting is shown as text', async () => {
  const markup = '<img src=x onerror=alert(1)>';
  /* the browser refuses markup in the words of the AI, so only the posting's own line carries it here */
  const judge = (requirement) => (requirement.term.includes('<')
    ? { limitation: 'Nothing published shows this.', recruiterFraming: 'Nothing published shows this.', verificationQuestion: 'Which work shows it?' }
    : null);
  const harness = createMatcherContext({
    cloud: (body) => (body.mode === 'chat' ? Promise.resolve(makeJsonResponse({ reply: `Look: ${markup}`, action: 'answer' })) : judgedAnswer(body, judge))
  });
  await loadChat(harness.context);
  harness.elements['chat-launcher'].dispatch('click');
  await ask(harness, 'Show me something.');
  assert.ok(botTexts(harness.elements).includes(`Look: ${markup}`));

  await checkJob(harness, `Requirements:\n- C#\n- Comfortable with ${markup} speaking`);
  const report = harness.elements['chat-jd-result'];
  assert.match(collectText(report), /<img src=x onerror=alert\(1\)>/i, 'the line of the posting is quoted as it was written');
  assert.equal(findAll(report, (node) => node.tagName === 'IMG').length, 0);
});

test('the report keeps one order: verdict, summary, score, lists, questions, each requirement, how it was scored', async () => {
  const parts = ({ elements }) => elements['chat-jd-result'].children.flatMap((child) => (child.className === 'jd-report' ? child.children : [child]))
    .map((part) => (findByClass(part, 'chat-jd-section-h')[0] || {}).textContent || part.className);
  const sections = ['Done before', 'Close, but not the same', 'Missing or not shown', 'Questions for an interview'];
  const ending = ['How this was scored', 'chat-jd-result-disclaimer', 'chat-jd-section chat-jd-handoff'];

  for (const cloud of [(body) => judgedAnswer(body), (body) => judgedByLanguageModel(body)]) {
    const harness = createMatcherContext({ cloud });
    await loadChat(harness.context);
    await checkJob(harness, POSTING);
    assert.deepEqual(parts(harness), ['jd-report-band', 'jd-report-narrative', 'jd-report-score', ...sections, 'Each requirement', ...ending]);
    const each = findByClass(harness.elements['chat-jd-result'], 'chat-jd-each')[0];
    assert.equal(each.tagName, 'DETAILS');
    assert.ok(!each.open && each.getAttribute('open') === null, 'the long part stays folded until someone wants it');
  }

  const estimate = createMatcherContext({ cloudEndpoint: '' });
  await loadChat(estimate.context);
  await checkJob(estimate, POSTING);
  assert.deepEqual(parts(estimate), ['jd-report-band', 'jd-report-score', ...sections, ...ending]);
});

test('every requirement stands in exactly one list, whatever the AI says about it', async () => {
  const posting = `${POSTING}\n- Flutter\n- PostgreSQL\n- Docker\n- AWS\n- Bachelor's degree in Computer Science\n- 15 years of experience\n- SQL Server\n- Android`;
  const judgements = {
    'agrees with the keyword pass': () => null,
    'finds no evidence for anything': () => ({ matchLevel: 'unverified', evidenceRefs: [] }),
    'calls everything a gap': () => ({ matchLevel: 'explicit-gap', evidenceRefs: [] }),
    'would have him learn everything': () => ({ matchLevel: 'learning-bridge', evidenceRefs: [] }),
    'sees related work everywhere': () => ({ matchLevel: 'adjacent-professional', evidenceRefs: ['professional.azure-delivery'] })
  };
  for (const [name, judge] of Object.entries(judgements)) {
    const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body, judge) });
    const { context, elements } = harness;
    await loadChat(context);
    await checkJob(harness, posting);
    assert.match(collectText(elements['chat-jd-result']), /decided by Clef/, `the answer that ${name} should be accepted`);

    /* "Also in the profile: A, B." names what was read but not judged one by one */
    const also = findByClass(elements['chat-jd-result'], 'chat-jd-also')
      .flatMap((line) => line.textContent.replace(/^[^:]+: |\.$/g, '').split(', '));
    const listed = readTerms(elements).flat().concat(also);
    const { requirements } = context.window.JDMatcher.scoreJobDescription(context.window.JDExtractor.normalize(posting), PUBLISHED_PROFILE);
    const asked = [...requirements].filter((requirement) => requirement.named).map((requirement) => requirement.said || requirement.term);
    assert.ok(asked.length > 12, 'the posting should ask for more than the AI judges');
    assert.equal(new Set(listed).size, listed.length, `named twice when the AI ${name}: ${listed.filter((term, index) => listed.indexOf(term) !== index)}`);
    assert.deepEqual(asked.filter((term) => !listed.includes(term)), [], `missing from the report when the AI ${name}`);
  }
});

/* The cards under "Each requirement" show the AI's own level, the lists above them what the profile holds. */
test('no card says "Not in the profile" about something the same report lists as done or close', async () => {
  const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
  await loadChat(harness.context);
  await checkJob(harness, POSTING);

  const cards = findByClass(harness.elements['chat-jd-result'], 'chat-jd-requirement-card').map((card) => ({
    term: findByClass(card, 'chat-jd-term')[0].textContent,
    level: findByClass(card, 'chat-jd-badge')[0].textContent
  }));
  const [done, close, missing] = readTerms(harness.elements);
  assert.equal(cards.length, done.length + close.length + missing.length);
  assert.deepEqual(cards.filter((card) => card.level === 'Not in the profile' && !missing.includes(card.term)).map((card) => card.term), []);
});

/* Every evidence text a report can print, from the profile and from jd-matcher.js itself, read out of the
   index the matcher builds over the published profile. */
function evidenceTexts() {
  const context = { window: {} };
  const source = jdMatcher.replace('global.JDMatcher = {', 'global.JDMatcher = {\n    buildProfileIndex: buildProfileIndex,\n    resolveAlias: resolveAlias,');
  vm.runInNewContext(source, context);
  const { buildProfileIndex, resolveAlias } = context.window.JDMatcher;
  const index = buildProfileIndex(clone(PUBLISHED_PROFILE));
  const all = Object.values(index.aliasMap)
    .concat(Object.keys(index.educationTerms).map((subject) => resolveAlias(subject, index)))
    .flatMap((entry) => [...(entry.evidence || [])])
    .concat(index.highestQualificationLabel);
  const published = new Set(PUBLISHED_PROFILE.skills.flatMap((skill) => skill.evidence));
  return { published: [...published], own: [...new Set(all)].filter((text) => !published.has(text)) };
}

/* Prints each text as the proof of a requirement in the Malay report, and returns those that come out as
   the English sentence. A project name comes out as a link and needs no translation. */
async function leftInEnglish(texts) {
  const harness = createMatcherContext({ cloudEndpoint: '' });
  harness.context.window.JDMatcher = {
    scoreJobDescription: () => buildDeterministicResult({
      requirements: texts.map((text, index) => ({
        id: `req-${index}`, term: `Keperluan ${index}`, named: true, classification: 'strong',
        evidenceType: 'professional', evidence: [text], evidenceRefs: []
      }))
    })
  };
  await loadChat(harness.context);
  harness.setLanguage('ms');
  await checkJob(harness, 'Keperluan');
  const printed = readList(harness.elements, 'Pernah dilakukan');
  assert.equal(printed.length, texts.length);
  return texts.filter((text, index) => printed[index].where === text && !printed[index].links.length);
}

test('every evidence sentence in the profile has its Malay version in the Malay report', async () => {
  const { published } = evidenceTexts();
  const sentences = published.filter((text) => SHELF.mentions(text).length !== 1);
  assert.ok(sentences.length >= 10, 'the profile should hold sentences beside project names');
  assert.deepEqual(await leftInEnglish(published), []);
});

test('every evidence sentence that jd-matcher.js adds itself has its Malay version in the Malay report', async () => {
  const { own } = evidenceTexts();
  assert.ok(own.length >= 5, 'the matcher should hold sentences of its own');
  assert.deepEqual(await leftInEnglish(own), []);
});

test('the report asks at most five questions, about what is missing first, and in one question', async () => {
  const posting = [
    'Requirements:',
    '- React',
    '- Tesseract OCR',
    '- Agile',
    '- Kubernetes and Kafka',
    '- Comfortable speaking at conferences',
    '- Willing to travel across the region'
  ].join('\n');
  const questions = async (cloud, text = posting, language = 'en') => {
    const harness = createMatcherContext({ cloud });
    await loadChat(harness.context);
    harness.setLanguage(language);
    await checkJob(harness, text);
    const section = findByClass(harness.elements['chat-jd-result'], 'jd-report-interview')[0];
    return findAll(section, (node) => node.tagName === 'LI').map((node) => node.textContent);
  };
  const offline = () => Promise.reject(new TypeError('Failed to fetch'));

  assert.deepEqual(await questions((body) => judgedAnswer(body)), [
    'Has Ameer used Kubernetes or Kafka in work that this site does not show?',
    'The posting asks for “Comfortable speaking at conferences”. Which work shows it best?',
    'The posting asks for “Willing to travel across the region”. Which work shows it best?',
    'How far does Ameer’s experience with Tesseract OCR go in practice?',
    'How far does Ameer’s experience with Agile go in practice?'
  ]);
  assert.deepEqual(await questions(offline), [
    'Has Ameer used Kubernetes or Kafka in work that this site does not show?',
    'How far does Ameer’s experience with Tesseract OCR go in practice?',
    'How far does Ameer’s experience with Agile go in practice?',
    'Which project shows React best, and which parts did Ameer build?'
  ]);
  assert.equal(
    (await questions(offline, posting, 'ms'))[0],
    'Pernahkah Ameer menggunakan Kubernetes atau Kafka dalam kerja yang tidak dipaparkan di laman ini?'
  );

  /* the language model writes a question for each requirement: its own come first, missing ones ahead */
  const own = await questions((body) => judgedByLanguageModel(body));
  assert.equal(own.length, 5);
  assert.deepEqual(own.slice(0, 2), ['What has he done with Kubernetes?', 'What has he done with Kafka?']);

  /* a long list of missing tools stays one readable question */
  const [first] = await questions(offline, 'Requirements:\n- Kubernetes\n- Kafka\n- AWS\n- Docker\n- Terraform\n- GraphQL\n- Redis\n- MongoDB');
  assert.equal(first, 'Has Ameer used Kubernetes, Kafka, AWS, Docker, Terraform or GraphQL in work that this site does not show?');
});

test('a finished report is brought into view on a phone, unless the visitor has moved on', async () => {
  for (const [name, form, receipt, scrolls] of [
    ['the form fills the screen and the report is below it', { top: 0, bottom: 760 }, { top: 790, bottom: 1600 }, 1],
    ['form and report stand side by side', { top: 90, bottom: 760 }, { top: 90, bottom: 700 }, 0],
    ['the visitor has scrolled past the form', { top: -900, bottom: -40 }, { top: 520, bottom: 1500 }, 0]
  ]) {
    const harness = createMatcherContext({ cloud: (body) => judgedAnswer(body) });
    const { context, elements } = harness;
    elements['chat-jd-panel'].rect = form;
    elements.receipt.rect = receipt;
    await loadChat(context);
    await checkJob(harness, POSTING);
    assert.equal(elements.receipt.scrolledTo, scrolls, name);
  }
});

test('motion.js hears about a report once, after it is on the page, and not again on a language switch', async () => {
  let online = true;
  const harness = createMatcherContext({ cloud: (body) => (online ? judgedAnswer(body) : Promise.reject(new TypeError('Failed to fetch'))) });
  const { context, elements, setLanguage } = harness;
  const heard = [];
  context.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
  context.document.dispatchEvent = (event) => {
    if (event.type === 'aimeer:jd-report') heard.push([event.detail.mode, findByClass(elements['chat-jd-result'], 'jd-report').length]);
  };
  await loadChat(context);
  await checkJob(harness, POSTING);
  setLanguage('ms');
  setLanguage('en');
  assert.deepEqual(heard, [['ai', 1]]);

  online = false;
  await checkJob(harness, POSTING);
  assert.deepEqual(heard[1], ['fallback', 1]);
  assert.equal(heard.length, 2);
});

/* main.js writes these places from index.html and i18n.js, chatbot.js writes them again from its own
   phrases. Where the two disagree, the words change under the reader's eyes. */
test('the page and the script use the same words for the form and the chat, in both languages', async () => {
  const i18nContext = { window: {} };
  vm.runInNewContext(i18n, i18nContext);
  const { context, elements, statusText, setLanguage } = createChatContext({ cloudEndpoint: '' });
  await loadChat(context);
  const places = ['chat-jd-status', 'chat-jd-file-name', 'chat-jd-disclaimer'].map((id) => {
    const tag = html.match(new RegExp(`id="${id}"[^>]*data-i18n="([^"]+)"[^>]*>([^<]+)<`));
    assert.ok(tag, `${id} should hold its first words in the page`);
    return { id, key: tag[1], words: tag[2] };
  });
  for (const { id, words } of places) assert.equal(elements[id].textContent, words);
  assert.equal(statusText.textContent, html.match(/class="chat-status-text">([^<]+)</)[1]);
  assert.equal(elements['chat-input'].placeholder, html.match(/id="chat-input"[^>]*placeholder="([^"]+)"/)[1]);

  setLanguage('ms');
  for (const { id, key } of places) assert.equal(elements[id].textContent, i18nContext.window.I18N_MS[key], key);
});

test('a report sent without any chat has no empty list of questions, and asks for no summary', async () => {
  const harness = createMatcherContext({ cloud: (body) => (body.mode === 'summary' ? failure(400, { error: 'empty' }) : judgedAnswer(body)) });
  await loadChat(harness.context);
  await checkJob(harness, POSTING);
  const message = await sendReportToAmeer(harness);

  assert.match(message, /AIMeer match report: Good fit \(70%\)\./);
  assert.doesNotMatch(message, /What I asked:/, 'nothing was asked');
  assert.deepEqual(harness.cloudCalls.filter((call) => call.mode === 'summary'), [], 'and there is nothing to summarize');
});
