(function (global) {
  "use strict";

  var MAX_FILE_BYTES = 10 * 1024 * 1024;
  var MAX_EXTRACTED_CHARS = 60000;
  var deps = { pdfjsLib: null, JSZip: null };
  var loadPromises = { pdfjsLib: null, JSZip: null };
  /* Only the four canonical values on the right carry meaning downstream: jd-matcher.js harvests
     generic requirement lines from "Required Skills"/"Preferred Skills"/"Years of Experience" and
     skips "Responsibilities", "Company Context" and "Administrative" entirely. The left-hand keys
     are just the wordings real postings use — narrative headings ("The role", "What you'll be
     doing", "Bonus points", "How we work") are as common as the "Required Skills:" style this
     table originally assumed, and a posting whose headings all miss collapses into one anonymous
     section where every prose sentence becomes a phantom requirement. Add wordings freely; add a
     new canonical value only alongside the matcher rule that consumes it. */
  var HEADING_ALIASES = {
    "required skills": "Required Skills",
    "required qualifications": "Required Skills",
    "required": "Required Skills",
    "requirements": "Required Skills",
    "requirement": "Required Skills",
    "requirment": "Required Skills",
    "what you need to have": "Required Skills",
    "what you should have": "Required Skills",
    "personal attributes": "Required Skills",
    "syarat lantikan": "Required Skills",
    "syarat syarat kelayakan": "Required Skills",
    "syarat syarat lantikan": "Required Skills",
    "what would be great to have": "Preferred Skills",
    "great to have": "Preferred Skills",
    "seniority level": "Administrative",
    "employment type": "Administrative",
    "job function": "Administrative",
    "industries": "Administrative",
    "equal opportunity": "Company Context",
    "equal opportunities": "Company Context",
    "equal opportunity employer": "Company Context",
    "must have": "Required Skills",
    "must haves": "Required Skills",
    "qualifications": "Required Skills",
    "minimum qualifications": "Required Skills",
    "basic qualifications": "Required Skills",
    "what we are looking for": "Required Skills",
    "what we're looking for": "Required Skills",
    "who you are": "Required Skills",
    "about you": "Required Skills",
    "skills and experience": "Required Skills",
    "what we need": "Required Skills",
    "what you need": "Required Skills",
    "what you will need": "Required Skills",
    "what you'll need": "Required Skills",
    "what do you need": "Required Skills",
    "what we expect": "Required Skills",
    "what you bring": "Required Skills",
    "what you will bring": "Required Skills",
    "what you'll bring": "Required Skills",
    "you bring": "Required Skills",
    "you have": "Required Skills",
    "you will have": "Required Skills",
    "you'll have": "Required Skills",
    "you should have": "Required Skills",
    "you must have": "Required Skills",
    "your profile": "Required Skills",
    "candidate profile": "Required Skills",
    "your background": "Required Skills",
    "your skills": "Required Skills",
    "skills": "Required Skills",
    "key skills": "Required Skills",
    "core skills": "Required Skills",
    "technical skills": "Required Skills",
    "skills required": "Required Skills",
    "skills and qualifications": "Required Skills",
    "qualifications and skills": "Required Skills",
    "qualifications and experience": "Required Skills",
    "experience and qualifications": "Required Skills",
    "experience and skills": "Required Skills",
    "requirements and qualifications": "Required Skills",
    "qualifications and requirements": "Required Skills",
    "job requirements": "Required Skills",
    "role requirements": "Required Skills",
    "position requirements": "Required Skills",
    "key requirements": "Required Skills",
    "general requirements": "Required Skills",
    "technical requirements": "Required Skills",
    "minimum requirements": "Required Skills",
    "job specification": "Required Skills",
    "job specifications": "Required Skills",
    "essential": "Required Skills",
    "essential skills": "Required Skills",
    "essential requirements": "Required Skills",
    "must have skills": "Required Skills",
    "mandatory": "Required Skills",
    "mandatory skills": "Required Skills",
    "mandatory requirements": "Required Skills",
    "ideal candidate": "Required Skills",
    "the ideal candidate": "Required Skills",
    "we are looking for": "Required Skills",
    "we're looking for": "Required Skills",
    "who we are looking for": "Required Skills",
    "who we're looking for": "Required Skills",
    "keperluan": "Required Skills",
    "keperluan jawatan": "Required Skills",
    "kelayakan": "Required Skills",
    "kelayakan minimum": "Required Skills",
    "syarat": "Required Skills",
    "syarat kelayakan": "Required Skills",
    "kemahiran": "Required Skills",
    "kemahiran diperlukan": "Required Skills",
    "kemahiran yang diperlukan": "Required Skills",
    "keperluan dan kelayakan": "Required Skills",
    "kelayakan dan keperluan": "Required Skills",
    "kelayakan dan pengalaman": "Required Skills",
    "kelayakan dan kemahiran": "Required Skills",
    "kemahiran dan pengalaman": "Required Skills",
    "preferred skills": "Preferred Skills",
    "preferred qualifications": "Preferred Skills",
    "preferred": "Preferred Skills",
    "nice to have": "Preferred Skills",
    "nice to haves": "Preferred Skills",
    "good to have": "Preferred Skills",
    "bonus": "Preferred Skills",
    "bonus points": "Preferred Skills",
    "desirable": "Preferred Skills",
    "advantageous": "Preferred Skills",
    "preferred experience": "Preferred Skills",
    "nice to have skills": "Preferred Skills",
    "good to have skills": "Preferred Skills",
    "desired": "Preferred Skills",
    "desired skills": "Preferred Skills",
    "desirable skills": "Preferred Skills",
    "bonus skills": "Preferred Skills",
    "optional": "Preferred Skills",
    "a plus": "Preferred Skills",
    "pluses": "Preferred Skills",
    "plus points": "Preferred Skills",
    "would be a plus": "Preferred Skills",
    "it would be a plus": "Preferred Skills",
    "advantage": "Preferred Skills",
    "advantages": "Preferred Skills",
    "an advantage": "Preferred Skills",
    "added advantage": "Preferred Skills",
    "added advantages": "Preferred Skills",
    "kelebihan": "Preferred Skills",
    "kelebihan tambahan": "Preferred Skills",
    "employer questions": "Administrative",
    "application questions": "Administrative",
    "your application will include the following questions": "Administrative",
    "responsibilities": "Responsibilities",
    "responsibility": "Responsibilities",
    "responsibilty": "Responsibilities",
    "key responsibilities": "Responsibilities",
    "duties": "Responsibilities",
    "the role": "Responsibilities",
    "your role": "Responsibilities",
    "about the role": "Responsibilities",
    "what you will be doing": "Responsibilities",
    "what you'll be doing": "Responsibilities",
    "what you will do": "Responsibilities",
    "what you'll do": "Responsibilities",
    "day to day": "Responsibilities",
    "job description": "Responsibilities",
    "job responsibilities": "Responsibilities",
    "main responsibilities": "Responsibilities",
    "primary responsibilities": "Responsibilities",
    "your responsibilities": "Responsibilities",
    "roles and responsibilities": "Responsibilities",
    "role and responsibilities": "Responsibilities",
    "duties and responsibilities": "Responsibilities",
    "job duties": "Responsibilities",
    "scope of work": "Responsibilities",
    "job scope": "Responsibilities",
    "job summary": "Responsibilities",
    "role overview": "Responsibilities",
    "role summary": "Responsibilities",
    "position summary": "Responsibilities",
    "about the job": "Responsibilities",
    "about this role": "Responsibilities",
    "tanggungjawab": "Responsibilities",
    "tugas dan tanggungjawab": "Responsibilities",
    "peranan dan tanggungjawab": "Responsibilities",
    "skop kerja": "Responsibilities",
    "skop tugas": "Responsibilities",
    "huraian kerja": "Responsibilities",
    "how we work": "Company Context",
    "about us": "Company Context",
    "apa yang kami tawarkan": "Company Context",
    "kami tawarkan": "Company Context",
    "who we are": "Company Context",
    "our team": "Company Context",
    "our culture": "Company Context",
    "what we offer": "Company Context",
    "benefits": "Company Context",
    "perks": "Company Context",
    "why join us": "Company Context",
    "hiring process": "Company Context",
    "interview process": "Company Context",
    "how to apply": "Company Context",
    "about the company": "Company Context",
    "about our company": "Company Context",
    "company overview": "Company Context",
    "company description": "Company Context",
    "company profile": "Company Context",
    "company background": "Company Context",
    "why us": "Company Context",
    "why work with us": "Company Context",
    "what you will get": "Company Context",
    "what you'll get": "Company Context",
    "what you get": "Company Context",
    "what's in it for you": "Company Context",
    "we offer": "Company Context",
    "compensation and benefits": "Company Context",
    "benefits and perks": "Company Context",
    "perks and benefits": "Company Context",
    "our values": "Company Context",
    "our mission": "Company Context",
    "tentang kami": "Company Context",
    "tentang syarikat": "Company Context",
    "mengenai kami": "Company Context",
    "manfaat": "Company Context",
    "faedah": "Company Context",
    /* "Tech Stack" is deliberately its own value rather than "Required Skills": a stack list names
       the technologies in play but usually disclaims that all of them are required ("You do not
       need prior experience with every technology listed above"). The matcher does not harvest
       generic lines from it, so only the technologies its alias table already knows are picked up
       — which is the whole value of the section. Leaving it unmapped would be worse than wrong:
       an unrecognized heading is swallowed by the preceding section, so a stack list that follows
       "How we work" would inherit Company Context and be skipped entirely. */
    "tech stack": "Tech Stack",
    "technology stack": "Tech Stack",
    "our stack": "Tech Stack",
    "technologies": "Tech Stack",
    "years of experience": "Years of Experience",
    "experience": "Years of Experience",
    "pengalaman": "Years of Experience",
    "pengalaman kerja": "Years of Experience"
  };
  var ALIAS_RULES = [
    { canonical: "ASP.NET Core", patterns: [/\basp\.?\s*net(?:\s*core)?\b/i, /\b\.net\b/i] },
    { canonical: "C#", patterns: [/\bc\s*sharp\b/i, /\bc#\b/i] },
    { canonical: "SQL Server", patterns: [/\bms\s*sql\b/i, /\bmicrosoft\s*sql\b/i, /\bsql\s*server\b/i] },
    { canonical: "React", patterns: [/\breact(?:\.js)?\b/i] },
    { canonical: "Azure", patterns: [/\bazure\b/i] }
  ];

  function createUserSafeError(message) {
    var error = new Error(message || "Could not read this document locally. Please paste the job description text instead.");
    error.userSafe = true;
    return error;
  }

  function getDeps() {
    return global.__JDExtractorDeps || {};
  }

  function getScriptBaseUrl() {
    var UrlCtor = global.URL || (typeof URL !== "undefined" ? URL : null);
    var currentScript = global.document && global.document.currentScript;
    var scriptUrl = currentScript && currentScript.src;
    if (!scriptUrl && global.location && global.location.href && UrlCtor) {
      scriptUrl = new UrlCtor("assets/js/jd-extractor.js", global.location.href).href;
    }
    return scriptUrl && UrlCtor ? new UrlCtor(".", scriptUrl).href : "";
  }

  function vendorUrl(relativePath) {
    var UrlCtor = global.URL || (typeof URL !== "undefined" ? URL : null);
    var baseUrl = getScriptBaseUrl();
    return UrlCtor && baseUrl ? new UrlCtor(relativePath, baseUrl).href : relativePath;
  }

  function configurePdfJs(module) {
    if (module && module.GlobalWorkerOptions) {
      module.GlobalWorkerOptions.workerSrc = vendorUrl("../vendor/pdfjs/pdf.worker.min.mjs");
    }
    return module;
  }

  function loadPdfJs() {
    var injected = getDeps().pdfjsLib;
    if (injected) return Promise.resolve(configurePdfJs(injected));
    if (deps.pdfjsLib) return Promise.resolve(deps.pdfjsLib);
    if (loadPromises.pdfjsLib) return loadPromises.pdfjsLib;
    loadPromises.pdfjsLib = import(vendorUrl("../vendor/pdfjs/pdf.min.mjs")).then(function (module) {
      deps.pdfjsLib = configurePdfJs(module);
      return deps.pdfjsLib;
    });
    return loadPromises.pdfjsLib;
  }

  function loadScript(url, globalKey) {
    return new Promise(function (resolve, reject) {
      if (!global.document || !global.document.createElement || !global.document.head) {
        reject(createUserSafeError());
        return;
      }
      var script = global.document.createElement("script");
      script.src = url;
      script.async = true;
      script.onload = function () { resolve(global[globalKey]); };
      script.onerror = function () { reject(createUserSafeError()); };
      global.document.head.appendChild(script);
    });
  }

  function loadJSZip() {
    var injected = getDeps().JSZip;
    if (injected) return Promise.resolve(injected);
    if (global.JSZip) return Promise.resolve(global.JSZip);
    if (deps.JSZip) return Promise.resolve(deps.JSZip);
    if (loadPromises.JSZip) return loadPromises.JSZip;
    loadPromises.JSZip = loadScript(vendorUrl("../vendor/jszip/jszip.min.js"), "JSZip").then(function (JSZip) {
      deps.JSZip = JSZip;
      return deps.JSZip;
    });
    return loadPromises.JSZip;
  }

  function readArrayBuffer(file) {
    if (!file || typeof file.arrayBuffer !== "function") {
      return Promise.reject(createUserSafeError());
    }
    return file.arrayBuffer();
  }

  function getExtension(file) {
    var name = (file && file.name ? file.name : "").toLowerCase();
    if (name.slice(-4) === "docx" || name.slice(-5) === ".docx") return "docx";
    if (name.slice(-3) === "pdf" || name.slice(-4) === ".pdf") return "pdf";
    return "";
  }

  function sanitizeText(text, warnings) {
    var output = String(text || "").replace(/\u0000/g, "");
    if (output.length > MAX_EXTRACTED_CHARS) {
      output = output.slice(0, MAX_EXTRACTED_CHARS);
      warnings.push("Only the first 60,000 characters were analyzed locally.");
    }
    return output;
  }

  function hasMeaningfulText(text) {
    return /[A-Za-z0-9]/.test(text || "");
  }

  function extract(file) {
    if (!file) {
      return Promise.reject(createUserSafeError());
    }
    if (typeof file.size === "number" && file.size > MAX_FILE_BYTES) {
      return Promise.reject(createUserSafeError("This document is larger than 10 MB. Please paste the job description text instead."));
    }
    if (getExtension(file) === "pdf") return extractPdf(file);
    if (getExtension(file) === "docx") return extractDocx(file);
    return Promise.reject(createUserSafeError("Only PDF and DOCX files are supported. Please paste the job description text instead."));
  }

  function sortPdfItems(items) {
    return items.slice().sort(function (left, right) {
      var leftY = left.transform && typeof left.transform[5] === "number" ? left.transform[5] : 0;
      var rightY = right.transform && typeof right.transform[5] === "number" ? right.transform[5] : 0;
      var deltaY = Math.abs(rightY - leftY);
      if (deltaY > 4) return rightY - leftY;
      var leftX = left.transform && typeof left.transform[4] === "number" ? left.transform[4] : 0;
      var rightX = right.transform && typeof right.transform[4] === "number" ? right.transform[4] : 0;
      return leftX - rightX;
    });
  }

  function joinPdfItems(items) {
    var sorted = sortPdfItems(items);
    var lines = [];
    var current = [];
    var lastY = null;
    var lastX = null;
    for (var index = 0; index < sorted.length; index += 1) {
      var item = sorted[index];
      var value = item && typeof item.str === "string" ? item.str.trim() : "";
      if (!value) continue;
      var y = item.transform && typeof item.transform[5] === "number" ? item.transform[5] : 0;
      var x = item.transform && typeof item.transform[4] === "number" ? item.transform[4] : 0;
      if (lastY !== null && Math.abs(lastY - y) > 4) {
        lines.push(current.join(" ").trim());
        current = [value];
      } else if (current.length && lastX !== null && x - lastX > 18) {
        current.push(value);
      } else if (current.length) {
        current.push(value);
      } else {
        current = [value];
      }
      lastY = y;
      lastX = x;
    }
    if (current.length) lines.push(current.join(" ").trim());
    return lines.filter(Boolean).join("\n");
  }

  function extractPdf(file) {
    var warnings = [];
    return Promise.all([loadPdfJs(), readArrayBuffer(file)]).then(function (values) {
      var pdfjsLib = values[0];
      var buffer = values[1];
      var loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(buffer),
        disableWorker: typeof Worker === "undefined",
        isEvalSupported: false,
        useSystemFonts: true
      });
      return loadingTask.promise.then(function (pdf) {
        var chain = Promise.resolve([]);
        for (var pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          (function (pageIndex) {
            chain = chain.then(function (pages) {
              return pdf.getPage(pageIndex).then(function (page) {
                return page.getTextContent().then(function (textContent) {
                  pages.push(joinPdfItems(textContent.items || []));
                  return pages;
                });
              });
            });
          }(pageNumber));
        }
        return chain;
      }).then(function (pages) {
        var text = sanitizeText(pages.filter(Boolean).join("\n\n"), warnings);
        if (!hasMeaningfulText(text)) {
          warnings.push("No readable text was found in this PDF. Please paste the job description text instead.");
          text = "";
        }
        return { text: text, source: "pdf", warnings: warnings };
      });
    }).catch(function (error) {
      if (error && error.userSafe) throw error;
      throw createUserSafeError("Could not read this PDF locally. Please paste the job description text instead.");
    });
  }

  function decodeEntities(text) {
    return String(text || "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, "\"")
      .replace(/&apos;/gi, "'")
      .replace(/&#39;/gi, "'")
      .replace(/&#x2019;/gi, "'")
      .replace(/&#x2013;/gi, "-")
      .replace(/&#x2014;/gi, "-");
  }

  function extractDocxText(xml) {
    return decodeEntities(String(xml || "")
      .replace(/<w:tab[^>]*\/>/gi, "\t")
      .replace(/<w:br[^>]*\/>/gi, "\n")
      .replace(/<\/w:tc>/gi, "\n")
      .replace(/<\/w:tr>/gi, "\n")
      .replace(/<\/w:p>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\r/g, ""));
  }

  function extractDocx(file) {
    var warnings = [];
    return Promise.all([loadJSZip(), readArrayBuffer(file)]).then(function (values) {
      var JSZip = values[0];
      var buffer = values[1];
      return JSZip.loadAsync(buffer).then(function (zip) {
        var doc = zip.file("word/document.xml");
        if (!doc) throw createUserSafeError("This DOCX file is unsupported, encrypted, or malformed. Please paste the job description text instead.");
        return doc.async("string");
      }).then(function (xml) {
        var text = sanitizeText(extractDocxText(xml), warnings);
        if (!hasMeaningfulText(text)) {
          warnings.push("No readable text was found in this DOCX file. Please paste the job description text instead.");
          text = "";
        }
        return { text: text, source: "docx", warnings: warnings };
      });
    }).catch(function (error) {
      if (error && error.userSafe) throw error;
      throw createUserSafeError("This DOCX file is unsupported, encrypted, or malformed. Please paste the job description text instead.");
    });
  }

  function normalizePunctuation(text) {
    return String(text || "")
      .replace(/\u00A0/g, " ")
      .replace(/[\u2018\u2019\u201A]/g, "'")
      .replace(/[\u201C\u201D]/g, "\"")
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/\u2022/g, "\n- ")
      .replace(/\t+/g, "\n")
      .replace(/[ ]+\n/g, "\n")
      .replace(/\n[ ]+/g, "\n")
      .replace(/\n{3,}/g, "\n\n");
  }

  var NUMBER_WORDS = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7, lapan: 8, sembilan: 9, sepuluh: 10
  };

  /* "at least three (3) years", "between 3 and 5 years" and "3 or more years" become the one way of writing
     a duration that the pattern for years reads: "3 years", "3-5 years", "3+ years". */
  function normalizeDurations(text) {
    var number = "(\\d+(?:\\.\\d+)?|" + Object.keys(NUMBER_WORDS).join("|") + ")(?:\\s*\\(\\s*\\w+\\s*\\))?";
    var duration = new RegExp("\\b(?:(between|antara)\\s+)?" + number + "\\s*(\\+|plus|or more|atau lebih)?\\s*" +
      "(?:(-|to|and|hingga|dan)\\s*" + number + "\\s*\\+?\\s*)?(?=(?:years?|yrs?|tahun)\\b)", "gi");
    function digits(word) { return NUMBER_WORDS[word.toLowerCase()] || word; }
    return text.replace(duration, function (all, between, low, more, joiner, high) {
      if (!high) return digits(low) + (more ? "+" : "") + " ";
      /* "C# 7 and 5 years" is not a range */
      if (/^(?:and|dan)$/i.test(joiner) && !between) return all;
      return digits(low) + "-" + digits(high) + " ";
    });
  }

  /* What stands around a heading and carries no meaning: Markdown marks, WhatsApp's *bold*, square
     brackets, an emoji in front. */
  function withoutMarks(line) {
    return String(line || "")
      .replace(/^\s*#+\s*|\*\*|__/g, "")
      .replace(/^(?:\p{Extended_Pictographic}|\uFE0F|\u200D|\s)+/u, "")
      .replace(/^[*_[](?=\S)|[*_\]](?=\s*:?\s*$)/g, "")
      .trim();
  }

  /* Postings also decorate headings with a trailing qualifier ("Tech stack (high level)"), a leading
     numeral or bullet ("2. Requirements"), "&" or "/" for "and", internal hyphens ("Nice-to-haves"), or a
     trailing colon/dash. Strip all of it so HEADING_ALIASES can hold one plain wording per heading
     instead of a row per decoration. Hyphens become spaces rather than being deleted so "Nice-to-have"
     and "Nice to have" collapse to the same key. */
  function getHeadingKey(line) {
    return withoutMarks(line)
      .toLowerCase()
      .replace(/^[\s\-*\u2022]*\d+[.)]?\s+(?!(?:years?|yrs?|tahun)\b)/, "")
      .replace(/\s*\([^()]*\)\s*:?\s*$/, "")
      .replace(/[:?!\-\u2013\u2014]+$/g, "")
      .replace(/\s*[&/]\s*/g, " and ")
      .replace(/[\-\u2013\u2014]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function getHeadingStrength(heading) {
    if (heading === "Required Skills") return "required";
    if (heading === "Preferred Skills") return "preferred";
    return "neutral";
  }

  function headingFor(text) {
    function known(wording) {
      return Object.prototype.hasOwnProperty.call(HEADING_ALIASES, wording) ? HEADING_ALIASES[wording] : null;
    }
    /* "Qualification" is written for "Qualifications" */
    function either(wording) { return known(wording) || known(wording + "s"); }

    var key = getHeadingKey(text);
    /* "&" was read as "and"; in a Malay heading it stands for "dan" */
    var whole = either(key) || either(key.replace(/ and /g, " dan "));
    if (whole) return whole;
    /* "Why Acme?" */
    if (/^why (?!you\b)[a-z0-9 ]{2,30}$/.test(key) && /\?\s*$|^\S+ \S+$/.test(withoutMarks(text))) return "Company Context";
    /* "Requirements and skills": two headings the table knows. What mixes duties with requirements is read
       as duties, whose lines name skills but are no requirements themselves. */
    var parts = key.split(/ and | dan /).map(either);
    if (parts.length < 2 || parts.indexOf(null) !== -1) return null;
    return parts.indexOf("Responsibilities") !== -1 ? "Responsibilities" : parts[0];
  }

  function resolveHeading(line) {
    var text = withoutMarks(line);
    if (!text) return null;
    var direct = headingFor(text);
    if (direct) return { heading: direct, remainder: "" };
    var inline = text.match(/^([A-Za-z][A-Za-z0-9\s+.#/&'-]{1,40}?):[*_]*\s*(.+)$/);
    var mapped = inline && headingFor(inline[1]);
    return mapped ? { heading: mapped, remainder: inline[2].trim() } : null;
  }

  /* A heading this table does not know, met inside "About us" or an application form. The matcher skips
     those sections whole, so without a break here everything under the unknown heading, usually the
     requirements, would be skipped with them. Only a short line counts that ends in a colon, or that is
     marked as a heading or set in bold. */
  function isUnknownHeadingAfterSkipped(line, section) {
    if (!section || (section.heading !== "Company Context" && section.heading !== "Administrative")) return false;
    var text = withoutMarks(line);
    return /^[^.!?]{3,60}$/.test(text) && (/:$/.test(text) || /^#+\s|^(\*\*|__|\*)\S.*\S\1$/.test(line));
  }

  function detectStrength(line, fallbackStrength) {
    var value = String(line || "").toLowerCase();
    if (/\b(must have|required)\b/.test(value)) return "required";
    if (/\b(preferred|nice to have)\b/.test(value)) return "preferred";
    return fallbackStrength || "neutral";
  }

  function normalizeAlias(line, fallbackStrength, sectionHeading, terms, dedupe) {
    for (var ruleIndex = 0; ruleIndex < ALIAS_RULES.length; ruleIndex += 1) {
      var rule = ALIAS_RULES[ruleIndex];
      for (var patternIndex = 0; patternIndex < rule.patterns.length; patternIndex += 1) {
        if (rule.patterns[patternIndex].test(line)) {
          var strength = detectStrength(line, fallbackStrength);
          var key = [rule.canonical, sectionHeading || "", strength].join("|");
          if (!dedupe[key]) {
            dedupe[key] = true;
            terms.push({
              term: rule.canonical,
              sourceText: line,
              section: sectionHeading || null,
              strength: strength
            });
          }
          break;
        }
      }
    }
    /* keep equal to YEARS_PATTERN in jd-matcher.js */
    var yearsPattern = /(?:\(\s*)?\b(\d+(?:\.\d+)?)\s*(\+|plus)?\s*\)?\s*(?:(?:-|to|hingga)\s*\d+(?:\.\d+)?\s*\+?\s*)?(?:\([a-z]+\)\s*)?(?:years?|yrs?|tahun)\b(?!\s+(?:ago|old|contract|bond|lalu|lepas|kontrak)\b)/gi;
    var years;
    while ((years = yearsPattern.exec(line)) !== null) {
      var yearTerm = years[1] + (years[2] ? "+ years" : years[1] === "1" ? " year" : " years");
      var yearStrength = detectStrength(line, fallbackStrength);
      var yearKey = ["years", yearTerm, sectionHeading || "", yearStrength].join("|");
      if (!dedupe[yearKey]) {
        dedupe[yearKey] = true;
        terms.push({
          term: yearTerm,
          sourceText: line,
          section: sectionHeading || null,
          strength: yearStrength
        });
      }
    }
  }

  function normalize(text) {
    var warnings = [];
    var rawText = String(text || "");
    var normalizedText = normalizeDurations(normalizePunctuation(decodeEntities(rawText)).replace(/\r\n?/g, "\n"));
    var lines = normalizedText.split("\n");
    var sections = [];
    var current = null;
    var terms = [];
    var dedupe = Object.create(null);
    var recognizedHeading = false;

    function pushCurrent() {
      if (!current) return;
      current.lines = current.lines.filter(Boolean);
      current.text = current.lines.join("\n").trim();
      sections.push(current);
    }

    for (var index = 0; index < lines.length; index += 1) {
      var line = lines[index].replace(/\s+/g, " ").trim();
      /* the buttons of a job site, copied along */
      if (!line || /^(?:(?:show|see|read) (?:more|less)|easy apply|apply now|quick apply|save|share|report this job|be an early applicant)$/i.test(line)) continue;
      var heading = resolveHeading(line);
      if (heading) {
        recognizedHeading = true;
        pushCurrent();
        current = {
          heading: heading.heading,
          strength: getHeadingStrength(heading.heading),
          lines: []
        };
        if (heading.remainder) {
          current.lines.push(heading.remainder);
          normalizeAlias(heading.remainder, current.strength, current.heading, terms, dedupe);
        }
        continue;
      }
      if (isUnknownHeadingAfterSkipped(line, current)) {
        pushCurrent();
        current = null;
      }
      if (!current) {
        current = { heading: null, strength: "neutral", lines: [] };
      }
      current.lines.push(line);
      normalizeAlias(line, current.strength, current.heading, terms, dedupe);
    }

    pushCurrent();

    if (!recognizedHeading && normalizedText.trim()) {
      warnings.push("No recognizable section headings were found; matching will use generic text only.");
    }

    return {
      rawText: rawText,
      normalizedText: normalizedText.trim(),
      sections: sections,
      terms: terms,
      warnings: warnings
    };
  }

  global.JDExtractor = {
    extract: extract,
    normalize: normalize
  };
}(typeof window !== "undefined" ? window : globalThis));
