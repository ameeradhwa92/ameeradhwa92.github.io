const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const core = require('../assets/js/aimeer-local-core.js');
const kb = fs.readFileSync(path.join(__dirname, '..', 'assets', 'data', 'aimeer-kb.txt'), 'utf8');
const chatbot = fs.readFileSync(path.join(__dirname, '..', 'assets', 'js', 'chatbot.js'), 'utf8');
const SALARY_KEYS = new RegExp(chatbot.match(/var SALARY_KEYS = \/(.+)\/;/)[1]);

const chunks = core.chunkKb(kb);
const index = core.buildIndex(chunks);
const identity = chunks.find((c) => /^Identity: /.test(c.text)).text;
const top = (question) => core.retrieve(index, question, 4).map((h) => h.chunk.text);
const plan = (question, previous = []) => core.plan(index, question, previous, identity, SALARY_KEYS);
/* the last turn, as chatbot.js keeps it */
const after = (question) => [{ role: 'user', content: question }, { role: 'assistant', content: plan(question).reply }];

test('the gate needs WebGPU, and picks the smaller build when the GPU has shader-f16', () => {
  const base = { hasWorker: true, hasWasm: true, hasWebGPU: true };
  assert.deepEqual(core.evaluateGate({ ...base, shaderF16: true }),
    { eligible: true, backend: 'webgpu', dtype: 'q4f16', sizeMB: 259, reason: 'webgpu' });
  assert.equal(core.evaluateGate({ ...base, shaderF16: false }).dtype, 'q4');
  assert.equal(core.evaluateGate({ ...base, shaderF16: false }).sizeMB, 297);
  assert.equal(core.evaluateGate({ ...base, hasWebGPU: false }).reason, 'no-webgpu');
  assert.equal(core.evaluateGate({ ...base, hasWorker: false }).reason, 'no-worker');
  assert.equal(core.evaluateGate({ ...base, hasWasm: false }).reason, 'no-wasm');
  assert.equal(core.evaluateGate({ ...base, deviceMemory: 1 }).reason, 'low-memory');
  assert.equal(core.evaluateGate({ ...base, deviceMemory: 2 }).eligible, true);
  assert.equal(core.evaluateGate({ ...base }).eligible, true, 'a hidden deviceMemory is not a refusal');
});

test('probeEnvironment reads the adapter and never rejects', async () => {
  const win = { Worker: function () {}, WebAssembly: {} };
  const f16 = await core.probeEnvironment({ gpu: { requestAdapter: () => Promise.resolve({ features: new Set(['shader-f16']) }) } }, win);
  assert.equal(f16.hasWebGPU, true);
  assert.equal(f16.shaderF16, true);
  const none = await core.probeEnvironment({ gpu: { requestAdapter: () => Promise.resolve(null) } }, win);
  assert.equal(none.hasWebGPU, false);
  const broken = await core.probeEnvironment({ gpu: { requestAdapter: () => Promise.reject(new Error('lost')) } }, win);
  assert.equal(broken.hasWebGPU, false);
  const old = await core.probeEnvironment({}, {});
  assert.deepEqual([old.hasWorker, old.hasWasm, old.hasWebGPU], [false, false, false]);
});

test('the KB chunks into short labelled lines, without headings or site meta', () => {
  assert.ok(chunks.length > 20, `expected a chunk per fact, got ${chunks.length}`);
  for (const c of chunks) {
    assert.ok(c.text.length <= 520, `chunk too long for a small model: ${c.text.slice(0, 80)}`);
    assert.doesNotMatch(c.text, /^(FACTS ABOUT|RECRUITER EVIDENCE|Evidence label:|Privacy exclusions|JD matcher:)/);
  }
  assert.ok(chunks.some((c) => /^Identity: /.test(c.text)));
  /* abbreviations and decimals are not sentence ends */
  assert.ok(chunks.some((c) => /Sdn\. Bhd\./.test(c.text)));
  assert.ok(chunks.some((c) => /CGPA 3\.03/.test(c.text)));
  /* a piece cut from a long project line still says which project it is about */
  const downloads = chunks.filter((c) => /100,000 downloads/.test(c.text));
  assert.ok(downloads.length && downloads.every((c) => /^SIRIM Check Your Label: /.test(c.text)));
});

test('retrieval finds the line a visitor question is about, in English or Bahasa Melayu', () => {
  assert.match(top('Does he know Flutter?').join('\n'), /Flutter/);
  assert.match(top('What did Ameer build for Abbott?').join('\n'), /Abbott/);
  assert.match(top('Where was he born?')[0], /^Origins: born 1992 in Dungun/);
  assert.match(top('Where did he study?').join('\n'), /UiTM/);
  assert.match(top('How can I contact him?')[0], /ameeradhwa92@gmail\.com/);
  assert.match(top('Tell me about him')[0], /^Identity: /);
  assert.match(identity, /^Identity: .* at RetailAIM Malaysia, based in Shah Alam/, 'the first line says where he works');
  assert.match(top('What is RetailAIM IR?')[0], /RetailAIM/);
  assert.match(top('Di mana beliau belajar?').join('\n'), /UiTM/);
  assert.match(top('Apa kemahiran beliau?')[0], /^Skills: /);
  /* questions about several projects find the index lines, not one project */
  assert.match(top('Which projects used Flutter?').join('\n'), /Projects made with Flutter: SIRIM Check Your Label; Senai Airport City/);
  assert.match(top('Which projects are live?').join('\n'), /Projects live and public: /);
  assert.match(top('What payment systems has he built?')[0], /Projects that take or make payments/);
  assert.match(top('Where does he live?')[0], /Shah Alam/);
});

