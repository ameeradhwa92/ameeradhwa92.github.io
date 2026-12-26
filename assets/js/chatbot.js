/* AIMeer — Ameer's AI twin. Two tiers, one decision layer, and an opt-in Private mode.
   Tier 1: instant keyword answers, zero download, works offline — and the fallback for every
           AI failure.
   Tier 2: the Cloudflare Worker relay (cloud/aimeer-worker.js). Cloudflare's Clef-flash decision
           model triages each question first (salary → curated answer + handoff, out of
           knowledge → handoff, job match → the JD matcher) and gpt-oss-120b answers the rest
           from the KB.
   Private mode: LFM2.5-350M in the visitor's browser (aimeer-local-core.js decides, the
           aimeer-local-worker.js Worker runs it; WebGPU, or WASM on the CPU). Only after the
           visitor switches it on and accepts the one-time ≈ 260–300 MB download. While it is
           on, chat never calls the Worker. Once downloaded, it also answers when the cloud
           fails, before the instant tier does.
   The first on-device tier (WebLLM, Llama 3.2 1B, ≈ 0.9 GB, the whole KB in its prompt)
   was retired in 2026-10 for poor answers; Private mode gives a far smaller model only
   the KB lines a question needs. The active tier is shown in the chat status line.

   The job-description matcher is its own section on the page (#match), not part of the chat; the
   chat links to it. The elements keep their old chat-jd-* ids, which tests and tools pin. */
