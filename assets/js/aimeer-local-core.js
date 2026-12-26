/* AIMeer Private mode — the pure half. No DOM, no model: which device can run the
   on-device model and how, which lines of aimeer-kb.txt a question needs, whether a
   question should reach the model at all, the prompt, and what may be shown of its reply.
   Kept here so node:test can require() it; chatbot.js drives it and aimeer-local-worker.js
   runs the model.

   The model is LFM2.5-350M (Liquid AI, built for on-device use) through Transformers.js on
   WebGPU. No browser LLM runtime runs on WebGL, and the 4-bit builds' quantized embedding
   (GatherBlockQuantized) has no kernel in ONNX Runtime's WASM CPU build, so a browser
   without WebGPU is refused rather than handed a 480 MB CPU build. A 350M model can
   follow instructions but cannot hold the whole KB, so it never sees it: it gets the
   few lines retrieval picks, and the browser answers salary and out-of-knowledge
   questions itself, the same split Clef makes for the cloud tier. It also gets facts
   wrong when it rewrites them, so most questions are answered with the file's own line. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AIMEER_LOCAL = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MODEL = {
    id: "onnx-community/LFM2.5-350M-ONNX",
    name: "LFM2.5-350M",
    /* download, MB: the dtype's weights plus tokenizer and config (≈ 3.5 MB) */
    sizeMB: { q4f16: 259, q4: 297 },
    /* Liquid's recommended settings, greedy: a near-zero temperature is greedy anyway.
       Two sentences are shown at most, and those fit in 70 tokens. */
    generation: { max_new_tokens: 70, do_sample: false, repetition_penalty: 1.05 }
  };

  /* ---------------- device gate ---------------- */
  /* env: { hasWorker, hasWasm, hasWebGPU, shaderF16, deviceMemory }. deviceMemory is
     undefined where the browser hides it (Safari, Firefox); unknown is not a reason to
     refuse. A GPU with shader-f16 gets the smaller q4f16 build; one without gets q4. */
  function evaluateGate(env) {
    env = env || {};
    var result = function (eligible, dtype, reason) {
      return { eligible: eligible, backend: eligible ? "webgpu" : null, dtype: dtype,
        sizeMB: dtype ? MODEL.sizeMB[dtype] : 0, reason: reason };
    };
    if (!env.hasWorker) return result(false, null, "no-worker");
    /* the runtime itself is WebAssembly, even when the maths runs on the GPU */
    if (!env.hasWasm) return result(false, null, "no-wasm");
    if (!env.hasWebGPU) return result(false, null, "no-webgpu");
    var mem = Number(env.deviceMemory);
    /* ≈ 260–300 MB of weights plus the runtime: a 1 GB device cannot hold it in one tab */
    if (env.deviceMemory != null && isFinite(mem) && mem < 2) return result(false, null, "low-memory");
    return result(true, env.shaderF16 ? "q4f16" : "q4", "webgpu");
  }

  /* Reads the env evaluateGate needs from a real browser. Async because the
     WebGPU adapter is; never rejects. */
  function probeEnvironment(nav, win) {
    nav = nav || {};
    win = win || {};
    var env = {
      hasWorker: typeof win.Worker === "function",
      hasWasm: typeof win.WebAssembly === "object",
      hasWebGPU: false,
      shaderF16: false,
      deviceMemory: nav.deviceMemory
    };
    if (!nav.gpu || typeof nav.gpu.requestAdapter !== "function") return Promise.resolve(env);
    return Promise.resolve().then(function () {
      return nav.gpu.requestAdapter();
    }).then(function (adapter) {
      if (adapter) {
        env.hasWebGPU = true;
        env.shaderF16 = !!(adapter.features && adapter.features.has && adapter.features.has("shader-f16"));
      }
      return env;
    }, function () { return env; });
  }

  /* ---------------- knowledge base → chunks ---------------- */
  /* headings and lines about the site or the matcher, not about Ameer: the model
     copied the JD-matcher line into an answer about years of experience */
  var SKIP_LINE = /^(FACTS ABOUT|RECRUITER EVIDENCE REGISTRY|Evidence label:|Privacy exclusions|JD matcher:)/;
  var CHUNK_MAX = 420;
  /* the lines that list projects by skill or by status: "- Projects made with React: Abbott CRM; …" */
  var INDEX = /^Index of/;
  /* A line about something that has ended or is not finished. Its words may be quoted, not rewritten: leave out
     "former", "until" or "retired" and the sentence is false. */
  var PAST = /\b(former|formerly|until|retired|in development|career)\b|\b(19|20)\d\d-((19|20)\d\d\b(?!-)|present)|\b[A-Z][a-z]{2}-[A-Z][a-z]{2} (19|20)\d\d\b|\bto (19|20)\d\d-/;

  /* Sentence ends are ". " before a capital or a digit; "Sdn. Bhd.", "Node.js" and
     "CGPA 3.03" are not. No lookbehind, for older Safari. */
  var ABBREV = /\b(sdn|bhd|dr|mr|mrs|ms|jr|sr|st|vs|e\.g|i\.e|etc|no|hons)\.$/i;
  function splitSentences(text) {
    var out = [], start = 0, re = /[.!?]+\s+(?=[A-Z0-9("'])/g, m;
    text = String(text);
    while ((m = re.exec(text))) {
      var end = m.index + m[0].replace(/\s+$/, "").length;
      if (ABBREV.test(text.slice(start, end))) continue;
      out.push(text.slice(start, end).trim());
      start = m.index + m[0].length;
    }
    if (start < text.length) out.push(text.slice(start).trim());
    return out.filter(Boolean);
  }

  /* One chunk per line or bullet, each carrying its heading ("Career history",
     "2023-present RetailAIM …") so a sentence lifted out of a long line still says
     whose it is. Long lines split at sentence ends into ≤ CHUNK_MAX pieces. */
  function chunkKb(text) {
    var chunks = [], section = "";
    /* `name` is what a line is about (a project, an employer, "Skills"); `part` counts its pieces */
    function add(name, head, piece, part, past) {
      chunks.push({ id: chunks.length, section: section, name: name, part: part, past: past, text: head + piece });
    }
    String(text || "").split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (!line || SKIP_LINE.test(line)) return;
      if (/:$/.test(line)) { section = line.slice(0, -1); return; }
      var bullet = /^- /.test(line);
      var body = bullet ? line.slice(2) : line;
      var label, rest;
      var dash = body.indexOf(" — ");
      var colon = body.indexOf(": ");
      if (bullet && dash > 0 && dash < 140) { label = body.slice(0, dash); rest = body.slice(dash + 3); }
      else if (!bullet && colon > 0 && colon < 60) { label = body.slice(0, colon); rest = body.slice(colon + 2); section = ""; }
      else { label = bullet ? section : ""; rest = body; }
      var head = label ? label + ": " : "";
      var name = label !== section ? label : INDEX.test(section) ? body.slice(0, colon) : "";
      var past = PAST.test(body);
      var piece = "", part = 0;
      /* a sentence that is itself a long list ("…; …; …") splits at its semicolons */
      var parts = [];
      splitSentences(rest).forEach(function (sentence) {
        if (sentence.length <= CHUNK_MAX) parts.push(sentence);
        else parts = parts.concat(sentence.replace(/;\s+/g, ";\n").split("\n"));
      });
      parts.forEach(function (sentence) {
        sentence = sentence.trim();
        if (!sentence) return;
        if (piece && (piece + " " + sentence).length > CHUNK_MAX) {
          add(name, head, piece, part++, past);
          piece = sentence;
        } else {
          piece = piece ? piece + " " + sentence : sentence;
        }
      });
      if (piece) add(name, head, piece, part, past);
    });
    return chunks;
  }

  /* ---------------- retrieval ---------------- */
  var STOP = ("a an and are as at be been but by can could did do does for from had has have he her his him how i if in into is it its " +
    "me my of on or our she so than that the their them then there these they this to was we were what when where which who whom why " +
    "will with would you your ameer adhwa aimeer tell know about please any some also just ever more much many good " +
    "today now current currently himself background " +
    "apa siapa bila mana bagaimana kenapa mengapa adakah ialah adalah yang dan atau di ke dari dengan untuk pada ini itu dia beliau " +
    "saya anda awak boleh tak tidak ada sudah telah akan ke lah kah pun pernah berapa tahu").split(" ");
  var STOPSET = {};
  STOP.forEach(function (w) { STOPSET[w] = true; });

  /* Visitors ask in words the KB does not use. Each entry adds the KB's own words. */
  var SYNONYMS = {
    school: "education spm smk diploma", study: "education diploma bachelor uitm", studied: "education diploma bachelor uitm",
    university: "education uitm bachelor diploma", degree: "bachelor education uitm", qualification: "education diploma bachelor",
    college: "education uitm diploma", cgpa: "education cgpa", gpa: "education cgpa",
    job: "career developer", jobs: "career developer", work: "career developer projects", worked: "career developer",
    career: "career history", employer: "career employers", company: "career employers", companies: "career employers",
    previous: "before employers", previously: "before employers", earlier: "before employers",
    current: "present retailaim", now: "present retailaim", currently: "present retailaim",
    about: "identity specialist", who: "identity specialist", himself: "identity specialist", background: "identity specialist",
    role: "developer specialist designation", title: "designation specialist",
    born: "origins born dungun", age: "born 1992", old: "born 1992", hometown: "origins dungun terengganu",
    live: "based shah alam", lives: "based shah alam", located: "based shah alam", location: "based shah alam",
    contact: "contact email linkedin whatsapp", email: "contact email", reach: "contact email", hire: "contact",
    phone: "contact mobile", mobile: "mobile flutter android ios", app: "mobile flutter android ios apps", apps: "mobile flutter android ios",
    skill: "skills", skills: "skills", stack: "skills", tech: "skills", technologies: "skills", tools: "skills", programming: "skills",
    languages: "languages skills", production: "live",
    frontend: "react svelte typescript", backend: "asp net core fastapi laravel", cloud: "azure", database: "sql server postgresql",
    ai: "vision claude codex", machine: "vision neural", learning: "vision neural",
    government: "government agencies", experience: "years tenure",
    speak: "languages english bahasa", speaks: "languages english bahasa", spoken: "languages english bahasa",
    available: "notice period", availability: "notice period", start: "notice period", join: "notice period",
    cv: "resume"
  };
  /* Bahasa Melayu questions reach an English KB through these, at full weight: a
     translation is the question's own meaning, not a loosening of it. */
  var TRANSLATIONS = {
    sekolah: "education spm smk", belajar: "education diploma bachelor", universiti: "education uitm", ijazah: "bachelor education",
    kerja: "career developer", bekerja: "work", syarikat: "career employers", sebelum: "before", jawatan: "designation developer", kemahiran: "skills",
    lahir: "born origins", tinggal: "based shah alam", hubungi: "contact email", pengalaman: "years tenure",
    projek: "projects", sistem: "systems", kerajaan: "government agencies", telefon: "mobile", aplikasi: "apps mobile",
    pendidikan: "education", asal: "origins", sekarang: "present retailaim", siapa: "identity specialist",
    tahun: "years", bina: "build", membina: "build"
  };

  function stem(word) {
    if (word.length > 5 && /ing$/.test(word)) return word.slice(0, -3);
    if (word.length > 4 && /ed$/.test(word)) return word.slice(0, -2);
    if (word.length > 3 && /s$/.test(word) && !/ss$/.test(word)) return word.slice(0, -1);
    return word;
  }

  function tokens(text) {
    return (String(text || "").toLowerCase().match(/[a-z0-9][a-z0-9+#.]*[a-z0-9+#]|[a-z0-9]/g) || [])
      .filter(function (w) { return !STOPSET[w] && (w.length > 1 || /\d/.test(w)); })
      .map(stem);
  }

  var ABOUT_PROJECTS = /\b(projects?|systems?|apps?|sites?)\b/i;

  /* The question's own words (and their Malay-to-English translations) count in full;
     the KB words its synonyms add count half, so a synonym alone does not outweigh them. */
  function queryTerms(question) {
    var terms = tokens(question).map(function (w) { return { w: w, weight: 1 }; });
    var own = {};
    terms.forEach(function (t) { own[t.w] = true; });
    String(question || "").toLowerCase().split(/[^a-z0-9+#.]+/).forEach(function (w) {
      if (TRANSLATIONS[w]) tokens(TRANSLATIONS[w]).forEach(function (x) { if (!own[x]) { own[x] = true; terms.push({ w: x, weight: 1 }); } });
    });
    /* "where does he live" asks for a town; "which projects are live" does not */
    var aboutProjects = ABOUT_PROJECTS.test(question);
    String(question || "").toLowerCase().split(/[^a-z0-9+#.]+/).forEach(function (w) {
      if (w === "live" && aboutProjects) return;
      if (SYNONYMS[w]) tokens(SYNONYMS[w]).forEach(function (x) { if (!own[x]) { own[x] = true; terms.push({ w: x, weight: 0.5 }); } });
    });
    return terms;
  }

  /* Builds a BM25 index once per KB text. */
  function buildIndex(chunks) {
    var df = {}, docs = chunks.map(function (c) {
      var tf = {}, list = tokens(c.text + " " + (c.section || ""));
      list.forEach(function (w) { tf[w] = (tf[w] || 0) + 1; });
      Object.keys(tf).forEach(function (w) { df[w] = (df[w] || 0) + 1; });
      var name = {};
      tokens(c.name).forEach(function (w) { name[w] = true; });
      return { chunk: c, tf: tf, len: list.length, name: name, isIndex: INDEX.test(c.section || "") };
    });
    var avg = docs.reduce(function (s, d) { return s + d.len; }, 0) / Math.max(1, docs.length);
    return { docs: docs, df: df, avg: avg || 1, n: docs.length, lists: listsOf(chunks) };
  }

  /* A word of the question that is in a line's own name counts again: "the Abbott CRM" means the Abbott
     line, not the many short lines that mention it. The first piece of a line says what the thing is, so
     it gets all of that and the later pieces half.
     The index lines name several projects each. They are the answer to "which projects…", and otherwise
     they would crowd out the one project that was asked about. */
  var SEVERAL = /\b(which|what|list|how many|any|all|other|mana|senarai|berapa)\b.*\b(projects|systems|apps|applications|sites|projek|sistem|aplikasi)\b|\bprojek (mana|apa)\b|\bin development\b/i;

  function score(index, doc, terms, several) {
    var k1 = 1.2, b = 0.75, s = 0, seen = {};
    terms.forEach(function (term) {
      var w = term.w;
      if (seen[w] || !doc.tf[w]) return;
      seen[w] = true;
      var idf = Math.log(1 + (index.n - index.df[w] + 0.5) / (index.df[w] + 0.5));
      var f = doc.tf[w];
      s += term.weight * idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * doc.len / index.avg));
      if (doc.name[w] && term.weight === 1) s += idf * (doc.chunk.part ? 0.5 : 1);
    });
    return doc.isIndex ? s * (several ? 1.75 : 0.6) : s;
  }

  /* The top-k chunks for a question, best first, with their scores. */
  function retrieve(index, question, k) {
    var terms = queryTerms(question), several = SEVERAL.test(question);
    if (!terms.length) return [];
    return index.docs.map(function (d) { return { chunk: d.chunk, score: score(index, d, terms, several) }; })
      .filter(function (h) { return h.score > 0; })
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, k || 4);
  }

  /* ---------------- answers in the file's own words ---------------- */
  /* Words that say "a project", "made" or "how long", not which one or with what. */
  var PLAIN = setOf("he his ameer project projects system systems app apps application applications website site sites platform platforms " +
    "work works worked working build builds built building develop developed developing developer development make made create created " +
    "use used uses using run runs running include includes including experience experienced know knows familiar known done " +
    "publish published release released ship shipped launch launched download need needs want wants write writes writing written wrote " +
    "still also well such both several various list based name called help helped part role long year years month months next soon " +
    "immediately speak speaks projek sistem aplikasi senarai menggunakan");

  function setOf(words) {
    var set = {};
    tokens(words).forEach(function (w) { set[w] = true; });
    return set;
  }
  function meets(set) { return function (ways) { return ways.some(function (w) { return set[w]; }); }; }

  /* What a question is about: its words, each with the words the file may use for the same thing. */
  function wordsOf(question) {
    /* "which projects are live" does not ask for a town */
    var raw = String(question || "").toLowerCase().split(/[^a-z0-9+#.]+/).filter(function (r) { return r !== "live" || !ABOUT_PROJECTS.test(question); });
    return tokens(question).map(function (w) {
      var ways = [w];
      raw.forEach(function (r) { if (stem(r) === w) ways = ways.concat(tokens(SYNONYMS[r]), tokens(TRANSLATIONS[r])); });
      return ways;
    });
  }
  /* asked about several projects, a status is a subject: "What is still in development?" */
  var STATUS = setOf("live development retired");
  function subjectsOf(question) {
    var several = SEVERAL.test(question);
    return wordsOf(question).filter(function (ways) { return !meets(PLAIN)(ways) || (several && meets(STATUS)(ways)); });
  }

  /* One line of the file as a visitor should read it: a project's fields each on a line of their own, a list
     with commas. The first line about him, and lines without a name, need no heading. */
  function read(text, name) {
    return (name && name !== "Identity" ? text : text.replace(/^[^:]*: /, ""))
      .replace(/;\s*$/, ".").replace(/;\s+/g, ", ")
      .replace(/ (For|His part|Made with|Status): /g, "\n$1: ")
      .replace(/(\nStatus: .*?\.) (?=[A-Z0-9])/, "$1\n");
  }

  /* Every list of projects the file can give: its own index lines, and one for each tool that a project was
     "Made with". Complete by construction, where a small model leaves names out or adds its own. */
  function listsOf(chunks) {
    var lists = [], tools = {};
    chunks.forEach(function (c) {
      if (INDEX.test(c.section || "")) {
        lists.push({ has: meets(setOf(c.name)), status: tokens(c.name).some(function (w) { return STATUS[w]; }), text: read(c.text) });
        return;
      }
      var made = / Made with: (.+?)\.(?: |$)/.exec(c.text);
      if (made) made[1].split(", ").forEach(function (tool) { (tools[tool] = tools[tool] || []).push(c.name); });
    });
    Object.keys(tools).forEach(function (tool) {
      lists.push({ has: meets(setOf(tool)), tool: true, text: "Projects made with " + tool + ": " + tools[tool].join(", ") + "." });
    });
    return lists;
  }

  /* The lists that together cover everything asked, or "". Status words count only when the question is about
     projects: "Where does he live?" is not. */
  function listed(index, question, asked) {
    var aboutProjects = SEVERAL.test(question);
    var lists = index.lists.filter(function (list) { return (aboutProjects || !list.status) && asked.some(list.has); });
    var whole = lists.filter(function (list) { return asked.every(list.has); });
    if (whole.length) lists = whole;
    else if (!asked.every(function (ways) { return lists.some(function (list) { return list.has(ways); }); })) return "";
    var own = lists.filter(function (list) { return !list.tool; });
    /* the file's own list for a skill is the wider one (".NET" also covers ASP.NET), so it replaces the tools' */
    if (own.length && asked.every(function (ways) { return own.some(function (list) { return list.has(ways); }); })) lists = own;
    return lists.slice(0, 4).map(function (list) { return list.text; }).join("\n");
  }

  /* The one line a question is about: best when its name covers everything asked, then when name and text
     together do, then when its name holds any of it. "" when no line is: "Is he an astronaut?" finds lines,
     but none that Ameer would give as the answer. */
  var ANSWER_MAX = 640;
  function lineAbout(index, asked, hits) {
    var notList = function (c) { return !INDEX.test(c.section || ""); };
    var found = hits.map(function (h) { return h.chunk; }).filter(notList);
    var all = index.docs.map(function (d) { return d.chunk; }).filter(notList);
    var named = function (c) { return meets(setOf(c.name)); };
    var whole = found.concat(all).filter(function (c) { return asked.length && asked.every(named(c)); })[0];
    var part = found.filter(function (c) { return asked.every(meets(setOf(c.text))); })[0];
    var best = whole || part || found.filter(function (c) { return asked.some(named(c)); })[0];
    if (!best) return "";
    /* asked for by name: from the start of the line, with as much of it as a chat bubble can hold */
    var byName = asked.some(named(best)), from = best === part && !whole ? best.id : best.id - best.part;
    var text = read(index.docs[from].chunk.text, best.name);
    for (var i = from + 1; byName && i < index.docs.length && index.docs[i].chunk.name === best.name; i += 1) {
      var more = read(index.docs[i].chunk.text, best.name).replace(best.name + ": ", "");
      if (text.length + more.length > ANSWER_MAX) break;
      text += (/\n/.test(text) ? "\n" : " ") + more;
    }
    return text;
  }

  /* "Is it live?", "And before that?": a question that leans on the one before it. Only such a question brings
     the previous turn along; shown both, a 350M model runs two subjects together. */
  function leansBack(question) {
    /* "projects that use Flutter" and "this site" point at nothing said before */
    var text = String(question || "").replace(/\b(projects?|systems?|apps?|things?|work|anything) that\b|\bthis (site|page|website|portfolio)\b/gi, " ");
    return /\b(it|its|that|this|those|these|them|they|ones?|itu|ini|tersebut)\b/i.test(text) || !queryTerms(text).length;
  }

  /* A bare "yes" cannot be checked against the file, so the model is not asked for one. */
  var YES_NO = /^\W*((and|so|but|dan)\s+)?(is|are|was|were|do|does|did|has|have|had|can|could|will|would|should|adakah|pernahkah|bolehkah|masihkah)\s+(?!you\b)/i;
  /* the file says what he did, not why */
  var WHY = /^\W*((and|so|but|dan)\s+)?(why|kenapa|mengapa)\b/i;

  /* What happens to a question before any model runs. previous is the last turn as two messages, or [].
       { action: "salary" }                   curated copy answers it
       { action: "handoff", topic }           a prepared answer on that topic, or Ameer himself
       { action: "answer", reply }            the file answers it, in its own words
       { action: "answer", messages, … }      no line covers it: the model tries, and settle() has the last word */
  function plan(index, question, previous, identity, salaryPattern) {
    if (salaryPattern && salaryPattern.test(String(question || "").toLowerCase())) return { action: "salary", reply: "" };
    var before = previous && previous.length && leansBack(question) ? previous : [];
    var query = before.length ? question + " " + before[0].content : question;
    var asked = subjectsOf(query), hits = retrieve(index, query, 4);
    var known = asked.filter(meets(index.df)).length;
    var miss = { action: "handoff", reply: "", topic: topicOf(question) };
    /* "Which projects used Kubernetes?" finds plenty about projects and nothing about Kubernetes */
    if (!hits.length || WHY.test(question) || known * 2 < asked.length) return miss;

    var line = lineAbout(index, asked, hits);
    /* "How long has he been a developer?": about him, and nothing in particular */
    if (!asked.length) return { action: "answer", reply: tokens(query).length || !line ? read(identity) : line };
    /* "How many years of .NET?" has a line of its own; every other question about a tool gets the projects */
    var years = /\b(years?|long|since|tahun|lama)\b/i.test(query) && /^Years with/.test(line);
    var reply = (years ? "" : listed(index, query, asked)) || line;
    if (reply) return { action: "answer", reply: reply };
    /* a small model can't be trusted with a list or a verdict */
    if (YES_NO.test(question) || SEVERAL.test(question)) return miss;
    return { action: "answer", reply: "", topic: miss.topic, asked: asked, messages: buildMessages(question, hits, identity, before),
      chunks: [{ name: "", text: identity }].concat(hits.map(function (h) { return h.chunk; })) };
  }

  /* After the model: its words where the file bears them out, else as a miss. */
  function settle(raw, planned) {
    var reply = checked(raw, planned.chunks, planned.asked);
    return { action: reply ? "answer" : "handoff", reply: reply, topic: planned.topic };
  }

  /* The words that say what a missed question was about, for the prepared answers to match: "Who won the match?"
     is not a question about who Ameer is. A "why" has no topic; no prepared answer gives reasons. */
  function topicOf(question) {
    return WHY.test(question) ? "" : String(question || "").toLowerCase().split(/[^a-z0-9+#.\u00e0-\u024f-]+/)
      .filter(function (w) { return w && !STOPSET[w]; }).join(" ");
  }

  /* ---------------- prompt ---------------- */
  /* Tried on the live model against fifteen visitor questions (2026-10-03): the facts in
     the system turn with four chunks gave the most natural, most accurate answers. Fewer
     facts made it invent more, not less; facts in the user turn, or an instruction to
     "name only what the facts name", made it answer in bare nouns. What it still invents
     is caught by checked(), not by more prompt. */
  var PERSONA =
    "You are AIMeer, the assistant on Ameer Adhwa's portfolio website. Speak about Ameer in the third person, " +
    "warmly and professionally. Answer using ONLY the facts below, in English, in 1-3 short sentences. " +
    "If the facts do not answer the question, say you do not have that information and suggest asking Ameer directly. " +
    "Never invent projects, employers, dates, numbers or links.";

  /* identity: the always-on first line, so "who is he" style questions have an anchor */
  function buildMessages(question, hits, identity, history) {
    var facts = [];
    if (identity) facts.push(identity);
    hits.forEach(function (h) { if (h.chunk.text !== identity) facts.push(h.chunk.text); });
    var system = PERSONA + "\n\nFACTS:\n" + facts.map(function (f) { return "- " + f; }).join("\n");
    var messages = [{ role: "system", content: system }];
    (history || []).slice(-2).forEach(function (m) {
      if (m && (m.role === "user" || m.role === "assistant") && m.content) messages.push({ role: m.role, content: String(m.content) });
    });
    messages.push({ role: "user", content: String(question) });
    return messages;
  }

  /* ---------------- what may be shown of a reply ---------------- */
  var DENIES = /\b(no|not|never|without|cannot)\b|n[\u2019']t\b/i;

  /* A finished sentence is shown where ONE sentence of the file holds every word in it that matters, names and
     numbers included. Checked against all the lines together, it joined a diploma to the wrong campus. Lines
     about the past don't count (see PAST), nor does a denial: the file says what he did, not what he didn't.
     It also has to mention something that was asked. Two sentences at most. "" when nothing is left. */
  function checked(raw, chunks, asked) {
    var facts = [];
    chunks.forEach(function (c) {
      if (c.past) return;
      splitSentences(c.text).forEach(function (sentence) { facts.push(setOf((c.name || "") + " " + sentence)); });
    });
    var text = String(raw || "").replace(/^\s*(AIMeer|Assistant|Answer)\s*:\s*/i, "").replace(/[*`_]+/g, "").replace(/\s+/g, " ").trim();
    return splitSentences(text).filter(function (sentence) {
      if (!/[.!?]["')]?$/.test(sentence) || DENIES.test(sentence)) return false;
      var words = tokens(sentence).filter(function (w) { return !PLAIN[w]; });
      return asked.some(meets(setOf(sentence))) &&
        facts.some(function (fact) { return words.every(function (w) { return fact[w]; }); });
    }).slice(0, 2).join(" ");
  }

  return {
    MODEL: MODEL,
    evaluateGate: evaluateGate,
    probeEnvironment: probeEnvironment,
    chunkKb: chunkKb,
    buildIndex: buildIndex,
    retrieve: retrieve,
    buildMessages: buildMessages,
    subjectsOf: subjectsOf,
    plan: plan,
    checked: checked,
    settle: settle
  };
});