test('a question about one project finds that project first, not the lists that mention it', () => {
  assert.match(top('What did he do on the Abbott CRM?')[0], /^Abbott CRM: Promoters/);
  assert.match(top('What did Ameer build for Abbott?')[0], /^Abbott CRM: Promoters/);
  assert.match(top('What is Check Your Label?')[0], /^SIRIM Check Your Label: Tells/);
  assert.match(top('What did he build for SPAN?')[0], /^SPAN eCLAPS: /);
  assert.match(top('What is shelf image recognition?')[0], /^Shelf image recognition: Finds/);
  assert.match(top('Apa itu eCAF?')[0], /^Kastam eCAF: /);
  assert.match(top('What was his role at TRM Nett?')[0], /^2015-2023 TRM Nett Systems/);
  assert.match(top('Which projects are retired?')[0], /Projects retired: /);
  assert.match(top('What is still in development?')[0], /Projects in development: /);
});

/* Question, and what the answer has to say. None of these needs the model. */
const ANSWERED_BY_THE_FILE = [
  /* one project: its line, from the start, with its fields on lines of their own */
  ['What did he do on the Abbott CRM?', /^Abbott CRM: Promoters .*\nFor: Abbott Nutrition\.\nHis part: main developer of the 2026 rebuild\.\nMade with: React, .*\nStatus: live, private\.\n/],
  ['Is he still working on RetailAIM Plus?', /His part: former main developer, now a consultant/],
  ['Is Service 73 live?', /^Service 73: [^]*Status: retired/],
  ['What was his role in eCLAPS?', /^SPAN eCLAPS: [^]*His part: developer/],
  ['What did he build for customs?', /^Kastam eCAF: /],
  ['Has he published apps on the App Store?', /App Store|both stores/],
  /* lists: the file's own, and one for every tool a project was made with */
  ['Which projects used Flutter?', /^Projects made with Flutter: SIRIM Check Your Label, Senai Airport City free zone\.$/],
  ['Which projects used React and Python?', /^Projects made with React: .*\nProjects made with Python: /],
  ['Does he know C#?', /^Projects made with C#: Abbott CRM, RetailAIM Plus, Promoter Payment System, BackOffice and QuickView\.$/],
  ['Has he written stored procedures?', /^BackOffice and QuickView: .*T-SQL stored procedures/s],
  ['Has he worked with Web Forms?', /^Projects made with ASP\.NET Web Forms: BackOffice and QuickView\.$/],
  ['Has he worked with Kotlin?', /^Projects made with Kotlin: Motorola Solutions public safety app\.$/],
  ['Which projects used SQL Server?', /^Projects made with SQL Server: [^\n]*$/],
  ['Which projects are live?', /^Projects live and public: .*\nProjects live but private: /],
  ['What is still in development?', /^Projects in development: Shelf image recognition, Plus BackOffice\.$/],
  ['Has he worked with government agencies?', /^Projects for government agencies and ports: /],
  ['Adakah beliau tahu Flutter?', /^Projects made with Flutter: /],
  ['Projek apa yang beliau bina untuk kerajaan?', /^Projects for government agencies and ports: /],
  /* the career, without mixing up its parts */
  ['Is he still at TRM Nett?', /^2015-2023 TRM Nett Systems/],
  ['What does he do now?', /^2023-present RetailAIM Malaysia/],
  ['Where did he work before RetailAIM?', /Before that: NCS Global Technology .* TRM Nett Systems .* MyEMRO/],
  ['Which companies has he worked for?', /^Employers in short: RetailAIM Malaysia since August 2023/],
  ['How many years of .NET does he have?', /^Years with \.NET: in use since 2015/],
  ['How many years of experience does he have?', /more than 12 years/],
  ['Berapa tahun pengalaman beliau?', /more than 12 years/],
  /* about him */
  ['Who is he?', /^Full Stack Web Specialist at RetailAIM Malaysia/],
  ['Where does he live?', /based in Shah Alam/],
  ['Where did he study?', /^Education: .*UiTM Dungun 2010-2013.*UiTM Shah Alam 2013-2016/],
  ['What are his skills?', /^Skills: C#, TypeScript/],
  ['What programming languages does he know?', /^Skills: C#, TypeScript/],
  ['What is his tech stack?', /^Skills: C#, TypeScript/],
  ['What languages does he speak?', /^Languages: Bahasa Malaysia \(native\), English \(professional\)\.$/],
  ['Is he available immediately?', /notice period: three months/],
  ['What is his notice period?', /^Stated contractual notice period: three months after confirmation\.$/],
  ['How can I contact him?', /^Contact: ameeradhwa92@gmail\.com/],
  ['How old is he?', /^Origins: born 1992/],
  ['Has he worked with AI?', /^Projects with computer vision: Shelf image recognition/],
  ['What AI tools does he use?', /two AI coding tools, Claude Code and Codex, on shelf image recognition/]
];

test('the file answers most questions in its own words, without the model', () => {
  for (const [question, expected] of ANSWERED_BY_THE_FILE) {
    const planned = plan(question);
    assert.equal(planned.action, 'answer', question);
    assert.ok(!planned.messages, `${question}: no model`);
    assert.match(planned.reply, expected, question);
    assert.ok(planned.reply.length <= 900, `${question}: ${planned.reply.length} characters is too long for a chat bubble`);
  }
});

test('salary, what the file does not say, and every why go to the prepared answers or to Ameer', () => {
  assert.equal(plan('What is his expected salary?').action, 'salary');
  assert.equal(plan('Berapa gaji yang dia mahu?').action, 'salary');
  ['Does he know Kubernetes?', 'Which projects used React and Kubernetes?', 'Is he a Kubernetes expert?', 'Has he led a team?', 'Does he speak Mandarin?',
    'Is he willing to relocate?', 'What is his favourite food?', "what's the weather today", 'Who won the match last night?', 'Can you write me a poem?']
    .forEach((question) => assert.equal(plan(question).action, 'handoff', question));
  assert.equal(plan('What is his latest project?').topic, 'latest project', 'the prepared answers match on what was asked');
  assert.equal(plan('Who won the match last night?').topic, 'won match last night', '"who" is not a question about who he is');
  const why = plan('Why did he leave TRM Nett?');
  assert.deepEqual([why.action, why.topic], ['handoff', '']);
});

test('only a question that leans on the last one brings it along', () => {
  assert.match(plan('Is it live?', after('What did he do on the Abbott CRM?')).reply, /^Abbott CRM: [^]*Status: live, private/);
  assert.match(plan('Is it live?', after('What is Service 73?')).reply, /^Service 73: [^]*Status: retired/);
  assert.match(plan('And before that?', after('What did he do at NCS?')).reply, /Before that: .*TRM Nett Systems/);
  /* these stand on their own */
  assert.match(plan('Who is he?', after('What did he do on the Abbott CRM?')).reply, /^Full Stack Web Specialist/);
  assert.match(plan('Any projects that use Flutter?', after('What did he do on the Abbott CRM?')).reply, /^Projects made with Flutter: /);
  assert.equal(plan('Does he know Kubernetes?', after('Does he know React?')).action, 'handoff');
});

test('the model gets what no line covers, and its words are shown only where one sentence of the file bears them out', () => {
  const planned = plan('How much notice does he have to give?');
  assert.equal(planned.reply, '');
  assert.match(planned.messages[0].content, /notice period: three months/);
  const shown = (raw) => core.settle(raw, planned).reply;
  assert.equal(shown('Ameer has a contractual notice period of three months after confirmation.'),
    'Ameer has a contractual notice period of three months after confirmation.');
  assert.equal(shown('The notice period is three months after confirmation. He has also worked on'),
    'The notice period is three months after confirmation.', 'a cut-off tail goes');
  assert.equal(shown('His notice period is one month.'), '', 'a wrong number');
  assert.equal(shown('He does not have a notice period.'), '', 'a denial');
  assert.equal(shown('He is based in Shah Alam, Malaysia.'), '', 'true, but not what was asked');
  assert.equal(shown('The provided context does not specify that.'), '');
  assert.deepEqual(core.settle('', planned), { action: 'handoff', reply: '', topic: 'notice give' }, 'a model that failed is a miss');

  /* each of these uses words the file has, joined into something false */
  const checked = (raw) => core.checked(raw, chunks, core.subjectsOf(raw));
  assert.equal(checked('He is the main developer of RetailAIM Plus.'), '', 'the line says "former"');
  assert.equal(checked('He works at TRM Nett Systems.'), '', 'that job ended in 2023');
  assert.equal(checked('Service 73 is live.'), '', 'it is retired');
  assert.equal(checked('He has a diploma in Computer Science from UiTM Shah Alam.'), '', 'the diploma is from Dungun');
  assert.equal(checked('AIMeer: He uses **Claude Code** and Codex. He uses GitHub Copilot.'), 'He uses Claude Code and Codex.');
});

test('the prompt carries the persona, the retrieved facts and the last turn only', () => {
  const hits = core.retrieve(index, 'Does he know Flutter?', 4);
  const history = [{ role: 'user', content: 'one' }, { role: 'assistant', content: 'two' }, { role: 'user', content: 'three' }, { role: 'assistant', content: 'four' }];
  const messages = core.buildMessages('Does he know Flutter?', hits, identity, history);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /ONLY the facts below/);
  assert.match(messages[0].content, /FACTS:\n- Identity: /);
  assert.match(messages[0].content, /Flutter/);
  assert.deepEqual(messages.slice(1).map((m) => m.content), ['three', 'four', 'Does he know Flutter?']);
});