(function () {
  "use strict";

  var PROFILE_URL = "assets/data/aimeer-profile.json";
  var KB_URL = "assets/data/aimeer-kb.txt";
  /* Cloudflare Worker relay — AIMeer's only AI tier.
     Deploy cloud/aimeer-worker.js, then paste its workers.dev URL here. */
  var CLOUD_ENDPOINT = typeof window.AIMEER_CLOUD_ENDPOINT === "string"
    ? window.AIMEER_CLOUD_ENDPOINT
    : "https://aimeer-ai.ameer-adhwa.workers.dev/";
  var cloudOk = !!CLOUD_ENDPOINT;
  var root = document.documentElement;

  /* Cache busting.  GitHub Pages serves assets with Cache-Control: max-age=600,
     so a stale visitor self-heals within ten minutes; the ?v= tag on our own
     <script src> in index.html makes that deterministic instead.  We forward the
     same tag to the recruiter profile because it is fetched at runtime and is
     not covered by the script tag: a stale aimeer-profile.json makes the JD
     matcher score against retired evidence, which is worse than stale code.
     The same goes for aimeer-kb.txt, which Private mode reads (the Worker caches its own copy).
     Read from our own src
     rather than hardcoded, so index.html stays the ONLY place to bump it.
     Returns "" when there is no ?v= (local preview, test harness), leaving the
     URLs byte-identical to their un-versioned form. */
  function assetVersionQuery() {
    var currentScript = document && document.currentScript;
    var src = currentScript && currentScript.src;
    var match = src ? String(src).match(/[?&]v=([^&#]+)/) : null;
    return match ? "?v=" + match[1] : "";
  }
  var ASSET_VERSION_QUERY = assetVersionQuery();
  /* Private mode's Worker and the vendored runtime resolve against this script's URL */
  var SCRIPT_SRC = (document && document.currentScript && document.currentScript.src) || "";

  /* ---------------- recruiter profile (fetched, shared with the cloud worker) ---------------- */
  var PROFILE = null, profilePromise = null;

  function ensureProfile() {
    if (PROFILE) return Promise.resolve(PROFILE);
    if (!profilePromise) {
      profilePromise = fetch(PROFILE_URL + ASSET_VERSION_QUERY).then(function (r) {
        if (!r.ok) throw new Error("profile-" + r.status);
        return r.json();
      }).then(function (data) {
        PROFILE = data;
        return PROFILE;
      }).catch(function (err) {
        profilePromise = null;
        throw err;
      });
    }
    return profilePromise;
  }

  /* ---------------- bounded recruiter helper compatibility ----------------
     Older local tools consume this public helper block directly.  The live
     scoring request below uses JDReasoning and the jd-scoring contract, whose
     system prompt is assembled by the Worker and never by this file; this shim
     remains bounded and is not used as a free-form request path. */
  var JD_EXPLANATION_JD_MAX = 12000;
  var JD_EXPLANATION_RESULT_MAX = 12000;
  var JD_EXPLANATION_CATEGORY_KEYS = [
    "coreTechnologies",
    "professionalExperience",
    "architectureDeliveryCloud",
    "domainIntegrations",
    "mobile",
    "educationCoursework",
    "languagesCommunication"
  ];
  var JD_EXPLANATION_DISCLAIMERS = {
    en: "This is an estimated compatibility score based only on the job description and Ameer's published profile. It is not an objective hiring decision, technical assessment, or guarantee of suitability.",
    ms: "Ini ialah skor keserasian anggaran yang berasaskan hanya pada huraian jawatan dan profil terbitan Ameer. Ia bukan keputusan pengambilan pekerja yang objektif, penilaian teknikal, atau jaminan kesesuaian."
  };

  function clipExplanationText(value, maxChars) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxChars);
  }

  function compactExplanationList(items, maxItems) {
    return (Array.isArray(items) ? items : []).slice(0, maxItems).map(function (item) {
      return {
        term: clipExplanationText(item && item.term, 120),
        label: clipExplanationText(item && item.label, 220),
        evidenceType: clipExplanationText(item && item.evidenceType, 32),
        evidence: (Array.isArray(item && item.evidence) ? item.evidence : []).slice(0, 3).map(function (entry) {
          return clipExplanationText(entry, 140);
        })
      };
    });
  }

  function compactExplanationCategories(categories) {
    var source = categories && typeof categories === "object" ? categories : {};
    var compact = {};
    JD_EXPLANATION_CATEGORY_KEYS.forEach(function (key) {
      var item = source[key];
      if (!item || typeof item !== "object") return;
      compact[key] = {
        score: Math.max(0, Math.min(100, Number(item.score) || 0)),
        weight: Math.max(0, Math.min(100, Number(item.weight) || 0))
      };
      if (typeof item.key === "string") compact[key].key = clipExplanationText(item.key, 64);
      if (typeof item.label === "string") compact[key].label = clipExplanationText(item.label, 120);
      if (Number.isInteger(item.matchedRequirements)) {
        compact[key].matchedRequirements = Math.max(0, Math.min(100, item.matchedRequirements));
      }
      if (Number.isInteger(item.totalRequirements)) {
        compact[key].totalRequirements = Math.max(0, Math.min(100, item.totalRequirements));
      }
      if (Array.isArray(item.matchedTerms)) {
        compact[key].matchedTerms = item.matchedTerms.slice(0, 50).map(function (term) {
          return clipExplanationText(term, 120);
        });
      }
    });
    return compact;
  }

  function compactExplanationResult(result) {
    var compact = {
      score: Math.round((Number(result && result.score) || 0) * 10) / 10,
      confidence: {
        label: clipExplanationText(result && result.confidence && result.confidence.label, 16),
        reasons: (Array.isArray(result && result.confidence && result.confidence.reasons)
          ? result.confidence.reasons : []).slice(0, 3).map(function (reason) {
            return clipExplanationText(reason, 180);
          })
      },
      categories: compactExplanationCategories(result && result.categories),
      strongMatches: compactExplanationList(result && result.strongMatches, 6),
      partialMatches: compactExplanationList(result && result.partialMatches, 6),
      gaps: compactExplanationList(result && result.gaps, 6),
      unverified: compactExplanationList(result && result.unverified, 6),
      interviewTopics: compactExplanationList(result && result.interviewTopics, 6)
    };
    while (JSON.stringify(compact).length > JD_EXPLANATION_RESULT_MAX) {
      if (compact.unverified.length) compact.unverified.pop();
      else if (compact.gaps.length) compact.gaps.pop();
      else if (compact.partialMatches.length) compact.partialMatches.pop();
      else if (compact.strongMatches.length) compact.strongMatches.pop();
      else if (compact.interviewTopics.length) compact.interviewTopics.pop();
      else if (compact.confidence.reasons.length) compact.confidence.reasons.pop();
      else break;
    }
    return compact;
  }

  function buildJdExplanationPayload(normalizedText, result, language) {
    var lang = language === "ms" ? "ms" : "en";
    return {
      mode: "jd-explanation",
      language: lang,
      messages: [{
        role: "user",
        content: lang === "ms"
          ? "Terangkan keputusan padanan huraian jawatan ini tanpa mengubah skor deterministik."
          : "Explain this job-description match result without changing the deterministic score."
      }],
      jdText: clipExplanationText(normalizedText, JD_EXPLANATION_JD_MAX),
      matchResult: compactExplanationResult(result || {}),
      disclaimer: JD_EXPLANATION_DISCLAIMERS[lang]
    };
  }

  function nextExplanationToken(current) {
    return (Number(current) || 0) + 1;
  }

  function canApplyExplanationToken(requestToken, currentToken) {
    return requestToken === currentToken;
  }

  function nextAnalysisToken(current) {
    return (Number(current) || 0) + 1;
  }

  function canApplyAnalysisToken(requestToken, currentToken) {
    return requestToken === currentToken;
  }

  /* Kept on window.AIMeerRecruiter for older local tools. With the on-device tier retired there is
     no "local" or "waiting" mode left: recruiter reasoning runs on the cloud Worker or not at all. */
  function computeJdReasoningMode(state) {
    if (!state || !state.hasResult || !state.hasNormalizedText) return "unavailable";
    return state.cloudOk ? "cloud" : "unavailable";
  }

  /* Which pass's confidence belongs beside the displayed score. renderJdResult shows
     result.finalScore once AI scoring merges, but used to print the deterministic
     baseline.confidence.label unconditionally — so an AI score of 82% sat next to the keyword
     pass's "Low", computed in jd-matcher.js from strongCount/total and never told what the model
     concluded. Neither value was wrong; printing them adjacent implied they measured the same
     thing. On the fallback path the keyword confidence is exactly right, so it stays. */
  function resolveConfidenceLevel(scoringMode, result, baseline) {
    if (scoringMode === "ai" && result && result.aiConfidence) return result.aiConfidence;
    return baseline && baseline.confidence ? baseline.confidence.label || "" : "";
  }

  /* Array + indexOf rather than an object-literal lookup, matching the convention in
     jd-reasoning.js: a plain-object map would report "constructor" and "toString" as in-flight. */
  var JD_PROGRESS_STATUS_KINDS = ["reading", "scoring", "aiScoring", "aiRetrying"];

  function isJdProgressVisible(statusKind) {
    return JD_PROGRESS_STATUS_KINDS.indexOf(String(statusKind || "")) !== -1;
  }

  if (!window.AIMeerRecruiter) window.AIMeerRecruiter = {};
  window.AIMeerRecruiter.buildExplanationPayload = buildJdExplanationPayload;
  window.AIMeerRecruiter.getExplanationMode = computeJdReasoningMode;
  window.AIMeerRecruiter.getReasoningMode = computeJdReasoningMode;
  window.AIMeerRecruiter.nextExplanationToken = nextExplanationToken;
  window.AIMeerRecruiter.canApplyExplanationToken = canApplyExplanationToken;
  window.AIMeerRecruiter.nextAnalysisToken = nextAnalysisToken;
  window.AIMeerRecruiter.canApplyAnalysisToken = canApplyAnalysisToken;
  window.AIMeerRecruiter.resolveConfidenceLevel = resolveConfidenceLevel;
  window.AIMeerRecruiter.isJdProgressVisible = isJdProgressVisible;
  window.AIMeerRecruiter.jdExplanationLimits = {
    jdText: JD_EXPLANATION_JD_MAX,
    resultChars: JD_EXPLANATION_RESULT_MAX
  };

  var WA_NUMBER = "60139610053"; /* +60 13-961 0053 in wa.me format */
  var EMAIL = "ameeradhwa92@gmail.com";

  /* ---------------- ui strings (dynamic ones JS must swap itself) ---------------- */
  var T = {
    en: {
      greeting: "I’m AIMeer, an AI assistant. Ask about Ameer’s projects, skills or experience, and I’ll answer from his published profile. If the answer isn’t in there, I can help you send him the question.",
      greetingPrivate: "I’m AIMeer, an AI assistant. Private mode is on, so a small AI model on your device answers from Ameer’s published profile and nothing is sent to the cloud. If the answer isn’t in there, I can help you send him the question.",
      placeholder: "Ask a question",
      statusInstant: "Prepared answers",
      statusCloud: "Answers from a cloud AI",
      statusLocal: "Answers from this device",
      statusLocalLoading: "Downloading the model, {pct}%",
      seeProjects: "See:",
      privatePitch: "Private mode runs a small AI model ({model}) inside this browser, so your questions never leave this device. It is a one-time download of about {size} MB, kept for your next visit. Its answers are simpler than the cloud's, often word for word from Ameer's profile, and in English.",
      privateStart: "Download and turn on",
      privateNotNow: "Not now",
      privateCancel: "Cancel",
      privateRetry: "Try again",
      privateClose: "Close",
      privateDownloading: "Downloading the on-device model… {loaded} of {total} MB",
      privateStarting: "Starting the on-device model…",
      privateOn: "Private mode is on: questions are answered on this device and nothing is sent to the cloud. (The job-description matcher still uses the cloud, and says so.)",
      privateOff: "Private mode is off. Answers come from the cloud AI again.",
      privateOffInstant: "Private mode is off. You get prepared answers for now.",
      privateUnsupportedMemory: "This device reports too little memory for the on-device model (it needs at least 2 GB). Cloud and prepared answers keep working.",
      privateUnsupportedGpu: "The on-device model needs WebGPU, which this browser doesn't offer (current Chrome, Edge and Safari do). Cloud and prepared answers keep working.",
      privateUnsupportedBrowser: "This browser can't run the on-device model. Cloud and prepared answers keep working.",
      privateFailed: "The on-device model couldn't start: the download may have been interrupted, or the device ran out of memory. Prepared answers still work.",
      localEnglishOnly: "The on-device model answers in English only.",
      fallbackDefault: "I can’t answer that from Ameer’s published profile. You can send him the question with the buttons below, or ask about something else.",
      thinking: "Thinking…",
      handoffPrompt: "Ask Ameer directly. A short summary of this chat goes with your message.",
      handoffPromptMatch: "Ask Ameer about this job. The result above goes with your message.",
      handoffWa: "WhatsApp Ameer",
      handoffMail: "Email Ameer",
      summarizing: "Preparing summary…",
      mailSubject: "Question from your portfolio (via AIMeer)",
      sumIntro: "Hi Ameer! I've been chatting with AIMeer on your portfolio.",
      sumIntroMatch: "Hi Ameer! I checked a job posting against your profile on your portfolio.",
      sumAsked: "What I asked:",
      sumOpen: "AIMeer couldn't answer this one:",
      sumVia: "Sent from the AIMeer chat on ameeradhwa92.github.io",
      jdInputPlaceholder: "Paste the job description here",
      jdDisclaimer: "This is an estimated compatibility score based only on the job description and Ameer's published profile. It is not an objective hiring decision, technical assessment, or guarantee of suitability.",
      jdFileEmpty: "No file selected",
      jdStatusIdle: "Paste a job description or choose a file to start.",
      jdStatusReading: "Reading the file…",
      jdStatusScoring: "Matching keywords with the profile…",
      jdAiStatusScoring: "AIMeer is checking each requirement with secure cloud AI…",
      jdAiStatusRetrying: "The first attempt didn’t work. AIMeer is trying once more…",
      jdStatusLoaded: "The file is ready to check.",
      jdStatusPasted: "The text is ready to check.",
      jdStatusScored: "Match report ready from {source}.",
      jdSourcePaste: "pasted text",
      jdSourcePdf: "PDF text",
      jdSourceDocx: "DOCX text",
      jdErrorMissingText: "Paste a job description or choose a file first.",
      jdErrorNoRequirements: "No requirements were found in this text. Include the part of the posting that says what the job needs.",
      jdErrorUnavailable: "The matcher didn’t load. Refresh the page and try again.",
      jdErrorProfile: "Ameer’s profile didn’t load, so there is nothing to compare the job with. Refresh the page and try again.",
      jdErrorFileType: "Only PDF and DOCX files are supported. Paste the text instead.",
      jdErrorFileSize: "This file is larger than 10 MB. Paste the text instead.",
      jdErrorPdf: "This PDF could not be read. Paste the text instead.",
      jdErrorDocx: "This DOCX file could not be read; it may be locked or damaged. Paste the text instead.",
      jdWarnPdfNoText: "This PDF has no readable text, so it may be a scan. Paste the text instead.",
      jdWarnDocxNoText: "This DOCX file has no readable text. Paste the text instead.",
      jdWarnTrimmed: "Only the first 60,000 characters were checked.",
      jdWarnGenericText: "No section headings were recognised, so the text was read as one block.",
      jdFallbackLabel: "Keyword estimate",
      jdScoreLine: "{score}% match. Confidence: {confidence}",
      jdCalibratedNote: "The AI’s score was moved closer to what the published evidence supports.",
      jdFitStrong: "Strong fit",
      jdFitGood: "Good fit",
      jdFitPartial: "Partial fit",
      jdFitLimited: "Limited overlap",
      jdResultConfidenceHigh: "High",
      jdResultConfidenceMedium: "Medium",
      jdResultConfidenceLow: "Low",
      jdNoMatches: "None found.",
      jdNothingMissing: "Nothing is missing from the requirements that could be read.",
      jdYearsProof: "{n} years of professional work since 2013",
      jdYearsGap: "The published dates add up to {n} years.",
      jdCloseStudied: "From Ameer’s studies, not from work.",
      jdCloseOwnWord: "Ameer’s own account, not checked against a published project.",
      jdCloseDuration: "Used at work, but the profile doesn’t say for how long.",
      jdAlsoDone: "Also in the profile: {terms}.",
      jdAlsoClose: "Also partly in the profile: {terms}.",
      jdAlsoMissing: "Also not in the profile: {terms}.",
      jdOnlyDone: "In the profile: {terms}.",
      jdOnlyClose: "Partly in the profile: {terms}.",
      jdOnlyMissing: "Not in the profile: {terms}.",
      jdMoreLines: "Read, but not checked one by one: {lines}.",
      jdMoreLinesCut: "Read, but not checked one by one: {lines}; and {n} more.",
      jdOr: "or",
      jdAskMissing: "Has Ameer used {terms} in work that this site does not show?",
      jdAskLine: "The posting asks for “{line}”. Which work shows it best?",
      jdAskClose: "How far does Ameer’s experience with {term} go in practice?",
      jdAskDone: "Which project shows {term} best, and which parts did Ameer build?",
      jdReasonTitle: "How this was scored",
      jdReasonStatusCloud: "This report used secure cloud AI, which compared the job description with Ameer’s published profile.",
      jdReasonStatusClef: "Each requirement was decided by Clef, Cloudflare's decision model, which picks from fixed match levels and published evidence and reports how sure it is; where it was unsure, the keyword match stands instead, shown without a confidence bar. A language model wrote only the summary paragraph.",
      jdDecisionProbability: "{p}% decision confidence",
      jdOfferMatcher: "For an answer on each requirement, paste the job description into the matcher on this page.",
      jdOfferAction: "Match a job description",
      jdReasonStatusUnavailable: "The AI check isn’t available right now, so this score comes from matching keywords only.",
      jdReasonStatusFallback: "The AI check didn’t finish, so this score comes from matching keywords only.",
      jdReasonRequirements: "Each requirement",
      jdHandoffSummary: "AIMeer match report: {band} ({score}%).",
      jdHandoffStrengths: "Strengths: {terms}.",
      jdReasonVerifiedStrengths: "Done before",
      jdReasonTransferableAdvantages: "Close, but not the same",
      jdReasonPriorityGaps: "Missing or not shown",
      jdReasonInterviewQuestions: "Questions for an interview",
      jdReasonIntentLabel: "What the job needs",
      jdReasonOutcomeLabel: "Expected result",
      jdReasonBoundaryLabel: "Limit",
      jdReasonFramingLabel: "In short",
      jdReasonVerificationLabel: "Worth asking",
      jdReasonEvidenceLabel: "Evidence",
      jdReasonCapabilitiesLabel: "Skills that carry over",
      jdReasonPrivacyCloud: "The job description wording was sent to secure cloud AI for this analysis; personal identifiers are withheld rather than sent.",
      jdReasonPrivacyUnavailable: "This analysis could not be completed, so no AI result is shown.",
      jdReasonMatchDirectProfessional: "Done at work",
      jdReasonMatchAdjacentProfessional: "Close work experience",
      jdReasonMatchTransferableProfessional: "Skill carries over",
      jdReasonMatchAcademicFoundation: "Studied",
      jdReasonMatchLearningBridge: "Would need to learn",
      jdReasonMatchExplicitGap: "No evidence",
      jdReasonMatchUnverified: "Not in the profile",
      jdReasonMatchOwnWord: "Ameer’s own account"
    },
    ms: {
      greeting: "Saya AIMeer, pembantu AI. Tanyalah tentang projek, kemahiran atau pengalaman Ameer, dan saya akan menjawab berdasarkan profil terbitan beliau. Jika jawapannya tiada di situ, saya boleh membantu anda menghantar soalan itu kepada beliau.",
      greetingPrivate: "Saya AIMeer, pembantu AI. Mod peribadi dihidupkan, jadi model AI kecil pada peranti anda menjawab berdasarkan profil terbitan Ameer dan tiada apa-apa dihantar ke awan. Jika jawapannya tiada di situ, saya boleh membantu anda menghantar soalan itu kepada beliau.",
      placeholder: "Taip soalan anda",
      statusInstant: "Jawapan yang disediakan",
      statusCloud: "Jawapan daripada AI awan",
      statusLocal: "Jawapan daripada peranti ini",
      statusLocalLoading: "Memuat turun model, {pct}%",
      seeProjects: "Lihat:",
      privatePitch: "Mod peribadi menjalankan model AI kecil ({model}) di dalam pelayar ini, jadi soalan anda tidak pernah meninggalkan peranti ini. Muat turun sekali sahaja kira-kira {size} MB dan disimpan untuk lawatan seterusnya. Jawapannya lebih ringkas daripada AI awan, selalunya dipetik terus daripada profil Ameer, dan dalam bahasa Inggeris.",
      privateStart: "Muat turun dan hidupkan",
      privateNotNow: "Bukan sekarang",
      privateCancel: "Batal",
      privateRetry: "Cuba lagi",
      privateClose: "Tutup",
      privateDownloading: "Memuat turun model peranti… {loaded} daripada {total} MB",
      privateStarting: "Memulakan model peranti…",
      privateOn: "Mod peribadi dihidupkan: soalan dijawab pada peranti ini dan tiada apa-apa dihantar ke awan. (Pemadan huraian jawatan masih menggunakan awan, dan menyatakannya.)",
      privateOff: "Mod peribadi dimatikan. Jawapan datang daripada AI awan semula.",
      privateOffInstant: "Mod peribadi dimatikan. Buat masa ini, anda mendapat jawapan yang disediakan.",
      privateUnsupportedMemory: "Peranti ini melaporkan memori yang tidak mencukupi untuk model peranti (ia memerlukan sekurang-kurangnya 2 GB). Jawapan awan dan jawapan yang disediakan tetap berfungsi.",
      privateUnsupportedGpu: "Model peranti memerlukan WebGPU, yang tidak disediakan oleh pelayar ini (Chrome, Edge dan Safari terkini menyediakannya). Jawapan awan dan jawapan yang disediakan tetap berfungsi.",
      privateUnsupportedBrowser: "Pelayar ini tidak dapat menjalankan model peranti. Jawapan awan dan jawapan yang disediakan tetap berfungsi.",
      privateFailed: "Model peranti tidak dapat dimulakan: muat turun mungkin terganggu, atau memori peranti tidak mencukupi. Jawapan yang disediakan masih berfungsi.",
      localEnglishOnly: "Model peranti hanya menjawab dalam bahasa Inggeris.",
      fallbackDefault: "Saya tidak dapat menjawab soalan itu berdasarkan profil terbitan Ameer. Anda boleh menghantarnya kepada beliau dengan butang di bawah, atau bertanya tentang perkara lain.",
      thinking: "Sedang berfikir…",
      handoffPrompt: "Tanya Ameer secara terus. Ringkasan sembang ini akan disertakan dalam mesej anda.",
      handoffPromptMatch: "Tanya Ameer tentang jawatan ini. Keputusan di atas akan disertakan dalam mesej anda.",
      handoffWa: "WhatsApp Ameer",
      handoffMail: "E-mel Ameer",
      summarizing: "Menyediakan ringkasan…",
      mailSubject: "Soalan daripada portfolio anda (melalui AIMeer)",
      sumIntro: "Hai Ameer! Saya baru berbual dengan AIMeer di portfolio anda.",
      sumIntroMatch: "Hai Ameer! Saya telah membandingkan satu iklan jawatan dengan profil anda di portfolio anda.",
      sumAsked: "Soalan saya:",
      sumOpen: "AIMeer tidak dapat menjawab soalan ini:",
      sumVia: "Dihantar daripada sembang AIMeer di ameeradhwa92.github.io",
      jdInputPlaceholder: "Tampalkan huraian jawatan di sini",
      jdDisclaimer: "Ini ialah skor keserasian anggaran yang berasaskan hanya pada huraian jawatan dan profil terbitan Ameer. Ia bukan keputusan pengambilan pekerja yang objektif, penilaian teknikal, atau jaminan kesesuaian.",
      jdFileEmpty: "Belum ada fail dipilih",
      jdStatusIdle: "Tampalkan huraian jawatan atau pilih fail untuk bermula.",
      jdStatusReading: "Sedang membaca fail…",
      jdStatusScoring: "Sedang memadankan kata kunci dengan profil…",
      jdAiStatusScoring: "AIMeer sedang menyemak setiap keperluan dengan AI awan selamat…",
      jdAiStatusRetrying: "Percubaan pertama tidak berjaya. AIMeer sedang mencuba sekali lagi…",
      jdStatusLoaded: "Fail sedia untuk disemak.",
      jdStatusPasted: "Teks sedia untuk disemak.",
      jdStatusScored: "Laporan padanan sedia daripada {source}.",
      jdSourcePaste: "teks tampalan",
      jdSourcePdf: "teks PDF",
      jdSourceDocx: "teks DOCX",
      jdErrorMissingText: "Tampalkan huraian jawatan atau pilih fail dahulu.",
      jdErrorNoRequirements: "Tiada keperluan ditemui dalam teks ini. Sertakan bahagian iklan yang menyatakan keperluan jawatan.",
      jdErrorUnavailable: "Pemadan tidak dapat dimuatkan. Muat semula halaman dan cuba lagi.",
      jdErrorProfile: "Profil Ameer tidak dapat dimuatkan, jadi tiada apa-apa untuk dibandingkan dengan jawatan ini. Muat semula halaman dan cuba lagi.",
      jdErrorFileType: "Hanya fail PDF dan DOCX disokong. Sila tampalkan teksnya.",
      jdErrorFileSize: "Fail ini melebihi 10 MB. Sila tampalkan teksnya.",
      jdErrorPdf: "PDF ini tidak dapat dibaca. Sila tampalkan teksnya.",
      jdErrorDocx: "Fail DOCX ini tidak dapat dibaca; mungkin ia dikunci atau rosak. Sila tampalkan teksnya.",
      jdWarnPdfNoText: "PDF ini tiada teks yang boleh dibaca; mungkin ia hasil imbasan. Sila tampalkan teksnya.",
      jdWarnDocxNoText: "Fail DOCX ini tiada teks yang boleh dibaca. Sila tampalkan teksnya.",
      jdWarnTrimmed: "Hanya 60,000 aksara pertama disemak.",
      jdWarnGenericText: "Tiada tajuk bahagian yang dikenal pasti, jadi teks dibaca sebagai satu blok.",
      jdFallbackLabel: "Anggaran kata kunci",
      jdScoreLine: "{score}% padanan. Tahap keyakinan: {confidence}",
      jdCalibratedNote: "Skor AI telah didekatkan dengan apa yang disokong oleh bukti terbitan.",
      jdFitStrong: "Padanan kukuh",
      jdFitGood: "Padanan baik",
      jdFitPartial: "Padanan separa",
      jdFitLimited: "Pertindihan terhad",
      jdResultConfidenceHigh: "Tinggi",
      jdResultConfidenceMedium: "Sederhana",
      jdResultConfidenceLow: "Rendah",
      jdNoMatches: "Tiada yang ditemui.",
      jdNothingMissing: "Tiada yang kurang daripada keperluan yang dapat dibaca.",
      jdYearsProof: "{n} tahun kerja profesional sejak 2013",
      jdYearsGap: "Tarikh yang diterbitkan berjumlah {n} tahun.",
      jdCloseStudied: "Daripada pengajian Ameer, bukan daripada pekerjaan.",
      jdCloseOwnWord: "Keterangan Ameer sendiri, tidak disemak dengan projek terbitan.",
      jdCloseDuration: "Digunakan di tempat kerja, tetapi profil tidak menyatakan berapa lama.",
      jdAlsoDone: "Turut ada dalam profil: {terms}.",
      jdAlsoClose: "Turut ada sebahagiannya dalam profil: {terms}.",
      jdAlsoMissing: "Turut tiada dalam profil: {terms}.",
      jdOnlyDone: "Ada dalam profil: {terms}.",
      jdOnlyClose: "Sebahagiannya dalam profil: {terms}.",
      jdOnlyMissing: "Tiada dalam profil: {terms}.",
      jdMoreLines: "Dibaca, tetapi tidak disemak satu persatu: {lines}.",
      jdMoreLinesCut: "Dibaca, tetapi tidak disemak satu persatu: {lines}; dan {n} lagi.",
      jdOr: "atau",
      jdAskMissing: "Pernahkah Ameer menggunakan {terms} dalam kerja yang tidak dipaparkan di laman ini?",
      jdAskLine: "Huraian jawatan meminta “{line}”. Kerja manakah yang paling jelas menunjukkannya?",
      jdAskClose: "Sejauh manakah pengalaman Ameer dengan {term} dalam amalan?",
      jdAskDone: "Projek manakah yang paling jelas menunjukkan {term}, dan bahagian manakah yang dibina oleh Ameer?",
      jdReasonTitle: "Cara skor ini dikira",
      jdReasonStatusCloud: "Laporan ini menggunakan AI awan selamat, yang membandingkan huraian jawatan dengan profil terbitan Ameer.",
      jdReasonStatusClef: "Setiap keperluan diputuskan oleh Clef, model keputusan Cloudflare, yang memilih daripada tahap padanan tetap dan bukti terbitan serta melaporkan tahap keyakinannya; jika Clef kurang pasti, padanan kata kunci digunakan dan dipaparkan tanpa bar keyakinan. Model bahasa hanya menulis perenggan ringkasan.",
      jdDecisionProbability: "{p}% keyakinan keputusan",
      jdOfferMatcher: "Untuk jawapan bagi setiap keperluan, tampalkan huraian jawatan ke dalam pemadan di halaman ini.",
      jdOfferAction: "Padankan huraian jawatan",
      jdReasonStatusUnavailable: "Semakan AI tidak tersedia sekarang, jadi skor ini datang daripada padanan kata kunci sahaja.",
      jdReasonStatusFallback: "Semakan AI tidak dapat diselesaikan, jadi skor ini datang daripada padanan kata kunci sahaja.",
      jdReasonRequirements: "Setiap keperluan",
      jdHandoffSummary: "Laporan padanan AIMeer: {band} ({score}%).",
      jdHandoffStrengths: "Kekuatan: {terms}.",
      jdReasonVerifiedStrengths: "Pernah dilakukan",
      jdReasonTransferableAdvantages: "Hampir, tetapi tidak sama",
      jdReasonPriorityGaps: "Tiada atau tidak dinyatakan",
      jdReasonInterviewQuestions: "Soalan untuk temu duga",
      jdReasonIntentLabel: "Keperluan jawatan",
      jdReasonOutcomeLabel: "Hasil yang dijangka",
      jdReasonBoundaryLabel: "Had",
      jdReasonFramingLabel: "Ringkasnya",
      jdReasonVerificationLabel: "Wajar ditanya",
      jdReasonEvidenceLabel: "Bukti",
      jdReasonCapabilitiesLabel: "Kemahiran yang boleh digunakan",
      jdReasonPrivacyCloud: "Kandungan huraian jawatan dihantar kepada AI awan selamat untuk analisis ini; pengenalan diri peribadi ditahan, bukan dihantar.",
      jdReasonPrivacyUnavailable: "Analisis ini tidak dapat diselesaikan, jadi tiada keputusan AI dipaparkan.",
      jdReasonMatchDirectProfessional: "Pernah dilakukan di tempat kerja",
      jdReasonMatchAdjacentProfessional: "Pengalaman kerja yang berkaitan",
      jdReasonMatchTransferableProfessional: "Kemahiran boleh digunakan",
      jdReasonMatchAcademicFoundation: "Pernah dipelajari",
      jdReasonMatchLearningBridge: "Perlu dipelajari",
      jdReasonMatchExplicitGap: "Tiada bukti",
      jdReasonMatchUnverified: "Tiada dalam profil",
      jdReasonMatchOwnWord: "Kenyataan Ameer sendiri"
    }
  };
  function lang() { return root.dataset.lang === "ms" ? "ms" : "en"; }
  function t(key) { return T[lang()][key]; }
  function formatT(key, values) {
    var text = t(key) || "";
    Object.keys(values || {}).forEach(function (name) {
      /* a function, because a posting's own words may hold a "$&", which means something in a replacement */
      text = text.replace(new RegExp("\\{" + name + "\\}", "g"), function () { return values[name]; });
    });
    return text;
  }

  /* ---------------- tier 1: instant keyword answers ---------------- */
  /* salary questions always offer the WhatsApp/email handoff, in every tier */
  var SALARY_KEYS = /\b(salary|pay|paid|earn(s|ing)?|expected|compensation|remuneration|package|gaji|pendapatan|rm|ringgit)\b/;

  /* A greeting, a thank-you or a question to AIMeer itself has a prepared answer in every tier. */
  var HELLO_KEYS = /^\W*(hi|hello|hey|hai|helo|salam|assalamualaikum|good (morning|afternoon|evening)|selamat (pagi|petang|malam))( there| aimeer)?\W*$|\b(who are you|what are you|are you (a |an )?(ai|bot|robot|human|person|chatgpt)|about yourself|siapa (awak|anda|kamu))\b/;
  var THANKS_KEYS = /^\W*((ok(ay)?|great)\W+)?(thanks|thank you|thx|tq|terima kasih)( so much| very much| a lot| banyak)?( aimeer)?\W*$/;
  function isSmallTalk(text) { return HELLO_KEYS.test(text.toLowerCase()) || THANKS_KEYS.test(text.toLowerCase()); }

  var TOPICS = [
    {
      keys: HELLO_KEYS,
      en: "Hello, I'm AIMeer. I answer questions about Ameer from his published profile: his projects, his skills, where he has worked. To check him against a job, paste the posting into the matcher on this page.",
      ms: "Helo, saya AIMeer. Saya menjawab soalan tentang Ameer berdasarkan profil terbitan beliau: projek, kemahiran dan tempat beliau pernah bekerja. Untuk menyemak kesesuaian beliau dengan sesuatu jawatan, tampal iklan jawatan itu pada pemadan di halaman ini."
    },
    {
      keys: THANKS_KEYS,
      en: "You're welcome. Ask me anything else about Ameer's work.",
      ms: "Sama-sama. Tanyalah apa-apa lagi tentang kerja Ameer."
    },
    {
      keys: /\b(ir|intelligent recognition|image recognition|recognition|pengecaman|svelte|sveltekit|three\.?js|playwright|newest|latest|terbaharu|appeals?|rayuan|survey|tinjauan|shelf|rak)\b/,
      en: "Ameer's newest project is RetailAIM IR (2026), an image-recognition platform that finds products in photos of shop shelves and gives reviewers the tools to check, correct and appeal the results. He is its main developer, and it is still in development. Detection runs in the reviewer's own browser with ONNX Runtime Web on WebGPU, and every result can be traced to the model version behind it. The back end is Python FastAPI with PostgreSQL and a Rust worker on Azure. He built the first version on .NET 10 and SvelteKit. You can try its box-drawing tool on this page.",
      ms: "Projek terbaharu Ameer ialah RetailAIM IR (2026), platform pengecaman imej yang mengesan produk dalam foto rak kedai dan memberi penyemak alat untuk menyemak dan membetulkan dapatannya, serta membuat rayuan terhadapnya. Beliau pembangun utamanya, dan platform ini masih dalam pembangunan. Pengesanan berjalan dalam pelayar penyemak sendiri menggunakan ONNX Runtime Web di atas WebGPU, dan setiap dapatan boleh dijejaki kepada versi model yang menghasilkannya. Hujung belakangnya ialah Python FastAPI dengan PostgreSQL dan pekerja Rust di Azure. Versi pertamanya dibina beliau dengan .NET 10 dan SvelteKit. Anda boleh mencuba alat melukis kotaknya di halaman ini."
    },
    {
      keys: /\b(now|today|current|kini|sekarang|retailaim|saas|fmcg|nestle|unilever|farm fresh|role|job|kerja|jawatan)\b/,
      en: "Ameer is a Full Stack Web Specialist at RetailAIM Malaysia, where he has worked since Aug 2023 and was redesignated effective 1 Aug 2025. He is the main developer of two systems: RetailAIM IR, which finds products in shelf photos (in development), and the 2026 rebuild of the Abbott CRM (live, private). Before that he was the main developer of RetailAIM® Plus, a multi-tenant ASP.NET Core SaaS used by 20+ FMCG brands across Malaysia, Singapore, Thailand and the Philippines, and he now advises its team as a consultant.",
      ms: "Ameer ialah Pakar Web Tindanan Penuh di RetailAIM Malaysia, tempat beliau bekerja sejak Ogos 2023 dan ditukar penetapan jawatan berkuat kuasa 1 Ogos 2025. Beliau pembangun utama dua sistem: RetailAIM IR yang mengesan produk dalam foto rak (dalam pembangunan), dan pembinaan semula CRM Abbott 2026 (aktif, akses terhad). Sebelum itu beliau pembangun utama RetailAIM® Plus, SaaS ASP.NET Core berbilang penyewa yang digunakan oleh lebih 20 jenama FMCG di Malaysia, Singapura, Thailand dan Filipina, dan kini beliau menjadi perunding kepada pasukannya."
    },
    {
      keys: /\b(abbott|salesforce|crm|whatsapp|otp|bird)\b/,
      en: "The Abbott CRM, live (private) for Abbott Nutrition, was rebuilt in 2026 as a React PWA on a .NET 10 clean-architecture monorepo, with GSAP and three.js micro-animations across its three core flows: customer registration, product purchase and receipt upload. Each registration runs a conditional chain of up to 14 Salesforce API v60.0 calls across dual clouds, with duplicate detection, WhatsApp OTP via the Bird API, and digital consent capture. Infrastructure is defined in Bicep IaC.",
      ms: "CRM Abbott, yang beroperasi dengan akses terhad untuk Abbott Nutrition, dibina semula pada tahun 2026 sebagai React PWA di atas monorepo seni bina bersih .NET 10, dengan animasi mikro GSAP dan three.js merentas tiga aliran teras: pendaftaran pelanggan, pembelian produk dan muat naik resit. Setiap pendaftaran menjalankan rantaian bersyarat sehingga 14 panggilan API Salesforce v60.0 merentas dua awan, dengan pengesanan pendua, OTP WhatsApp menerusi API Bird dan rakaman keizinan digital. Infrastrukturnya ditakrifkan dalam Bicep IaC."
    },
    {
      keys: /\b(government|kerajaan|trm|cidb|span|sirim|kastam|customs|port klang|lppeh|marii|gov)\b/,
      en: "From 2015 to 2023 (7 yrs 10 mos) Ameer was at TRM Nett Systems, shipping 15+ systems for Malaysian agencies — CIDB, SPAN, SIRIM, Royal Malaysian Customs, Port Klang Authority and LPPEH — on web, Android and iOS. Still live today: LPPEH BIS, MARii EEV Label, CIDB CCPM, SPAN eCLAPS, SIRIM Check Your Label, PKA eDCFZ and PKFZ PIMS, plus Kastam eCAF on an isolated network. He also introduced Git company-wide and pioneered Flutter there.",
      ms: "Dari 2015 hingga 2023 (7 thn 10 bln) Ameer berkhidmat di TRM Nett Systems, menyampaikan lebih 15 sistem untuk agensi Malaysia — CIDB, SPAN, SIRIM, Kastam Diraja Malaysia, Lembaga Pelabuhan Klang dan LPPEH — di web, Android dan iOS. Masih beroperasi hari ini: BIS LPPEH, Label EEV MARii, CCPM CIDB, eCLAPS SPAN, Check Your Label SIRIM, eDCFZ PKA dan PIMS PKFZ, serta eCAF Kastam pada rangkaian terasing. Beliau turut memperkenalkan Git di seluruh syarikat dan memelopori Flutter di sana."
    },
    {
      keys: /\b(live|running|production|aktif|beroperasi|masih)\b/,
      en: "Eight of his systems are open to the public right now: RetailAIM Plus (www.retailaim.com), LPPEH BIS (lpeph.gov.my), MARii EEV (eev.marii.my), CIDB CCPM (ccpm.cidb.gov.my), SPAN eCLAPS (eclaps.span.gov.my), SIRIM Check Your Label (Google Play & App Store), PKA eDCFZ (edcfz.pka.gov.my) and PKFZ PIMS (pkfz.com). Private ones are live too: the Abbott CRM, the Promoter Payment System, BackOffice and QuickView, the Motorola Solutions public-safety app, and Kastam eCAF on an isolated network. Every project on this page shows its status.",
      ms: "Lapan sistem beliau terbuka kepada umum sekarang: RetailAIM Plus (www.retailaim.com), BIS LPPEH (lpeph.gov.my), EEV MARii (eev.marii.my), CCPM CIDB (ccpm.cidb.gov.my), eCLAPS SPAN (eclaps.span.gov.my), Check Your Label SIRIM (Google Play & App Store), eDCFZ PKA (edcfz.pka.gov.my) dan PIMS PKFZ (pkfz.com). Sistem dengan akses terhad juga aktif: CRM Abbott, Sistem Pembayaran Promoter, BackOffice dan QuickView, aplikasi keselamatan awam Motorola Solutions, dan eCAF Kastam pada rangkaian terasing. Setiap projek di halaman ini menunjukkan statusnya."
    },
    {
      keys: /\b(skill|stack|tech|teknologi|kemahiran|framework|language|bahasa pengaturcaraan|tool|cloud|azure|awan)\b/,
      en: "Core stack: ASP.NET Core MVC and C# with Entity Framework, ASP.NET Web Forms for older systems, plus Python FastAPI and Laravel/PHP on the backend; React + TypeScript (Vite, TailwindCSS, ShadCN), jQuery, Bootstrap and DevExpress on the frontend; Flutter/Dart, native Android (Kotlin/Java) and iOS (Swift) on mobile; MS SQL Server with stored procedures and Azure SQL for data; Azure DevOps pipelines, App Service and Bicep IaC for delivery. Integrations include Salesforce, SAP, iPay88, SenangPay, eGHL and the WhatsApp Business API.",
      ms: "Tindanan teras: ASP.NET Core MVC dan C# dengan Entity Framework, ASP.NET Web Forms untuk sistem lama, serta Python FastAPI dan Laravel/PHP di hujung belakang; React + TypeScript (Vite, TailwindCSS, ShadCN), jQuery, Bootstrap dan DevExpress di hujung hadapan; Flutter/Dart, Android natif (Kotlin/Java) dan iOS (Swift) untuk mudah alih; MS SQL Server dengan prosedur tersimpan dan Azure SQL untuk data; saluran paip Azure DevOps, App Service dan Bicep IaC untuk penghantaran. Integrasi termasuk Salesforce, SAP, iPay88, SenangPay, eGHL dan API WhatsApp Business."
    },
    {
      keys: /\b(mobile|flutter|android|ios|app store|google play|apps?|mudah alih)\b/,
      en: "Ameer has shipped mobile since 2015: native Android (Kotlin/Java) and iOS (Swift) apps for SIRIM, Port Klang Authority, PKFZ, LPPEH and CIDB — several still on Google Play and the App Store (e.g. SIRIM Check Your Label). He built his company's first Flutter production app (Senai Airport City FZ) and spent 2023 on Motorola Solutions' mission-critical public-safety Android platform.",
      ms: "Ameer telah membangunkan aplikasi mudah alih sejak 2015: aplikasi Android natif (Kotlin/Java) dan iOS (Swift) untuk SIRIM, Lembaga Pelabuhan Klang, PKFZ, LPPEH dan CIDB — beberapa masih di Google Play dan App Store (cth. Check Your Label SIRIM). Beliau membina aplikasi produksi Flutter pertama syarikatnya (Zon Bebas Senai Airport City) dan menghabiskan tahun 2023 pada platform Android keselamatan awam kritikal misi Motorola Solutions."
    },
    {
      keys: /\b(motorola|ncs|public safety|kotlin|mission)\b/,
      en: "In Feb–Aug 2023, via NCS Global Technology, Ameer worked as an Android/iOS developer on Motorola Solutions' mission-critical public-safety Android platform — Kotlin, Java and NDK under defense-in-depth security, high test coverage (JUnit4), and daily code review and incident-response discipline.",
      ms: "Pada Feb–Ogos 2023, menerusi NCS Global Technology, Ameer bertugas sebagai pembangun Android/iOS pada platform Android keselamatan awam kritikal misi Motorola Solutions — Kotlin, Java dan NDK di bawah keselamatan pertahanan berlapis, liputan ujian tinggi (JUnit4), serta disiplin semakan kod dan tindak balas insiden setiap hari."
    },
    {
      keys: /\b(education|study|degree|diploma|uitm|university|belajar|pendidikan|ijazah|universiti|spm|muet)\b/,
      en: "Diploma in Computer Science at UiTM Dungun (2010–2013, CGPA 3.03, FYP: a PHP Bus Ticketing System), then B.IT (Hons.) in Intelligent Systems Engineering at UiTM Shah Alam (2013–2016, FYP: a road-tax sticker recognizer using Tesseract OCR on Android). Also SPM 2009 with an A+ in Mathematics, and MUET Band 3. The certificates open from the Experience section of this page.",
      ms: "Diploma Sains Komputer di UiTM Dungun (2010–2013, PNGK 3.03, PTA: Sistem Tiket Bas PHP), kemudian Sarjana Muda IT (Kepujian) Kejuruteraan Sistem Pintar di UiTM Shah Alam (2013–2016, PTA: pengecam pelekat cukai jalan menggunakan OCR Tesseract pada Android). Turut memperoleh SPM 2009 dengan A+ Matematik dan MUET Band 3. Sijil boleh dibuka dari bahagian Pengalaman di halaman ini."
    },
    {
      keys: /\b(family|wife|married|marriage|children|kids|daughter|sons?|father|dad|born|birth(day)?|personal|hobby|isteri|berkahwin|anak|keluarga|lahir|dilahirkan|kelahiran|bapa|peribadi)\b/,
      en: "Ameer was born in 1992 and grew up entirely in Dungun, Terengganu — kindergarten through secondary school (SMK Balai Besar). Half a life in a small town never limited his dreams beyond being \"just a programmer\". Today he's a husband and father of three — a daughter and two sons — and credits that 24/7 juggle with sharpening his multitasking and his instinct for the most efficient solution. His real dream: seeing his family live a comfortably good life.",
      ms: "Ameer dilahirkan pada tahun 1992 dan dibesarkan sepenuhnya di Dungun, Terengganu — dari tadika hingga sekolah menengah (SMK Balai Besar). Separuh hayat di pekan kecil tidak pernah menghadkan impiannya daripada sekadar menjadi \"pengatur cara semata-mata\". Kini beliau seorang suami dan bapa kepada tiga cahaya mata — seorang puteri dan dua putera — dan tugas 24 jam itulah yang mengasah kebolehan berbilang tugas serta naluri mencari penyelesaian paling cekap. Impian sebenarnya: melihat keluarganya hidup selesa."
    },
    {
      keys: SALARY_KEYS,
      en: "Ameer prefers to discuss compensation directly — his expectations are negotiable and depend on the role. Email ameeradhwa92@gmail.com or use the WhatsApp button when it appears, and he'll be happy to talk numbers.",
      ms: "Ameer lebih gemar membincangkan pampasan secara terus — jangkaannya boleh dirunding dan bergantung pada peranan. E-mel ameeradhwa92@gmail.com atau gunakan butang WhatsApp apabila ia dipaparkan untuk berbincang lanjut."
    },
    {
      keys: /\b(contact|email|hire|reach|hubungi|menghubungi|e-?mel|telefon|phone|linkedin|github|resume|résumé|cv)\b/,
      en: "Email ameeradhwa92@gmail.com (fastest), or find him at linkedin.com/in/ameeradhwa92 and github.com/ameeradhwa92, phone +60 13-961 0053. The résumé PDF is at the top of this page. He's open to hard problems in web, mobile and multi-tenant SaaS.",
      ms: "E-mel ameeradhwa92@gmail.com (paling pantas), atau hubungi beliau di linkedin.com/in/ameeradhwa92 dan github.com/ameeradhwa92, telefon +60 13-961 0053. Resume PDF ada di bahagian atas halaman ini. Beliau terbuka kepada masalah sukar dalam web, mudah alih dan SaaS berbilang penyewa."
    },
    {
      keys: /\b(who|about|experience|years|siapa|pengalaman|tahun|background|latar)\b/,
      en: "Ameer Adhwa Bin Mohamad is a Full Stack Web Specialist from Shah Alam, Malaysia, with more than 12 years in web and mobile work: from a diploma classroom in Dungun to government platforms and multi-tenant SaaS serving 20+ FMCG brands in four countries. 22 of his projects are on the shelf on this page.",
      ms: "Ameer Adhwa Bin Mohamad ialah Pakar Web Tindanan Penuh dari Shah Alam, Malaysia, dengan lebih 12 tahun kerja web dan mudah alih: daripada bilik kuliah diploma di Dungun kepada platform kerajaan dan SaaS berbilang penyewa yang melayani lebih 20 jenama FMCG di empat buah negara. 22 projek beliau ada di rak pada halaman ini."
    }
  ];

  function instantAnswer(text) {
    var q = " " + text.toLowerCase() + " ";
    var best = null, bestScore = 0;
    TOPICS.forEach(function (topic) {
      var m = q.match(new RegExp(topic.keys.source, "g"));
      var score = m ? m.length : 0;
      if (score > bestScore) { bestScore = score; best = topic; }
    });
    return { text: best ? best[lang()] : t("fallbackDefault"), matched: !!best };
  }

  /* did the AI reply amount to "I don't know"? */
  var DONT_KNOW =
    /(don'?t|do not) (have|know)|not (mentioned|available|in the facts)|no (such )?information|cannot (answer|say)|tiada maklumat|tidak (mempunyai|dinyatakan|pasti)/i;

  /* ---------------- dom ---------------- */
  var launcher = document.getElementById("chat-launcher");
  var panel = document.getElementById("chat-panel");
  if (!launcher || !panel) return;
  var log = document.getElementById("chat-log");
  var form = document.getElementById("chat-form");
  var input = document.getElementById("chat-input");
  var chips = document.getElementById("chat-chips");
  var status = document.getElementById("chat-status");
  var statusText = status.querySelector(".chat-status-text");
  var jdPanel = document.getElementById("chat-jd-panel");
  var jdInput = document.getElementById("chat-jd-input");
  var jdFile = document.getElementById("chat-jd-file");
  var jdFileTrigger = document.getElementById("chat-jd-file-trigger");
  var jdFileName = document.getElementById("chat-jd-file-name");
  var jdAnalyze = document.getElementById("chat-jd-analyze");
  var jdExample = document.getElementById("chat-jd-example");
  var jdClear = document.getElementById("chat-jd-clear");
  var jdDisclaimer = document.getElementById("chat-jd-disclaimer");
  var jdStatus = document.getElementById("chat-jd-status");
  var jdProgress = document.getElementById("chat-jd-progress");
  var jdResult = document.getElementById("chat-jd-result");
  var recruiterUI = !!(jdPanel && jdInput && jdFile && jdFileTrigger && jdFileName &&
    jdAnalyze && jdClear && jdDisclaimer && jdStatus && jdResult);

  var open = false, greeted = false, busy = false;
  var aiState = cloudOk ? "cloud" : "off"; /* cloud | off (instant answers only) */
  var cloudFailing = false; /* the last cloud call failed, so the status line must not promise it */
  /* Private mode: the visitor's choice (persisted) and the on-device model's state */
  var privateMode = readFlag("aimeer-private");
  var localCached = readFlag("aimeer-local-ready"); /* a load has succeeded on this browser */
  var localState = "idle"; /* idle | loading | ready | failed */
  var localProgress = { loaded: 0, total: 0 };
  var history = []; /* {role, content} — capped so prefill stays fast */
  var transcript = []; /* full visitor conversation, for the WhatsApp/email handoff */
  var lastUnanswered = ""; /* the question AIMeer couldn't answer */
  var jdState = {
    fileToken: 0,
    fileName: "",
    extractedText: "",
    extractedSource: "",
    deterministicResult: null,
    result: null,
    normalizedText: "",
    resultSource: "",
    scoringMode: "", /* "" | pending | ai | fallback — what produced jdState.result */
    reasoningMode: "unavailable", /* "cloud" | "unavailable" — never "", so renderJdReasoning never
      has to guess a mode from ambient chat-tier state (see FINAL WHOLE-BRANCH REVIEW, I3) */
    reasoningBusy: false,
    reasoningFallback: false,
    reasoningLanguage: "",
    reasoningRequestToken: 0,
    analysisRequestToken: 0,
    statusKind: "idle",
    statusLevel: "",
    statusSource: "",
    statusWarnings: [],
    errorKey: ""
  };

  function addMsg(role, text) {
    var el = document.createElement("div");
    el.className = "chat-msg chat-msg-" + role;
    el.textContent = text;
    log.appendChild(el);
    scrollLogToEnd();
    return el;
  }

  /* Keeps the newest line in view. A reply bubble is appended as three dots and only grows to its
     full height when the answer lands, so the scroll at append time is not enough on its own —
     settleBubbleContent calls this again once the text is in. */
  function scrollLogToEnd() {
    log.scrollTop = log.scrollHeight;
  }

  /* Three dots instead of the literal "Thinking…" string. The string is not dropped — it becomes
     the group's aria-label, so the wait state stays audible to screen readers while sighted users
     see dots. See docs/superpowers/specs/2026-07-30-chat-message-motion-design.md. */
  function setThinkingDots(bubble) {
    bubble.textContent = "";
    bubble.classList.add("thinking");
    var dots = document.createElement("span");
    dots.className = "chat-typing";
    /* role="img" is required here: a bare <span> maps to ARIA role "generic", and ARIA 1.2
       PROHIBITS aria-label on generic elements — browsers silently expose no accessible name for
       it (or its <i> children), so #chat-log's aria-live="polite" region would announce nothing
       while a reply is in flight. role="img" is name-required, so aria-label is legal here and
       is included in the ancestor text-alternative computation, keeping the wait state audible.
       Do not remove this role as "redundant" decoration. */
    dots.setAttribute("role", "img");
    dots.setAttribute("aria-label", t("thinking"));
    for (var index = 0; index < 3; index += 1) {
      dots.appendChild(document.createElement("i"));
    }
    bubble.appendChild(dots);
    return bubble;
  }

  /* The reply lands in the element the dots occupied, so the bubble itself is continuous — it does
     not exit and re-enter. Only the content changes, faded so the swap is not a hard cut.
     The fade fires ONLY on the dots-to-text transition, so a second call on a settled bubble
     cannot strobe it. */
  function settleBubbleContent(bubble, text) {
    var wasThinking = bubble.classList.contains("thinking");
    bubble.classList.remove("thinking");
    bubble.textContent = text;
    scrollLogToEnd();
    if (!wasThinking) return;
    /* chat-msg-settle now sets a plain low opacity; .chat-msg carries the opacity transition.
       Adding the class here is batched with the textContent write above (no reflow between them),
       so it drops straight to the low opacity with no visible step. Reading offsetWidth forces
       the browser to commit that as the current style; removing the class right after is what
       then transitions opacity back to 1. */
    bubble.classList.add("chat-msg-settle");
    void bubble.offsetWidth;
    bubble.classList.remove("chat-msg-settle");
  }

  function formatScore(value) {
    var rounded = Math.round((Number(value) || 0) * 10) / 10;
    return String(rounded).replace(/\.0$/, "");
  }

  function sourceLabel(source) {
    return source === "pdf" ? t("jdSourcePdf")
      : source === "docx" ? t("jdSourceDocx")
        : t("jdSourcePaste");
  }

  function confidenceLabel(level) {
    return level === "high" ? t("jdResultConfidenceHigh")
      : level === "medium" ? t("jdResultConfidenceMedium")
        : t("jdResultConfidenceLow");
  }

  function localizeExtractorMessage(message) {
    var text = String(message || "");
    if (text.indexOf("larger than 10 MB") !== -1) return t("jdErrorFileSize");
    if (text.indexOf("Only PDF and DOCX files are supported") !== -1) return t("jdErrorFileType");
    if (text.indexOf("Could not read this PDF locally") !== -1) return t("jdErrorPdf");
    if (text.indexOf("No readable text was found in this PDF") !== -1) return t("jdWarnPdfNoText");
    if (text.indexOf("This DOCX file is unsupported, encrypted, or malformed") !== -1) return t("jdErrorDocx");
    if (text.indexOf("No readable text was found in this DOCX") !== -1) return t("jdWarnDocxNoText");
    if (text.indexOf("Only the first 60,000 characters were analyzed locally") !== -1) return t("jdWarnTrimmed");
    if (text.indexOf("No recognizable section headings were found") !== -1) return t("jdWarnGenericText");
    return text;
  }

  function extractorErrorKey(message) {
    var text = String(message || "");
    if (text.indexOf("larger than 10 MB") !== -1) return "jdErrorFileSize";
    if (text.indexOf("Only PDF and DOCX files are supported") !== -1) return "jdErrorFileType";
    if (text.indexOf("Could not read this PDF locally") !== -1) return "jdErrorPdf";
    if (text.indexOf("This DOCX file is unsupported, encrypted, or malformed") !== -1) return "jdErrorDocx";
    if (text.indexOf("No readable text was found in this PDF") !== -1) return "jdWarnPdfNoText";
    if (text.indexOf("No readable text was found in this DOCX") !== -1) return "jdWarnDocxNoText";
    return "jdErrorUnavailable";
  }

  function setJdFileName() {
    if (!recruiterUI) return;
    jdFileName.textContent = jdState.fileName || t("jdFileEmpty");
  }

  function clearJdResult(invalidateAnalysis) {
    if (invalidateAnalysis !== false) {
      jdState.analysisRequestToken = nextAnalysisToken(jdState.analysisRequestToken);
    }
    jdState.reasoningRequestToken = nextExplanationToken(jdState.reasoningRequestToken);
    jdState.deterministicResult = null;
    jdState.result = null;
    jdState.normalizedText = "";
    jdState.resultSource = "";
    jdState.scoringMode = "";
    jdState.reasoningMode = "unavailable";
    jdState.reasoningBusy = false;
    jdState.reasoningFallback = false;
    jdState.reasoningLanguage = "";
    if (recruiterUI) jdResult.innerHTML = "";
  }

  function reasoningLanguage() {
    return root.dataset.lang === "ms" ? "ms" : "en";
  }

  /* JD scoring is cloud-only (Task 3b): jdState.reasoningMode is only ever explicitly set
     to "cloud" or "unavailable" by the request flow below, never derived from the general
     chat tier's on-device/waiting state. There used to be a getJdReasoningMode() helper that
     fell back to computeJdReasoningMode(aiState, route, ...) whenever reasoningMode was falsy
     — that fallback could report "local" or "waiting" (borrowed from the general chat AI
     tier) even though recruiter reasoning itself never runs on-device, so the UI could claim
     "ran on this device" or "will stay on this device" for a request that in fact only ever
     goes to the cloud Worker or nowhere at all. Removed; see FINAL WHOLE-BRANCH REVIEW, I3. */
  function reasoningStatusKey(mode) {
    if (jdState.reasoningFallback) return "jdReasonStatusFallback";
    if (mode === "cloud" && jdState.scoringMode === "ai" && jdState.result &&
      jdState.result.reasoningEngine === "clef") return "jdReasonStatusClef";
    return mode === "cloud" ? "jdReasonStatusCloud" : "jdReasonStatusUnavailable";
  }

  function setJdStatus(kind, options) {
    jdState.statusKind = kind || "idle";
    jdState.statusLevel = options && options.level ? options.level : "";
    jdState.statusSource = options && options.source ? options.source : "";
    jdState.statusWarnings = options && options.warnings ? options.warnings.slice() : [];
    jdState.errorKey = options && options.errorKey ? options.errorKey : "";
    renderJdStatus();
  }

  function renderJdStatus() {
    if (!recruiterUI) return;
    var message = "";
    if (jdState.statusKind === "reading") message = t("jdStatusReading");
    else if (jdState.statusKind === "scoring") message = t("jdStatusScoring");
    else if (jdState.statusKind === "aiScoring") {
      message = t("jdAiStatusScoring");
      if (jdState.statusWarnings.length) message += " " + jdState.statusWarnings.join(" ");
    } else if (jdState.statusKind === "aiRetrying") {
      message = t("jdAiStatusRetrying");
      if (jdState.statusWarnings.length) message += " " + jdState.statusWarnings.join(" ");
    } else if (jdState.statusKind === "loaded") {
      /* a file without readable text is not ready: its warning says so and what to do */
      message = (jdState.statusLevel === "error" ? [] : [t("jdStatusLoaded")])
        .concat(jdState.statusWarnings).join(" ") || t("jdErrorMissingText");
    } else if (jdState.statusKind === "pasted") {
      message = t("jdStatusPasted");
    } else if (jdState.statusKind === "scored") {
      message = formatT("jdStatusScored", { source: sourceLabel(jdState.statusSource) });
      if (jdState.statusWarnings.length) message += " " + jdState.statusWarnings.join(" ");
    } else if (jdState.statusKind === "error") {
      message = t(jdState.errorKey || "jdErrorUnavailable");
    } else {
      message = t("jdStatusIdle");
    }
    jdStatus.className = "chat-jd-status" +
      (jdState.statusLevel === "error" ? " is-error" : jdState.statusLevel === "success" ? " is-success" : "");
    jdStatus.textContent = message;
    renderJdProgress();
  }

  /* Driven from statusKind so the bar cannot disagree with the message above it. */
  function renderJdProgress() {
    if (!jdProgress) return;
    jdProgress.hidden = !isJdProgressVisible(jdState.statusKind);
  }

  /* The status line's source and extractor warnings belong to the deterministic pass;
     automatic AI scoring only swaps the headline while its request is in flight. */
  function markJdScoringInFlight() {
    setJdStatus("aiScoring", {
      source: jdState.statusSource,
      warnings: jdState.statusWarnings.slice()
    });
  }

  function markJdScoringRetrying() {
    setJdStatus("aiRetrying", {
      source: jdState.statusSource,
      warnings: jdState.statusWarnings.slice()
    });
  }

  function markJdScoringSettled() {
    setJdStatus("scored", {
      level: "success",
      source: jdState.statusSource,
      warnings: jdState.statusWarnings.slice()
    });
  }

  function createJdNode(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function createJdBadge(text, className) {
    return createJdNode("span", "chat-jd-badge " + className, text);
  }

  function matchLevelLabel(level) {
    return level === "direct-professional" ? t("jdReasonMatchDirectProfessional")
      : level === "adjacent-professional" ? t("jdReasonMatchAdjacentProfessional")
        : level === "transferable-professional" ? t("jdReasonMatchTransferableProfessional")
          : level === "academic-foundation" ? t("jdReasonMatchAcademicFoundation")
            : level === "learning-bridge" ? t("jdReasonMatchLearningBridge")
              : level === "explicit-gap" ? t("jdReasonMatchExplicitGap")
                : t("jdReasonMatchUnverified");
  }

  function renderReasoningTextRow(parent, labelKey, text) {
    var value = String(text || "").replace(/\s+/g, " ").trim();
    if (!value) return;
    var row = createJdNode("p", "chat-jd-reason-row");
    row.appendChild(createJdNode("span", "chat-jd-reason-label", t(labelKey) + ": "));
    row.appendChild(createJdNode("span", "", value));
    parent.appendChild(row);
  }

  /* Clef's weight on the level it chose. Shown as "how sure the decision model was", never as a
     probability that Ameer can do the job — that is a different claim, and not one it makes.
     motion.js grows the bar from --p; without it the bar simply renders at its width. */
  function renderDecisionMeter(probability) {
    var percent = Math.round(Math.max(0, Math.min(1, probability)) * 100);
    var meter = createJdNode("div", "chat-jd-meter");
    var track = createJdNode("span", "chat-jd-meter-track");
    track.setAttribute("aria-hidden", "true");
    var bar = createJdNode("i", "chat-jd-meter-bar");
    bar.style.setProperty("--p", String(percent / 100));
    track.appendChild(bar);
    meter.appendChild(track);
    meter.appendChild(createJdNode("span", "chat-jd-meter-label", formatT("jdDecisionProbability", { p: percent })));
    return meter;
  }

  /* The AI sometimes overlooks what Ameer has studied or vouches for himself. The lists go by the proof in the
     profile, so the card does too, and drops what the AI wrote about it being absent. */
  function wasOverlooked(item) {
    return item.classification === "partial" && (item.matchLevel === "unverified" || item.matchLevel === "explicit-gap");
  }
  function overlookedLabel(item) {
    return item.evidenceType === "professional" ? t("jdReasonMatchAdjacentProfessional")
      : item.evidenceType === "user-provided" ? t("jdReasonMatchOwnWord") : t("jdReasonMatchAcademicFoundation");
  }

  /* what the profile says, in the language of the page: its records are in English, the proof sentences in both */
  function evidenceText(item) {
    var proof = Array.isArray(item.evidence) ? item.evidence : [];
    var records = Array.isArray(item.evidenceRecords) ? item.evidenceRecords : [];
    if (proof.length && (lang() === "ms" || !records.length)) return proof.map(proofText).join("; ");
    return records.map(function (entry) {
      if (!entry) return "";
      return entry.sourceLabel ? entry.claim + " (" + entry.sourceLabel + ")" : entry.claim;
    }).filter(Boolean).join("; ");
  }

  /* the AI's decision on each requirement, closed until someone wants to check one */
  function renderRequirementReasoning(result, engine, baseline) {
    var items = Array.isArray(result && result.requirementReasoning) ? result.requirementReasoning : [];
    var section = createJdNode("details", "chat-jd-section chat-jd-each");
    section.appendChild(createJdNode("summary", "chat-jd-section-h", t("jdReasonRequirements")));
    var list = createJdNode("div", "chat-jd-requirement-list");
    items.forEach(function (item) {
      var card = document.createElement("details");
      card.className = "chat-jd-requirement-card";
      var summary = document.createElement("summary");
      summary.className = "chat-jd-requirement-summary";
      summary.appendChild(createJdNode("span", "chat-jd-term", jdTerm(item)));
      var overlooked = wasOverlooked(item);
      summary.appendChild(createJdBadge(overlooked ? overlookedLabel(item) : matchLevelLabel(item.matchLevel), item.verified ? "is-professional" : "is-user"));
      if (typeof item.probability === "number" && !overlooked) summary.appendChild(renderDecisionMeter(item.probability));
      card.appendChild(summary);

      var body = createJdNode("div", "chat-jd-requirement-body");
      renderReasoningTextRow(body, "jdReasonIntentLabel", item.recruiterIntent);
      renderReasoningTextRow(body, "jdReasonOutcomeLabel", item.expectedOutcome);
      renderReasoningTextRow(body, "jdReasonBoundaryLabel", overlooked ? jdNote(item, engine, baseline) : item.limitation);
      /* for work done directly, Clef's template only repeats the badge */
      if (!overlooked && (engine !== "clef" || !item.verified)) renderReasoningTextRow(body, "jdReasonFramingLabel", item.recruiterFraming);
      if (!overlooked) renderReasoningTextRow(body, "jdReasonVerificationLabel", item.verificationQuestion);
      if (Array.isArray(item.transferableCapabilities) && item.transferableCapabilities.length) {
        renderReasoningTextRow(body, "jdReasonCapabilitiesLabel", item.transferableCapabilities.join(", "));
      }
      renderReasoningTextRow(body, "jdReasonEvidenceLabel", evidenceText(item));
      card.appendChild(body);
      list.appendChild(card);
    });
    section.appendChild(list);
    return section;
  }

  /* ---------------- the report's lists ----------------
     Every value can come from the model or the posting, so it is all written with textContent. */

  /* the posting's own word where it has one: "CI/CD", not "Production delivery" */
  function jdTerm(item) { return jdWords((item && (item.said || item.term)) || ""); }

  /* a duration is read into English, whatever the posting's language: "5 tahun" becomes "5 years" */
  function jdWords(term) { return lang() === "ms" ? term.replace(/^(\d[\d.]*\+?) years?(?: of)?(?= |$)/, "$1 tahun") : term; }

  /* What the report lists: from the AI's result, or from the keyword pass when the AI did not finish.
     `more` is what was read but not judged one by one. */
  function reportLists(result, baseline) {
    var sections = result.sections;
    if (sections && typeof sections === "object") {
      return {
        done: sections.verifiedStrengths || [],
        close: sections.transferableAdvantages || [],
        missing: (sections.explicitGaps || []).concat(sections.unverifiedRequirements || []),
        more: result.unjudged || { done: [], close: [], missing: [], lines: [] }
      };
    }
    var all = Array.isArray(baseline.requirements) ? baseline.requirements : [];
    var missing = all.filter(function (item) { return item.classification === "gap" || item.classification === "unverified"; });
    var named = missing.filter(function (item) { return item.named; });
    return {
      done: all.filter(function (item) { return item.classification === "strong"; }),
      close: all.filter(function (item) { return item.classification === "partial"; }),
      missing: named,
      more: { done: [], close: [], missing: [], lines: missing.filter(function (item) { return !item.named; }).map(function (item) { return item.term; }) }
    };
  }

  /* The evidence in aimeer-profile.json and jd-matcher.js is project names plus these sentences, which
     the report prints as they are. Every sentence there needs its Malay here. */
  var PROOF_MS = {
    "Bachelor of Information Technology (Hons.) Intelligent Systems Engineering": "Sarjana Muda Teknologi Maklumat (Kepujian), Kejuruteraan Sistem Pintar",
    "Bachelor of Information Technology (Hons.) Intelligent Systems Engineering, UiTM Shah Alam": "Sarjana Muda Teknologi Maklumat (Kepujian), Kejuruteraan Sistem Pintar, UiTM Shah Alam",
    "Diploma in Computer Science, UiTM Dungun": "Diploma Sains Komputer, UiTM Dungun",
    "Professional working language": "Bahasa kerja profesional",
    "First language": "Bahasa pertama",
    "Works in English and Bahasa Malaysia": "Bekerja dalam bahasa Inggeris dan Bahasa Malaysia",
    "The team at RetailAIM works in Agile": "Pasukan di RetailAIM bekerja secara Agile",
    "Claude Code and Codex, on shelf image recognition, the Abbott CRM, Plus BackOffice and this site": "Claude Code dan Codex, untuk pengecaman imej rak, CRM Abbott, Plus BackOffice dan laman ini",
    "Business requirements for retail, payment and government systems": "Keperluan perniagaan untuk sistem runcit, pembayaran dan kerajaan",
    "SQL Server, Azure SQL, PostgreSQL, MySQL and SQLite, across the projects on this page": "SQL Server, Azure SQL, PostgreSQL, MySQL dan SQLite, merentas projek di halaman ini",
    "Code review and incident response for Motorola Solutions; pull-request approval and automated tests at RetailAIM": "Semakan kod dan tindak balas insiden untuk Motorola Solutions; kelulusan permintaan tarik dan ujian automatik di RetailAIM",
    "Azure DevOps pipelines with pull-request approval, and staging and production slots": "Talian paip Azure DevOps dengan kelulusan permintaan tarik, serta slot pementasan dan pengeluaran",
    "Work with government agencies, consumer-goods brands and project teams": "Bekerja dengan agensi kerajaan, jenama barangan pengguna dan pasukan projek",
    "Systems at TRM Nett Systems": "Sistem di TRM Nett Systems",
    "Mobile app projects": "Projek aplikasi mudah alih",
    "Introduced at TRM Nett Systems": "Diperkenalkan di TRM Nett Systems",
    "Daily work at RetailAIM": "Kerja harian di RetailAIM",
    "iPhone app work at TRM Nett Systems": "Kerja aplikasi iPhone di TRM Nett Systems",
    "Mobile app work at TRM Nett Systems": "Kerja aplikasi mudah alih di TRM Nett Systems",
    "Integration work at RetailAIM": "Kerja integrasi di RetailAIM",
    "Neural networks and data mining, in the Intelligent Systems Engineering degree": "Rangkaian neural dan perlombongan data, dalam ijazah Kejuruteraan Sistem Pintar",
    "Automated tests for .NET work": "Ujian automatik untuk kerja .NET",
    "Part of the Bachelor of Information Technology (Hons.) Intelligent Systems Engineering": "Sebahagian daripada Sarjana Muda Teknologi Maklumat (Kepujian), Kejuruteraan Sistem Pintar",
    "Part of the Diploma in Computer Science": "Sebahagian daripada Diploma Sains Komputer"
  };

  function proofText(entry) { return lang() === "ms" && PROOF_MS[entry] || entry; }

  /* a requirement's evidence: the projects it names, and anything else in words */
  function readProof(item) {
    var ids = [], words = [];
    (Array.isArray(item.evidence) ? item.evidence : []).forEach(function (entry) {
      var named = window.SHOP && window.SHELF && entry.length <= 45 ? window.SHELF.mentions(entry) : [];
      if (named.length === 1) ids.push(named[0]);
      else words.push(proofText(entry));
    });
    return { ids: ids, words: words };
  }

  /* Where Ameer did it: projects as links that take the pack off the shelf, years as a link to the jobs
     they are counted from, and anything else in words. */
  function appendProof(parent, item, baseline) {
    var where = createJdNode("p", "chat-jd-where");
    var proof = readProof(item), ids = proof.ids, words = proof.words;
    if (item.classification === "strong" && typeof item.yearsRequired === "number" && baseline.documentedYears) {
      var years = createJdNode("a", "", formatT("jdYearsProof", { n: baseline.documentedYears }));
      years.href = "#years";
      where.appendChild(years);
    } else if (ids.length || words.length) {
      if (ids.length) window.SHOP.names(ids.slice(0, 3)).forEach(function (part) { where.append(part); });
      if (words.length) where.append((ids.length ? "; " : "") + words.join("; "));
    } else {
      where.textContent = (item.evidenceRecords || []).map(function (record) {
        return record && record.claim;
      }).filter(Boolean).join(" ");
    }
    if (where.textContent) parent.appendChild(where);
  }

  /* One sentence on why an item is not simply done. Clef's sentences are templates that repeat the
     heading they stand under, so of those only the ones that name related work are worth printing. */
  function jdNote(item, engine, baseline) {
    var level = item.matchLevel;
    if (item.classification === "gap" && typeof item.yearsRequired === "number") {
      return baseline.documentedYears ? formatT("jdYearsGap", { n: baseline.documentedYears }) : "";
    }
    if (item.lifted || level === "learning-bridge") return item.recruiterFraming || item.limitation || "";
    if (item.classification === "partial") {
      return item.evidenceType === "professional" ? t("jdCloseDuration")
        : item.evidenceType === "user-provided" ? t("jdCloseOwnWord") : t("jdCloseStudied");
    }
    return engine === "clef" ? "" : (item.limitation || "");
  }

  function renderReportList(titleKey, items, options) {
    var section = createJdNode("section", "chat-jd-section");
    section.appendChild(createJdNode("h5", "chat-jd-section-h", t(titleKey)));
    var also = options.also || [];
    if (!items.length && !also.length) {
      section.appendChild(createJdNode("p", "chat-jd-empty", t(options.emptyKey)));
    } else if (items.length) {
      var list = createJdNode("ul", "chat-jd-match-list");
      items.forEach(function (item) {
        var li = createJdNode("li", "chat-jd-match-item");
        li.appendChild(createJdNode("p", "chat-jd-term", jdTerm(item)));
        if (options.proof) appendProof(li, item, options.baseline);
        var note = options.note ? jdNote(item, options.engine, options.baseline) : "";
        if (note) li.appendChild(createJdNode("p", "chat-jd-framing", note));
        list.appendChild(li);
      });
      section.appendChild(list);
    }
    if (also.length) {
      section.appendChild(createJdNode("p", "chat-jd-also", formatT(items.length ? options.alsoKey : options.onlyKey, { terms: also.map(jdWords).join(", ") })));
    }
    return section;
  }

  function joinOr(terms) {
    if (terms.length < 2) return terms.join("");
    return terms.slice(0, -1).join(", ") + " " + t("jdOr") + " " + terms[terms.length - 1];
  }

  /* At most five questions, about what is missing first: that is what an interview has to settle. One
     question covers all the missing technologies, instead of the same sentence once for each. */
  function reportQuestions(lists, engine) {
    var own = engine === "llm"; /* gpt-oss writes a question for each requirement; Clef's are templates */
    var questions = [];
    function add(question) {
      question = String(question || "").trim();
      if (question && questions.indexOf(question) === -1) questions.push(question);
    }
    /* the gaps the AI did not judge are gaps all the same */
    var tools = lists.missing.filter(function (item) { return item.named !== false && typeof item.yearsRequired !== "number"; }).map(jdTerm)
      .concat(lists.more.missing.filter(function (term) { return !/^\d/.test(term); }));
    var lines = lists.missing.filter(function (item) { return item.named === false; });
    if (own) {
      lists.missing.slice(0, 3).forEach(function (item) { add(item.verificationQuestion); });
    }
    if (!questions.length && tools.length) add(formatT("jdAskMissing", { terms: joinOr(tools.slice(0, 6)) }));
    if (!own) {
      lines.slice(0, 2).forEach(function (item) {
        add(formatT("jdAskLine", { line: String(item.original || jdTerm(item)).replace(/^[\s\-*•]+|[\s.;]+$/g, "") }));
      });
    }
    lists.close.slice(0, 2).forEach(function (item) {
      add((own || item.lifted) && item.verificationQuestion ? item.verificationQuestion : formatT("jdAskClose", { term: jdTerm(item) }));
    });
    if (!lists.close.length && lists.more.close.length) add(formatT("jdAskClose", { term: jdWords(lists.more.close[0]) }));
    /* the last question is about something a project shows, not about a language or a degree */
    var done = lists.done.filter(function (item) { return typeof item.yearsRequired !== "number"; });
    var shown = done.filter(function (item) { return readProof(item).ids.length; })[0] || done[0];
    if (shown) add(own && shown.verificationQuestion ? shown.verificationQuestion : formatT("jdAskDone", { term: jdTerm(shown) }));
    return questions.slice(0, 5);
  }

  function renderReportInterview(questions) {
    var section = createJdNode("section", "chat-jd-section jd-report-interview");
    section.appendChild(createJdNode("h5", "chat-jd-section-h", t("jdReasonInterviewQuestions")));
    var list = createJdNode("ul", "chat-jd-topic-list");
    questions.forEach(function (question) { list.appendChild(createJdNode("li", "", question)); });
    section.appendChild(list);
    return section;
  }

  function fitBandKey(band) {
    return band === "strong" ? "jdFitStrong"
      : band === "good" ? "jdFitGood"
        : band === "partial" ? "jdFitPartial"
          : "jdFitLimited";
  }

  var JD_LINES_NAMED = 5;

  /* How the score came about, last, for whoever wants to check it. reasoningMode is "cloud" when a request
     was sent and "unavailable" when none was; it is never guessed from the chat's state. */
  function renderJdReasoning(report, result, more) {
    var cloud = (jdState.reasoningMode || "unavailable") === "cloud";
    var section = createJdNode("section", "chat-jd-section chat-jd-reasoning");
    section.appendChild(createJdNode("h5", "chat-jd-section-h", t("jdReasonTitle")));
    section.appendChild(createJdNode("p", "chat-jd-hint", t(reasoningStatusKey(cloud ? "cloud" : "unavailable"))));
    if (result.adjusted) section.appendChild(createJdNode("p", "jd-report-calibrated", t("jdCalibratedNote")));
    if (more.lines.length) {
      var named = more.lines.slice(0, JD_LINES_NAMED);
      section.appendChild(createJdNode("p", "chat-jd-meta", formatT(more.lines.length > named.length ? "jdMoreLinesCut" : "jdMoreLines", {
        lines: named.join("; "), n: more.lines.length - named.length
      })));
    }
    section.appendChild(createJdNode("p", "chat-jd-meta", t(cloud ? "jdReasonPrivacyCloud" : "jdReasonPrivacyUnavailable")));
    report.appendChild(section);
  }

  /* The match report. It leads with the verdict in words; the percentage is detail. While the AI is still
     working there is no report at all: the keyword score alone would read as the answer, and the status
     line under the form already says what is happening. See
     docs/superpowers/specs/2026-07-30-recruiter-copilot-ai-scoring-design.md. */
  function renderJdResult() {
    if (!recruiterUI) return;
    jdResult.replaceChildren();
    if (!jdState.result || jdState.scoringMode === "pending") return;

    var result = jdState.result;
    var baseline = jdState.deterministicResult || result;
    var isFallback = jdState.scoringMode === "fallback";
    var engine = result.reasoningEngine === "clef" ? "clef" : result.sections ? "llm" : "keywords";
    var lists = reportLists(result, baseline);
    var report = createJdNode("section", "jd-report");

    if (isFallback) report.appendChild(createJdNode("h4", "jd-report-band", t("jdFallbackLabel")));
    else if (result.fitBand) report.appendChild(createJdNode("h4", "jd-report-band", t(fitBandKey(result.fitBand))));

    var narrativeText = String(result.reasoningNarrative || "").trim();
    if (narrativeText) report.appendChild(createJdNode("p", "jd-report-narrative", narrativeText));

    /* finalScore exists only once the AI's scores have merged */
    var scoreValue = typeof result.finalScore === "number" ? result.finalScore : baseline.score;
    report.appendChild(createJdNode("p", "jd-report-score", formatT("jdScoreLine", {
      score: formatScore(scoreValue),
      confidence: confidenceLabel(resolveConfidenceLevel(jdState.scoringMode, result, baseline))
    })));

    report.appendChild(renderReportList("jdReasonVerifiedStrengths", lists.done, {
      emptyKey: "jdNoMatches", proof: true, baseline: baseline, also: lists.more.done, alsoKey: "jdAlsoDone", onlyKey: "jdOnlyDone"
    }));
    if (lists.close.length || lists.more.close.length) {
      report.appendChild(renderReportList("jdReasonTransferableAdvantages", lists.close, {
        proof: true, note: true, engine: engine, baseline: baseline, also: lists.more.close, alsoKey: "jdAlsoClose", onlyKey: "jdOnlyClose"
      }));
    }
    report.appendChild(renderReportList("jdReasonPriorityGaps", lists.missing, {
      emptyKey: "jdNothingMissing", note: true, engine: engine, baseline: baseline, also: lists.more.missing, alsoKey: "jdAlsoMissing", onlyKey: "jdOnlyMissing"
    }));

    var questions = reportQuestions(lists, engine);
    if (questions.length) report.appendChild(renderReportInterview(questions));
    if (Array.isArray(result.requirementReasoning) && result.requirementReasoning.length) {
      report.appendChild(renderRequirementReasoning(result, engine, baseline));
    }
    renderJdReasoning(report, result, lists.more);
    jdResult.appendChild(report);

    /* The disclaimer and the WhatsApp/email card belong to the report, not to the chat log, which is
       closed while the recruiter reads this. */
    jdResult.appendChild(createJdNode("p", "chat-jd-result-disclaimer", t("jdDisclaimer")));
    jdResult.appendChild(buildHandoffCard("chat-jd-section chat-jd-handoff", "handoffPromptMatch"));
  }

  /* A report just settled. motion.js — the only place GSAP drives the page — choreographs it; with
     no listener (reduced motion, GSAP missing) the event is a no-op and the report is already final.
     Fired once per settle, never from renderJdResult, which also re-renders on language changes. */
  function announceJdReport(mode) {
    showReport();
    try {
      document.dispatchEvent(new CustomEvent("aimeer:jd-report", { detail: { mode: mode } }));
    } catch (e) { }
  }

  function resetRecruiterState() {
    if (!recruiterUI) return;
    jdState.fileToken += 1;
    jdState.fileName = "";
    jdState.extractedText = "";
    jdState.extractedSource = "";
    if (jdInput) jdInput.value = "";
    if (jdFile) jdFile.value = "";
    setJdFileName();
    clearJdResult();
    setJdStatus("idle");
  }

  /* from the chat to the matcher: it has its own section on the page */
  function goToMatcher() {
    if (!recruiterUI) return;
    if (open) closePanel();
    var section = document.getElementById("match");
    if (section && section.scrollIntoView) section.scrollIntoView();
    jdInput.focus({ preventScroll: true });
  }

  function setStatus(mode) {
    status.className = "chat-status chat-status-" + mode;
    statusText.textContent = mode === "cloud" ? t("statusCloud")
      : mode === "local" ? t("statusLocal")
      : mode === "local-loading" ? formatT("statusLocalLoading", { pct: localPercent() })
      : t("statusInstant");
  }

  /* Private mode never borrows the cloud, so until its model is ready it reads as instant. */
  function refreshStatus() {
    if (privateMode && localState === "ready") setStatus("local");
    else if (privateMode && localState === "loading") setStatus("local-loading");
    else if (privateMode) setStatus("instant");
    else setStatus(aiState === "cloud" && !cloudFailing ? "cloud" : "instant");
  }
  function noteCloud(works) {
    cloudFailing = !works;
    refreshStatus();
  }

  function refreshLangBits() {
    var activeLanguage = reasoningLanguage();
    if (jdState.reasoningBusy && jdState.reasoningLanguage && jdState.reasoningLanguage !== activeLanguage) {
      /* A structured response is language-specific.  Leave the deterministic
         baseline visible and invalidate the in-flight response. */
      jdState.reasoningRequestToken = nextExplanationToken(jdState.reasoningRequestToken);
      jdState.reasoningBusy = false;
      jdState.reasoningMode = "unavailable";
      jdState.reasoningFallback = false;
      jdState.reasoningLanguage = "";
      jdState.result = jdState.deterministicResult;
      /* no AI score applies to the new language, so the report is the keyword estimate */
      jdState.scoringMode = "fallback";
      markJdScoringSettled();
    }
    input.placeholder = t("placeholder");
    /* setThinkingDots snapshots t("thinking") into the dots group's aria-label when it builds it;
       a reply in flight during an EN/BM switch would otherwise keep announcing the old language. */
    var typing = log.querySelector(".chat-typing");
    if (typing) typing.setAttribute("aria-label", t("thinking"));
    refreshStatus();
    renderPrivate();
    if (recruiterUI) {
      jdInput.placeholder = t("jdInputPlaceholder");
      jdDisclaimer.textContent = t("jdDisclaimer");
      setJdFileName();
      renderJdStatus();
      renderJdResult();
    }
  }

  /* keep dynamic strings in step with the EN/BM toggle */
  new MutationObserver(refreshLangBits)
    .observe(root, { attributes: true, attributeFilter: ["data-lang"] });

  if (recruiterUI) refreshLangBits();

  /* ---------------- open / close ---------------- */
  function openPanel() {
    panel.hidden = false;
    void panel.offsetWidth;
    panel.classList.add("open");
    launcher.classList.add("hidden");
    launcher.setAttribute("aria-expanded", "true");
    open = true;
    if (!greeted) {
      greeted = true;
      addMsg("bot", privateMode ? t("greetingPrivate") : t("greeting"));
    }
    refreshLangBits();
    /* opening the chat is intent: a visitor who chose Private mode gets its model warming up */
    if (privateMode && localState === "idle") startLocal();
    /* a model already on disk can stand in for a failed cloud call; that needs the gate */
    else if (localCached) checkLocalGate();
    input.focus();
  }

  function closePanel() {
    panel.classList.remove("open");
    launcher.classList.remove("hidden");
    launcher.setAttribute("aria-expanded", "false");
    open = false;
    setTimeout(function () { if (!open) panel.hidden = true; }, 340);
    launcher.focus();
  }

  launcher.addEventListener("click", openPanel);
  panel.querySelector(".chat-close").addEventListener("click", closePanel);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && open) closePanel();
  });

  refreshStatus();


  /* ---------------- tier 2: cloud relay ---------------- */
  /* Resolves to { reply, action }. `action` is the Worker's Clef triage: "salary" and "handoff"
     arrive with no reply on purpose (nothing was generated), "jd" and "answer" with one. A Worker
     from before triage sends no action, which reads as "answer". */
  var TRIAGE_ACTIONS = ["answer", "salary", "handoff", "jd"];

  /* A chat bubble shows its text as it is. The model is asked for plain sentences, and any Markdown
     that slips through is turned back into plain writing here. */
  function plainText(reply) {
    return String(reply || "")
      .replace(/```[^\n]*\n?/g, "")
      .replace(/^[ \t]*\|?[ \t:|-]*-{3,}[ \t:|-]*\|?[ \t]*$/gm, "")
      .replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, function (row, cells) {
        return cells.split("|").map(function (cell) { return cell.trim(); }).filter(Boolean).join(", ");
      })
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "")
      .replace(/^([ \t]*)[-*][ \t]+/gm, "• ")
      .replace(/\[([^\]\n]+)\]\((?:https?:\/\/|mailto:)([^)\s]+)\)/g, function (link, label, address) {
        return address.indexOf(label.replace(/^https?:\/\//, "")) === 0 ? label : label + " (" + address + ")";
      })
      .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
      .replace(/(^|[\s(])\*(?=\S)([^*\n]*[^\s*])\*(?=[\s).,;:!?]|$)/gm, "$1$2")
      .replace(/`([^`\n]+)`/g, "$1")
      .replace(/[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function askCloud(text) {
    history.push({ role: "user", content: text });
    if (history.length > 8) history = history.slice(-8);
    return fetch(CLOUD_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "chat", messages: history })
    }).then(function (r) {
      if (!r.ok) throw new Error("cloud-" + r.status);
      return r.json();
    }).then(function (d) {
      var reply = plainText(d && d.reply);
      var action = d && TRIAGE_ACTIONS.indexOf(d.action) !== -1 ? d.action : "answer";
      if (action === "salary" || action === "handoff") return { reply: "", action: action };
      if (!reply) throw new Error("cloud-empty");
      history.push({ role: "assistant", content: reply });
      return { reply: reply, action: action };
    });
  }

  /* The Worker's jd-scoring mode accepts exactly these keys and rejects any body that
     carries messages or system — the system prompt is assembled server-side on purpose.
     jdText is whatever JDReasoning.buildInput's screen already approved (the JD's own
     prose, or a withheld-notice when it carried personal identifiers); nothing here
     re-derives or re-screens it, and 12000 mirrors the Worker's own clip so an oversize
     payload never round-trips. */
  function buildJdScoringCloudPayload(input, mode) {
    var safeInput = input || {};
    var evidenceIds = (Array.isArray(safeInput.evidenceRegistry) ? safeInput.evidenceRegistry : [])
      .map(function (record) { return record && typeof record.id === "string" ? record.id : ""; })
      .filter(Boolean);
    return {
      mode: mode === "jd-decide" ? "jd-decide" : "jd-scoring",
      language: safeInput.language === "ms" ? "ms" : "en",
      jdText: String(safeInput.jdText || "").slice(0, 12000),
      deterministicInput: {
        requirements: Array.isArray(safeInput.requirements) ? safeInput.requirements : [],
        deterministicResult: safeInput.deterministicResult && typeof safeInput.deterministicResult === "object"
          ? safeInput.deterministicResult
          : {}
      },
      evidenceIds: evidenceIds
    };
  }

  function requestJdScoringViaCloud(input, mode) {
    return fetch(CLOUD_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildJdScoringCloudPayload(input, mode))
    }).then(function (r) {
      /* A failed response body carries `error` and, for a 502 reasoning-invalid, `reason` —
         the specific output-validation rule the model broke. Fold it into the thrown message
         so the console.warn in applyScoringFallback names the actual cause instead of a bare
         status code; without it a live scoring failure is indistinguishable from any other.
         Diagnostic only — this string reaches console.warn, never the DOM. Keep the
         "cloud-<status>" prefix intact: the retry policy below matches on it. */
      if (!r.ok) {
        return r.json().catch(function () { return null; }).then(function (d) {
          var reason = d && typeof d.reason === "string" && d.reason ? d.reason
            : (d && typeof d.error === "string" ? d.error : "");
          throw new Error("cloud-" + r.status + (reason ? ":" + reason : ""));
        });
      }
      return r.json();
    }).then(function (d) {
      var reply = String((d && (d.reasoning || d.reply)) || "").trim();
      if (!reply) throw new Error("cloud-empty");
      return reply;
    });
  }

  /* AI scoring is cloud-only. Clef decisions (jd-decide) first: one request, no generated JSON to
     break. Any jd-decide failure — a Worker from before jd-decide answers it as an unknown mode, or Clef
     is unavailable — falls through to the jd-scoring flow exactly as it was: one silent retry,
     then the deterministic pass stands on its own as a labeled keyword estimate. The one
     exception is the Worker refusing the payload itself (a 4xx naming a jd- rule, such as
     jd-privacy-invalid): jd-scoring validates the identical body and would refuse it too. */
  function requestJdReasoning() {
    if (!jdState.deterministicResult || !jdState.normalizedText || jdState.reasoningBusy) return;
    var deterministicResult = jdState.deterministicResult;
    var analysisToken = jdState.analysisRequestToken;
    var requestToken = nextExplanationToken(jdState.reasoningRequestToken);
    var currentLanguage = reasoningLanguage();
    var reasoningInput = null;
    jdState.reasoningRequestToken = requestToken;
    jdState.reasoningLanguage = currentLanguage;

    function canApplyReasoning() {
      return canApplyExplanationToken(requestToken, jdState.reasoningRequestToken) &&
        analysisToken === jdState.analysisRequestToken &&
        deterministicResult === jdState.deterministicResult &&
        currentLanguage === reasoningLanguage() &&
        currentLanguage === jdState.reasoningLanguage;
    }

    function applyScoringFallback(reason) {
      if (!canApplyReasoning()) return;
      if (window.console && console.warn && reason) console.warn("JD scoring fallback:", reason);
      jdState.reasoningBusy = false;
      jdState.reasoningFallback = !!CLOUD_ENDPOINT;
      jdState.scoringMode = "fallback";
      jdState.result = deterministicResult;
      renderJdResult();
      markJdScoringSettled();
      announceJdReport("fallback");
    }

    function requestScoringAttempt() {
      return requestJdScoringViaCloud(reasoningInput).then(function (rawOutput) {
        var validation = window.JDReasoning.validateModelOutput(rawOutput, reasoningInput);
        if (!validation || !validation.ok) {
          throw new Error(validation && validation.error ? validation.error : "reasoning-invalid");
        }
        return { reasoning: validation.reasoning, input: reasoningInput };
      });
    }

    /* Validated and merged against the wider decision input: Clef may cite any citable record in
       the published profile, not only the ids the keyword pass referenced. */
    function requestDecisionAttempt(profile) {
      var decisionInput = window.JDReasoning.buildDecisionInput(reasoningInput, profile);
      return requestJdScoringViaCloud(reasoningInput, "jd-decide").then(function (rawOutput) {
        var validation = window.JDReasoning.validateModelOutput(rawOutput, decisionInput);
        if (!validation || !validation.ok) {
          throw new Error(validation && validation.error ? validation.error : "decide-invalid");
        }
        return { reasoning: validation.reasoning, input: decisionInput };
      });
    }

    function requestScoringWithRetry() {
      return requestScoringAttempt().catch(function (firstError) {
        if (!canApplyReasoning()) return null;
        /* A 4xx is the Worker refusing this exact payload — a privacy or shape violation.
           Sending it again would fail identically, so retry only transport failures,
           unparseable responses and invalid model output.
           The (?::|$) is load-bearing: requestJdScoringViaCloud appends ":<reason>" to the
           message when the Worker names a failure reason, and an anchored /^cloud-4\d\d$/
           would stop matching — silently re-transmitting a payload the Worker already
           refused, including one it refused on privacy grounds. */
        if (/^cloud-4\d\d(?::|$)/.test(String(firstError && firstError.message))) throw firstError;
        if (window.console && console.warn) console.warn("JD scoring retry after:", firstError);
        markJdScoringRetrying();
        return requestScoringAttempt();
      });
    }

    if (!window.JDReasoning ||
      typeof window.JDReasoning.buildInput !== "function" ||
      typeof window.JDReasoning.validateModelOutput !== "function" ||
      typeof window.JDReasoning.mergeResult !== "function") {
      jdState.reasoningMode = "unavailable";
      applyScoringFallback("reasoning-unavailable");
      return;
    }
    if (!cloudOk) {
      jdState.reasoningMode = "unavailable";
      applyScoringFallback("cloud-unavailable");
      return;
    }

    jdState.reasoningBusy = true;
    jdState.reasoningMode = "cloud";
    jdState.reasoningFallback = false;
    jdState.scoringMode = "pending";
    renderJdResult();
    markJdScoringInFlight();

    ensureProfile().then(function (profile) {
      if (!canApplyReasoning()) return null;
      reasoningInput = window.JDReasoning.buildInput(
        { normalizedText: jdState.normalizedText, rawText: jdState.normalizedText },
        deterministicResult,
        profile,
        currentLanguage
      );
      if (typeof window.JDReasoning.buildDecisionInput !== "function") return requestScoringWithRetry();
      return requestDecisionAttempt(profile).catch(function (decideError) {
        if (!canApplyReasoning()) return null;
        if (/^cloud-4\d\d:jd-/.test(String(decideError && decideError.message))) throw decideError;
        if (window.console && console.warn) console.warn("JD decide fallback to scoring:", decideError);
        return requestScoringWithRetry();
      });
    }).then(function (scored) {
      /* Staleness returns silently — a newer analysis already owns jdState and the status
         line.  Anything else must settle, or the status line stays on "analyzing" forever. */
      if (!canApplyReasoning()) return;
      if (!scored) {
        applyScoringFallback("reasoning-empty");
        return;
      }
      jdState.reasoningBusy = false;
      jdState.reasoningFallback = false;
      jdState.scoringMode = "ai";
      jdState.result = window.JDReasoning.mergeResult(deterministicResult, scored.reasoning, scored.input);
      renderJdResult();
      markJdScoringSettled();
      announceJdReport("ai");
    }).catch(function (err) {
      applyScoringFallback(err);
    });
  }

  /* ---------------- whatsapp / email handoff ---------------- */
  /* When a JD match report has settled (ai or fallback), lead the handoff summary
     with the fit band, score, and up to three verified strengths — so a recruiter
     forwarding the chat gets the report headline, not just a raw transcript. */
  function jdHandoffPrefixText() {
    if (!jdState.result || (jdState.scoringMode !== "ai" && jdState.scoringMode !== "fallback")) return "";
    var result = jdState.result;
    var baseline = jdState.deterministicResult || result;
    var scoreValue = typeof result.finalScore === "number" ? result.finalScore : baseline.score;
    var bandLabel = jdState.scoringMode === "fallback" ? t("jdFallbackLabel") : t(fitBandKey(result.fitBand));
    var strengths = (result.sections && Array.isArray(result.sections.verifiedStrengths))
      ? result.sections.verifiedStrengths
      : [];
    /* what a project shows says more than a degree or a language */
    var shown = strengths.filter(function (item) { return readProof(item).ids.length; });
    var terms = [];
    shown.concat(strengths).forEach(function (item) {
      var term = jdTerm(item).trim();
      if (term && terms.indexOf(term) === -1) terms.push(term);
    });
    terms = terms.slice(0, 3);
    var line = formatT("jdHandoffSummary", { band: bandLabel, score: formatScore(scoreValue) });
    if (terms.length) line += " " + formatT("jdHandoffStrengths", { terms: terms.join(", ") });
    return line;
  }

  function visitorQuestions() {
    return transcript.filter(function (m) { return m.role === "user"; });
  }

  /* chat: what the summary says about the conversation, or "" when the visitor only checked a job */
  function messageToAmeer(chat) {
    var jdLine = jdHandoffPrefixText();
    return [
      t(chat || !jdLine ? "sumIntro" : "sumIntroMatch"),
      jdLine,
      chat,
      lastUnanswered ? t("sumOpen") + ' "' + lastUnanswered.slice(0, 200) + '"' : "",
      t("sumVia")
    ].filter(Boolean).join("\n\n");
  }

  function mechanicalSummary() {
    var asked = visitorQuestions().slice(-6).map(function (m) { return "• " + m.content.slice(0, 120); });
    return messageToAmeer(asked.length ? t("sumAsked") + "\n" + asked.join("\n") : "");
  }

  function getSummary() {
    var convo = transcript.slice(-12).map(function (m) {
      return (m.role === "user" ? "Visitor: " : "AIMeer: ") + m.content;
    }).join("\n");
    /* in Private mode the transcript stays here too: the summary is built locally */
    if (aiState === "cloud" && !privateMode && visitorQuestions().length) {
      return fetch(CLOUD_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "summary", messages: [{ role: "user", content: convo }] })
      }).then(function (r) {
        if (!r.ok) throw new Error("cloud-" + r.status);
        return r.json();
      }).then(function (d) {
        if (!d.reply) throw new Error("cloud-empty");
        return messageToAmeer(d.reply.trim());
      }).catch(function () { return mechanicalSummary(); });
    }
    return Promise.resolve(mechanicalSummary());
  }

  function sendToAmeer(channel, btn) {
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = t("summarizing");
    getSummary().then(function (summary) {
      btn.disabled = false;
      btn.textContent = label;
      if (channel === "wa") {
        window.open("https://wa.me/" + WA_NUMBER + "?text=" + encodeURIComponent(summary),
          "_blank", "noopener");
      } else {
        window.location.href = "mailto:" + EMAIL +
          "?subject=" + encodeURIComponent(t("mailSubject")) +
          "&body=" + encodeURIComponent(summary);
      }
    });
  }

  /* Shared by offerHandoff() (general chat, appended into the persistent chat log) and
     renderJdResult() (JD match report, appended into the JD result panel — see I2). Takes
     the container class name so each caller gets its own visual treatment. */
  function buildHandoffCard(className, promptKey) {
    var card = document.createElement("div");
    card.className = className;
    var p = document.createElement("p");
    p.textContent = t(promptKey);
    var row = document.createElement("div");
    row.className = "chat-handoff-btns";
    var wa = document.createElement("button");
    wa.type = "button";
    wa.className = "chat-handoff-wa";
    wa.textContent = t("handoffWa");
    wa.addEventListener("click", function () { sendToAmeer("wa", wa); });
    var mail = document.createElement("button");
    mail.type = "button";
    mail.className = "chat-handoff-mail";
    mail.textContent = t("handoffMail");
    mail.addEventListener("click", function () { sendToAmeer("mail", mail); });
    row.appendChild(wa);
    row.appendChild(mail);
    card.appendChild(p);
    card.appendChild(row);
    return card;
  }

  function offerHandoff() {
    var old = log.querySelector(".chat-handoff");
    if (old) old.remove();
    var card = buildHandoffCard("chat-msg chat-msg-bot chat-handoff", "handoffPrompt");
    log.appendChild(card);
    scrollLogToEnd();
  }

  /* ---------------- private mode: the on-device model ---------------- */
  /* The visitor opts in from the switch in the chat head; nothing downloads before that click.
     aimeer-local-core.js (window.AIMEER_LOCAL) decides what this device can run and what the
     model is shown; aimeer-local-worker.js runs it off the main thread. While Private mode is
     on, chat never calls the Worker, and the handoff summary is built locally. */
  var privateBtn = document.getElementById("chat-private");
  var privateBox = document.getElementById("chat-private-box");
  var privateView = ""; /* "" | offer | unsupported | progress | failed — what the box shows */
  var localGate = null, gatePromise = null;
  var localWorker = null, localRetried = false, localReqId = 0, localPending = {};
  var localReadyWaiters = [];
  var localTurn = []; /* the last question answered here and its answer */
  var kbIndex = null, kbIdentity = "", kbPromise = null;
  var englishNoted = false;

  function readFlag(key) {
    try { return localStorage.getItem(key) === "1"; } catch (e) { return false; }
  }
  function writeFlag(key, on) {
    try { if (on) localStorage.setItem(key, "1"); else localStorage.removeItem(key); } catch (e) { }
  }
  function localCore() { return window.AIMEER_LOCAL || null; }
  function localPercent() {
    return localProgress.total ? Math.min(99, Math.floor(localProgress.loaded / localProgress.total * 100)) : 0;
  }
  function localUsable() { return !!(localCore() && localGate && localGate.eligible); }

  function checkLocalGate() {
    var core = localCore();
    if (!core) return Promise.resolve({ eligible: false, reason: "no-core" });
    if (!gatePromise) {
      gatePromise = core.probeEnvironment(navigator, window).then(function (env) {
        localGate = core.evaluateGate(env);
        return localGate;
      });
    }
    return gatePromise;
  }

  function scriptUrl(path) {
    var base = SCRIPT_SRC || (location.href.replace(/[^/]*([?#].*)?$/, "") + "assets/js/chatbot.js");
    return new URL(path, base).href;
  }

  function settleLocalWaiters(ok) {
    var waiters = localReadyWaiters;
    localReadyWaiters = [];
    waiters.forEach(function (w) { w(ok); });
  }

  /* every question waiting on the Worker falls back to the instant answer */
  function rejectLocalPending(reason) {
    var pending = localPending;
    localPending = {};
    Object.keys(pending).forEach(function (id) { pending[id].reject(new Error("local-" + reason)); });
  }

  function failLocal(reason) {
    if (window.console && console.warn) console.warn("[aimeer] on-device model: " + reason);
    if (localWorker) { localWorker.terminate(); localWorker = null; }
    /* a GPU that advertises shader-f16 and then fails on it gets the f32 build, once */
    if (localGate && localGate.dtype === "q4f16" && !localRetried && reason !== "worker" && reason !== "worker-error") {
      localRetried = true;
      localGate = localCore().evaluateGate({ hasWorker: true, hasWasm: true, hasWebGPU: true, shaderF16: false });
      localState = "idle";
      startLocal();
      return;
    }
    localState = "failed";
    rejectLocalPending(reason);
    settleLocalWaiters(false);
    if (privateView === "progress") privateView = "failed";
    renderPrivate();
    refreshStatus();
  }

  function onLocalMessage(event) {
    var msg = event.data || {};
    if (msg.type === "progress") {
      localProgress = { loaded: msg.loaded, total: msg.total };
      renderPrivate();
      refreshStatus();
    } else if (msg.type === "ready") {
      localState = "ready";
      localCached = true;
      writeFlag("aimeer-local-ready", true);
      settleLocalWaiters(true);
      if (privateView === "progress") {
        privateView = "";
        if (privateMode) addMsg("bot", t("privateOn"));
      }
      renderPrivate();
      refreshStatus();
    } else if (msg.type === "done") {
      var pending = localPending[msg.id];
      if (!pending) return;
      delete localPending[msg.id];
      pending.resolve(msg.text);
    } else if (msg.type === "error") {
      if (msg.stage === "load") { failLocal(msg.message); return; }
      var p = localPending[msg.id];
      if (p) { delete localPending[msg.id]; p.reject(new Error("local-" + msg.message)); }
    }
  }

  function startLocal() {
    if (localState === "loading" || localState === "ready") return;
    checkLocalGate().then(function (gate) {
      if (localState === "loading" || localState === "ready") return;
      if (!gate.eligible) {
        /* a stored choice from a browser that can no longer run it */
        if (privateMode) { privateView = "unsupported"; setPrivateMode(false, false); }
        return;
      }
      localState = "loading";
      localProgress = { loaded: 0, total: 0 };
      renderPrivate();
      refreshStatus();
      try {
        localWorker = new Worker(scriptUrl("aimeer-local-worker.js" + ASSET_VERSION_QUERY), { type: "module" });
      } catch (err) { failLocal("worker"); return; }
      localWorker.onmessage = onLocalMessage;
      localWorker.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); failLocal("worker-error"); };
      localWorker.postMessage({
        type: "load",
        /* vendored and unversioned, like three.js: a version bump replaces the files */
        libUrl: scriptUrl("../vendor/transformers/transformers.min.js"),
        wasmBase: scriptUrl("../vendor/transformers/"),
        model: localCore().MODEL.id,
        device: gate.backend,
        dtype: gate.dtype
      });
    });
  }

  function cancelLocal() {
    if (localWorker) { localWorker.terminate(); localWorker = null; }
    localState = "idle";
    rejectLocalPending("cancelled");
    settleLocalWaiters(false);
    setPrivateMode(false, true);
  }

  /* resolves true once the model is ready, false on failure or after timeoutMs */
  function whenLocalReady(timeoutMs) {
    if (localState === "ready") return Promise.resolve(true);
    startLocal();
    return new Promise(function (resolve) {
      var done = false;
      function finish(ok) { if (!done) { done = true; resolve(ok); } }
      localReadyWaiters.push(finish);
      setTimeout(function () { finish(false); }, timeoutMs);
    });
  }

  function ensureKb() {
    if (kbIndex) return Promise.resolve(kbIndex);
    if (!kbPromise) {
      kbPromise = fetch(KB_URL + ASSET_VERSION_QUERY).then(function (r) {
        if (!r.ok) throw new Error("kb-" + r.status);
        return r.text();
      }).then(function (text) {
        var core = localCore();
        var chunks = core.chunkKb(text);
        chunks.some(function (c) {
          if (/^Identity: /.test(c.text)) { kbIdentity = c.text; return true; }
          return false;
        });
        kbIndex = core.buildIndex(chunks);
        return kbIndex;
      }).catch(function (err) { kbPromise = null; throw err; });
    }
    return kbPromise;
  }

  /* The model's reply, unchecked: "" when it fails or takes too long, which reads as "it had nothing to add". */
  function generateLocally(messages) {
    var id = ++localReqId;
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        delete localPending[id];
        if (localWorker) localWorker.postMessage({ type: "abort" });
        reject(new Error("local-timeout"));
      }, 45000);
      localPending[id] = {
        resolve: function (text) { clearTimeout(timer); resolve(text); },
        reject: function (err) { clearTimeout(timer); reject(err); }
      };
      localWorker.postMessage({ type: "generate", id: id, messages: messages, options: localCore().MODEL.generation });
    }).catch(function (err) {
      if (window.console && console.warn) console.warn("On-device AI failed:", err);
      return "";
    });
  }

  /* Resolves to { reply, action, topic }. The knowledge file answers most questions itself, at once. The model gets
     those no line covers, and what it says is shown once it has been checked: never word by word as it comes. */
  function askLocal(text) {
    var core = localCore();
    return ensureKb().then(function (index) {
      var planned = core.plan(index, text, localTurn, kbIdentity, SALARY_KEYS);
      if (!planned.messages) return planned;
      /* a first download is not worth waiting for; a model on disk is */
      if (localState !== "ready" && !localCached) return core.settle("", planned);
      return whenLocalReady(25000).then(function (ok) {
        return ok ? generateLocally(planned.messages) : "";
      }).then(function (raw) { return core.settle(raw, planned); });
    }).then(function (answer) {
      if (answer.action === "answer") localTurn = [{ role: "user", content: text }, { role: "assistant", content: answer.reply }];
      return answer;
    });
  }

  function answerLocally(bubble, text) {
    /* marks the bubble as worked out here: the thinking bits, and the small lock once settled */
    bubble.classList.add("chat-msg-local");
    /* the small beat lets an answer that needs no model still read as a reply */
    Promise.all([askLocal(text), new Promise(function (resolve) { setTimeout(resolve, 350); })]).then(function (results) {
      var answer = results[0];
      var prepared = answer.action === "handoff" && answer.topic ? instantAnswer(answer.topic) : null;
      /* salary, prepared answers and the handoff are the same everywhere, so they carry no lock */
      if (answer.action !== "answer") bubble.classList.remove("chat-msg-local");
      if (prepared && prepared.matched) { finishReply(bubble, prepared.text, false, text); return; }
      applyCloudAnswer(bubble, answer, text);
      if (answer.action === "answer" && lang() === "ms" && !englishNoted) {
        englishNoted = true;
        addMsg("bot", t("localEnglishOnly"));
      }
    }).catch(function (err) {
      /* the knowledge file did not load */
      if (window.console && console.warn) console.warn("On-device answer failed:", err);
      bubble.classList.remove("chat-msg-local");
      answerInstantly(bubble, text);
    });
  }

  /* ---- the switch and its box ---- */
  function setPrivateMode(on, announce) {
    var was = privateMode;
    privateMode = !!on;
    writeFlag("aimeer-private", privateMode);
    if (!privateMode) privateView = "";
    renderPrivate();
    refreshStatus();
    if (announce && was !== privateMode) {
      addMsg("bot", privateMode ? t("privateOn") : (aiState === "cloud" ? t("privateOff") : t("privateOffInstant")));
    }
  }

  function boxButton(label, onClick, primary) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "chat-private-btn" + (primary ? " is-primary" : "");
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  /* What the visitor sees, in two words: the switch (off | on | loading | ready) and the box's
     view. motion.js choreographs each change between them (aimeer:private); style.css owns
     every end state, so nothing depends on the event being heard. */
  var renderedSw = null, renderedView = null, renderedLang = "", progressNodes = null;
  function switchState() {
    if (!privateMode) return "off";
    return localState === "loading" ? "loading" : localState === "ready" ? "ready" : "on";
  }
  function announcePrivate(from, to) {
    try {
      document.dispatchEvent(new CustomEvent("aimeer:private", { detail: { from: from, to: to } }));
    } catch (e) { }
  }

  function buildChip() {
    var chip = document.createElement("div");
    chip.className = "chat-private-chip";
    chip.setAttribute("aria-hidden", "true");
    var cube = document.createElement("div");
    cube.className = "chat-private-cube";
    ["front", "back", "right", "left", "top", "bottom"].forEach(function (face) {
      var i = document.createElement("i");
      i.className = "f-" + face;
      cube.appendChild(i);
    });
    chip.appendChild(cube);
    return chip;
  }

  /* decimal MB, the unit the offer's size uses */
  function progressCopy() {
    var mb = function (bytes) { return Math.round(bytes / 1e6); };
    return localProgress.total && localProgress.loaded < localProgress.total
      ? formatT("privateDownloading", { loaded: mb(localProgress.loaded), total: mb(localProgress.total) })
      : t("privateStarting");
  }
  function paintProgress() {
    var pct = localPercent();
    progressNodes.copy.textContent = progressCopy();
    progressNodes.bar.setAttribute("aria-valuenow", String(pct));
    progressNodes.fill.style.setProperty("--pct", pct + "%");
    progressNodes.chip.style.setProperty("--p", String(pct / 100));
  }

  function renderPrivate() {
    if (!privateBtn) return;
    var available = !!localCore();
    var view = privateView;
    if (privateMode && localState === "loading") view = "progress";
    if (!privateBox) view = "";
    var sw = switchState();
    /* before the DOM moves, so motion.js can still measure the chip and the box it is leaving */
    if (available && renderedSw !== null && (sw !== renderedSw || view !== renderedView)) {
      announcePrivate({ sw: renderedSw, view: renderedView }, { sw: sw, view: view });
    }
    privateBtn.hidden = !available;
    privateBtn.setAttribute("aria-checked", privateMode ? "true" : "false");
    privateBtn.classList.toggle("is-on", privateMode);
    privateBtn.classList.toggle("is-loading", sw === "loading");
    privateBtn.classList.toggle("is-ready", sw === "ready");
    panel.classList.toggle("is-private", privateMode);
    panel.classList.toggle("is-private-ready", sw === "ready");
    launcher.classList.toggle("is-private", sw === "ready");
    var sameView = view === renderedView && lang() === renderedLang;
    renderedSw = available ? sw : null;
    renderedView = view;
    renderedLang = lang();
    if (!privateBox) return;
    /* a progress tick repaints in place: rebuilding would restart the chip's spin every tick */
    if (view === "progress" && sameView && progressNodes) { paintProgress(); return; }
    progressNodes = null;
    /* the button just used goes with the old box: keep the keyboard in the chat */
    if (privateBox.contains && privateBox.contains(document.activeElement)) {
      setTimeout(function () { (privateBox.querySelector("button") || privateBtn).focus(); }, 0);
    }
    privateBox.innerHTML = "";
    privateBox.hidden = !view;
    privateBox.className = "chat-private-box" + (view ? " is-" + view : "");
    if (!view) return;
    var core = localCore();
    var copy = document.createElement("p");
    copy.className = "chat-private-copy";
    var actions = document.createElement("div");
    actions.className = "chat-private-actions";
    if (view === "offer") {
      copy.textContent = formatT("privatePitch", { model: core.MODEL.name, size: localGate.sizeMB });
      privateBox.appendChild(copy);
      actions.appendChild(boxButton(t("privateStart"), function () {
        privateView = "progress";
        setPrivateMode(true, false);
        startLocal();
      }, true));
      actions.appendChild(boxButton(t("privateNotNow"), function () { privateView = ""; renderPrivate(); }));
    } else if (view === "unsupported") {
      var reason = localGate && localGate.reason;
      copy.textContent = reason === "low-memory" ? t("privateUnsupportedMemory")
        : reason === "no-webgpu" ? t("privateUnsupportedGpu") : t("privateUnsupportedBrowser");
      privateBox.appendChild(copy);
      actions.appendChild(boxButton(t("privateClose"), function () { privateView = ""; renderPrivate(); }));
    } else if (view === "progress") {
      var chip = buildChip();
      privateBox.appendChild(chip);
      privateBox.appendChild(copy);
      var bar = document.createElement("div");
      bar.className = "chat-private-bar";
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", "100");
      var fill = document.createElement("span");
      bar.appendChild(fill);
      privateBox.appendChild(bar);
      progressNodes = { chip: chip, copy: copy, bar: bar, fill: fill };
      paintProgress();
      actions.appendChild(boxButton(t("privateCancel"), cancelLocal));
    } else if (view === "failed") {
      copy.textContent = t("privateFailed");
      privateBox.appendChild(copy);
      actions.appendChild(boxButton(t("privateRetry"), function () {
        localRetried = false;
        gatePromise = null;
        localState = "idle";
        privateView = "progress";
        setPrivateMode(true, false);
        startLocal();
      }, true));
      actions.appendChild(boxButton(t("privateClose"), function () { privateView = ""; setPrivateMode(false, true); }));
    }
    privateBox.appendChild(actions);
  }

  if (privateBtn) {
    privateBtn.addEventListener("click", function () {
      if (privateMode && localState === "loading") { cancelLocal(); return; }      /* off also stops the download */
      if (privateMode) { setPrivateMode(false, true); return; }
      checkLocalGate().then(function (gate) {
        if (!gate.eligible) { privateView = "unsupported"; renderPrivate(); return; }
        if (localState === "ready") { setPrivateMode(true, true); return; }
        if (localCached) {
          /* already on disk: no new download to consent to */
          privateView = "progress";
          setPrivateMode(true, false);
          startLocal();
          return;
        }
        privateView = "offer";
        renderPrivate();
      });
    });
  }
  renderPrivate();
  refreshStatus();
  /* aimeer-local-core.js loads after this script; every deferred script has run by now */
  document.addEventListener("DOMContentLoaded", renderPrivate);

  /* ---------------- send ---------------- */
  /* The projects an answer names, as links that take those packs off the shelf (shop.js and
     shelf-core.js load after this file, and may be missing: then the answer is just text). */
  function addProjectLinks(bubble, reply) {
    if (!window.SHOP || !window.SHELF) return;
    var ids = window.SHELF.mentions(reply).slice(0, 4);
    if (!ids.length) return;
    var line = document.createElement("p");
    line.className = "chat-see";
    line.append(t("seeProjects") + " ");
    window.SHOP.names(ids, closePanel).forEach(function (part) { line.append(part); });
    bubble.appendChild(line);
    scrollLogToEnd();
  }

  function finishReply(bubble, reply, unanswered, question) {
    settleBubbleContent(bubble, reply);
    if (!unanswered) addProjectLinks(bubble, reply);
    transcript.push({ role: "assistant", content: reply });
    if (transcript.length > 24) transcript = transcript.slice(-24);
    if (unanswered) {
      lastUnanswered = question;
      offerHandoff();
    } else if (SALARY_KEYS.test(question.toLowerCase())) {
      offerHandoff();
    }
    busy = false;
  }

  /* The Clef triage answers that never reach the LLM. A salary question gets the curated
     compensation copy from TOPICS (the same text the instant tier gives) and the handoff; an
     out-of-knowledge one gets the honest "ask Ameer" line and the handoff. Neither is generated. */
  function salaryAnswer() {
    for (var index = 0; index < TOPICS.length; index += 1) {
      if (TOPICS[index].keys === SALARY_KEYS) return TOPICS[index][lang()];
    }
    return t("fallbackDefault");
  }

  function applyCloudAnswer(bubble, answer, question) {
    if (answer.action === "salary") {
      finishReply(bubble, salaryAnswer(), false, question);
      offerHandoff();
      return;
    }
    if (answer.action === "handoff") {
      finishReply(bubble, t("fallbackDefault"), true, question);
      return;
    }
    finishReply(bubble, answer.reply, DONT_KNOW.test(answer.reply), question);
    if (answer.action === "jd") offerJdMatcher();
  }

  /* A job-match question in plain chat: point at the matcher, once per session, because a
     paragraph cannot do what the requirement-by-requirement report does. */
  var jdMatcherOffered = false;
  function offerJdMatcher() {
    if (!recruiterUI || jdMatcherOffered) return;
    jdMatcherOffered = true;
    var card = document.createElement("div");
    card.className = "chat-msg chat-msg-bot chat-jd-offer";
    card.appendChild(createJdNode("p", "", t("jdOfferMatcher")));
    var action = document.createElement("button");
    action.type = "button";
    action.className = "chat-jd-action";
    action.textContent = t("jdOfferAction");
    action.addEventListener("click", goToMatcher);
    card.appendChild(action);
    log.appendChild(card);
    scrollLogToEnd();
  }

  function answerInstantly(bubble, text) {
    var a = instantAnswer(text);
    finishReply(bubble, a.text, !a.matched, text);
  }

  function send(text) {
    text = text.trim();
    if (!text || busy) return;
    addMsg("user", text);
    transcript.push({ role: "user", content: text });
    input.value = "";
    busy = true;
    var bubble = setThinkingDots(addMsg("bot", ""));

    /* a small beat so a prepared answer still reads as a reply */
    function instantly() { setTimeout(function () { answerInstantly(bubble, text); }, 350); }

    if (isSmallTalk(text)) instantly();
    /* never the cloud while Private mode is on, not even while the model is still loading */
    else if (privateMode) answerLocally(bubble, text);
    else if (aiState === "cloud") {
      askCloud(text).then(function (answer) {
        noteCloud(true);
        applyCloudAnswer(bubble, answer, text);
      }).catch(function (err) {
        if (window.console && console.warn) console.warn("Cloud AI failed:", err);
        noteCloud(false);
        /* a model this browser already downloaded answers before the keyword table does */
        if (localCached && localUsable()) answerLocally(bubble, text);
        else answerInstantly(bubble, text);
      });
    } else instantly();
  }

  /* a made-up job for "Try an example": mostly his field, with one thing he has not done */
  var EXAMPLE_JOB = [
    "Senior Full Stack Developer, Kuala Lumpur", "",
    "What you need",
    "- 5+ years with C# and ASP.NET Core",
    "- React and TypeScript",
    "- Azure, CI/CD pipelines",
    "- SQL Server",
    "- Experience with AI or computer vision is a plus",
    "- Kubernetes and Kafka"
  ].join("\n");

  /* On a phone the report is below the form: bring it up when it is ready, unless the visitor has
     scrolled on to something else in the meantime. */
  function showReport() {
    var receipt = document.getElementById("receipt");
    if (!receipt || !receipt.getBoundingClientRect || !jdPanel) return;
    var waiting = jdPanel.getBoundingClientRect().bottom > 0;
    if (waiting && receipt.getBoundingClientRect().top > window.innerHeight * .6) receipt.scrollIntoView();
  }

  function analyzeRecruiterMatch() {
    if (!recruiterUI) return;
    if (!window.JDExtractor || !window.JDMatcher ||
      typeof window.JDExtractor.extract !== "function" ||
      typeof window.JDExtractor.normalize !== "function" ||
      typeof window.JDMatcher.scoreJobDescription !== "function") {
      setJdStatus("error", { level: "error", errorKey: "jdErrorUnavailable" });
      return;
    }

    var pasted = jdInput.value.replace(/\s+/g, " ").trim();
    var source = pasted ? "paste" : jdState.extractedSource;
    var text = pasted ? jdInput.value.trim() : jdState.extractedText;
    if (!text) {
      setJdStatus("error", { level: "error", errorKey: "jdErrorMissingText" });
      clearJdResult();
      return;
    }

    var requestToken = nextAnalysisToken(jdState.analysisRequestToken);
    jdState.analysisRequestToken = requestToken;
    clearJdResult(false);
    setJdStatus("scoring", { source: source });

    ensureProfile().then(function (profile) {
      if (!canApplyAnalysisToken(requestToken, jdState.analysisRequestToken)) return;
      var normalized = window.JDExtractor.normalize(text);
      var warnings = (normalized.warnings || []).map(localizeExtractorMessage);
      var result = window.JDMatcher.scoreJobDescription(normalized, profile);
      if (!canApplyAnalysisToken(requestToken, jdState.analysisRequestToken)) return;
      if (!result.requirements || !result.requirements.length) {
        setJdStatus("error", { level: "error", errorKey: "jdErrorNoRequirements" });
        return;
      }
      jdState.deterministicResult = result;
      jdState.result = result;
      jdState.normalizedText = normalized && normalized.normalizedText
        ? normalized.normalizedText
        : (normalized && normalized.rawText ? normalized.rawText : text);
      jdState.resultSource = source || "paste";
      jdState.scoringMode = "pending";
      jdState.reasoningMode = "unavailable";
      jdState.reasoningBusy = false;
      jdState.reasoningFallback = false;
      renderJdResult();
      setJdStatus("scored", {
        level: "success",
        source: jdState.resultSource,
        warnings: warnings
      });
      /* AI scoring starts on its own — the visitor never has to ask for it. */
      requestJdReasoning();
    }).catch(function (err) {
      if (!canApplyAnalysisToken(requestToken, jdState.analysisRequestToken)) return;
      if (window.console && console.warn) console.warn("Recruiter scoring failed:", err);
      clearJdResult();
      setJdStatus("error", { level: "error", errorKey: "jdErrorProfile" });
    });
  }

  if (recruiterUI) {
    jdFileTrigger.addEventListener("click", function () {
      jdFile.click();
    });
    jdFile.addEventListener("change", function () {
      handleJdFile(jdFile.files && jdFile.files[0] ? jdFile.files[0] : null);
    });

    /* Drag and drop onto the upload card: the same path as the picker, so the type, size and
       extractor checks cannot drift between the two. The hidden input is cleared so choosing the
       same file again afterwards still fires a change. */
    var jdDrop = document.getElementById("chat-jd-drop");
    if (jdDrop) {
      var setDragOver = function (on) { jdDrop.classList.toggle("is-dragover", on); };
      jdDrop.addEventListener("dragover", function (e) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        setDragOver(true);
      });
      jdDrop.addEventListener("dragleave", function () { setDragOver(false); });
      jdDrop.addEventListener("drop", function (e) {
        e.preventDefault();
        setDragOver(false);
        var files = e.dataTransfer && e.dataTransfer.files;
        if (!files || !files.length) return;
        jdFile.value = "";
        handleJdFile(files[0]);
      });
    }

    function handleJdFile(file) {
      var token = ++jdState.fileToken;
      jdInput.value = "";
      jdState.fileName = file && file.name ? file.name : "";
      jdState.extractedText = "";
      jdState.extractedSource = "";
      setJdFileName();
      clearJdResult();

      if (!file) {
        setJdStatus("idle");
        return;
      }

      var lowerName = jdState.fileName.toLowerCase();
      if (!/\.pdf$|\.docx$/.test(lowerName)) {
        setJdStatus("error", { level: "error", errorKey: "jdErrorFileType" });
        return;
      }
      if (typeof file.size === "number" && file.size > (10 * 1024 * 1024)) {
        setJdStatus("error", { level: "error", errorKey: "jdErrorFileSize" });
        return;
      }
      if (!window.JDExtractor || typeof window.JDExtractor.extract !== "function") {
        setJdStatus("error", { level: "error", errorKey: "jdErrorUnavailable" });
        return;
      }

      setJdStatus("reading");
      window.JDExtractor.extract(file).then(function (payload) {
        if (token !== jdState.fileToken) return;
        jdState.extractedText = payload && payload.text ? payload.text : "";
        jdState.extractedSource = payload && payload.source === "docx" ? "docx" : "pdf";
        setJdStatus("loaded", {
          level: jdState.extractedText ? "success" : "error",
          source: jdState.extractedSource,
          warnings: (payload && payload.warnings ? payload.warnings : []).map(localizeExtractorMessage)
        });
      }).catch(function (err) {
        if (token !== jdState.fileToken) return;
        jdState.extractedText = "";
        jdState.extractedSource = /\.docx$/.test(lowerName) ? "docx" : "pdf";
        setJdStatus("error", {
          level: "error",
          errorKey: extractorErrorKey(err && err.message)
        });
      });
    }

    var onJdInput = function () {
      if (jdInput.value.trim() && (jdState.fileName || jdState.extractedText)) {
        jdState.fileToken += 1;
        jdState.fileName = "";
        jdState.extractedText = "";
        jdState.extractedSource = "";
        jdFile.value = "";
        setJdFileName();
      }
      clearJdResult();
      if (jdInput.value.trim()) {
        setJdStatus("pasted");
      } else if (jdState.extractedText) {
        setJdStatus("loaded", {
          level: "success",
          source: jdState.extractedSource
        });
      } else {
        setJdStatus("idle");
      }
    };
    jdInput.addEventListener("input", onJdInput);
    jdAnalyze.addEventListener("click", analyzeRecruiterMatch);
    jdClear.addEventListener("click", resetRecruiterState);
    if (jdExample) {
      jdExample.addEventListener("click", function () {
        jdInput.value = EXAMPLE_JOB;
        onJdInput();
        analyzeRecruiterMatch();
      });
    }
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    send(input.value);
  });
  chips.addEventListener("click", function (e) {
    var btn = e.target.closest("button");
    if (!btn) return;
    if (btn.id === "chat-jd-toggle") {
      goToMatcher();
      return;
    }
    send(btn.textContent);
  });
})();
