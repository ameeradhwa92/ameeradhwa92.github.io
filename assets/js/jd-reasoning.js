(function (global) {
  "use strict";

  var JD_TEXT_MAX = 12000;
  var RESULT_CHARS_MAX = 12000;
  /* Stands in for the JD prose when the screen below refuses it.  Must stay non-empty (the
     Worker rejects a blank jdText) and must not itself trip the screen. */
  var JD_TEXT_WITHHELD_NOTICE = "Job description prose withheld: it carried personal identifiers. Score from the structured requirements only.";
  var DEFAULT_PRIVACY_EXCLUSIONS = [
    "salary",
    "nric",
    "home address",
    "date of birth",
    "benefits",
    "leave",
    "medical",
    "signatures",
    "confidential contract language"
  ];
  /* Terms from the exclusion list that describe the EMPLOYER's offer when they appear in a
     job description, not private data about anyone.  A bare substring match on them would
     reject nearly every real posting ("competitive salary", "medical insurance", "annual
     leave"), so this screen skips them.  jd-matcher.js still drops requirement lines that
     contain them, so they never become scored requirements. */
  var EMPLOYER_BOILERPLATE_TERMS = {
    salary: true,
    benefits: true,
    leave: true,
    medical: true
  };
  /* A pasted document can carry a THIRD PARTY's personal identifiers — someone else's
     NRIC, home address or date of birth.  Forwarding those to the cloud model would leak
     data that is not ours to share, so this group still blocks.  Keep it identical to
     cloud/aimeer-worker.js: the browser and the Worker are separate deployment targets
     that cannot share code, and the same JD must be accepted or refused by both. */
  var PERSONAL_IDENTIFIER_PATTERNS = [
    /\bnric\b/i,
    /\bmy[- ]?kad\b/i,
    /\b(?:ic|i\/c)\s*(?:no\.?|number)\b/i,
    /\b\d{6}[- ]\d{2}[- ]\d{4}\b/,
    /\bhome\s+address\b/i,
    /\bdate\s+of\s+birth\b/i,
    /\bpassport\s*(?:no\.?|number)\b/i,
    /\bbank\s+account\s*(?:no\.?|number)\b/i,
    /* Record-style history and balance phrasings name a PERSON's own data, and this tool
       accepts arbitrary pasted text and PDF/DOCX — a mis-pasted employee record or CV must
       not forward them.  "salary history" and "leave entitlement" are deliberately absent:
       employers use both to describe or ask about their own offer ("Leave entitlement: 18
       days", "state your salary history"), and withholding a real posting's whole prose over
       an employer's own words is the worse trade — the same over-blocking this list exists to
       avoid.  Keep them out unless the phrasing genuinely names one person's figure. */
    /\b(?:medical|compensation|benefits)\s+history\b/i,
    /\bleave\s+balance\b/i
    /* No bare "signature" pattern: privacyExclusions already blocks the plural through the
       term loop below, exactly as it did before this list existed.  Matching the singular
       too would withhold ordinary technical prose ("digital signature APIs", DocuSign
       integration) from a posting this candidate would plausibly be sent. */
  ];
  /* `engine` and a per-requirement `probability` arrive only from the Worker's jd-decide mode (Clef
     decisions). Both are optional, so a jd-scoring response without them validates as before. */
  var ROOT_KEYS = ["narrative", "requirements", "overall", "engine"];
  var ENGINES = ["clef"];
  var REQUIREMENT_KEYS = [
    "requirementId",
    "recruiterIntent",
    "expectedOutcome",
    "matchLevel",
    "evidenceRefs",
    "transferableCapabilities",
    "limitation",
    "recruiterFraming",
    "verificationQuestion",
    "confidence",
    "probability"
  ];
  var FIELD_LIMITS = {
    narrative: 900,
    recruiterIntent: 320,
    expectedOutcome: 320,
    limitation: 320,
    recruiterFraming: 320,
    verificationQuestion: 320
  };
  var MAX_EVIDENCE_REFS = 4;
  /* the Worker's JD_REASONING_EVIDENCE_MAX */
  var MAX_EVIDENCE_RECORDS = 24;
  var MAX_CAPABILITIES = 4;
  var MATCH_LEVEL_FACTORS = {
    "direct-professional": 1,
    "adjacent-professional": 0.75,
    "transferable-professional": 0.55,
    "academic-foundation": 0.3,
    "learning-bridge": 0.15,
    "explicit-gap": 0,
    "unverified": 0
  };
  var EVIDENCE_BASED_MATCH_LEVELS = {
    "direct-professional": true,
    "adjacent-professional": true,
    "transferable-professional": true,
    "academic-foundation": true
  };
  var MATCH_LEVEL_EVIDENCE_TYPES = {
    "direct-professional": { professional: true },
    "adjacent-professional": { professional: true },
    "transferable-professional": { professional: true },
    "academic-foundation": { academic: true },
    "learning-bridge": { professional: true, academic: true }
  };
  /* Array + indexOf, not an object-literal truthy lookup: a plain-object map keyed by
     confidence would let "constructor"/"toString"/"valueOf"/"hasOwnProperty" pass through
     as valid confidence levels, since those are truthy Object.prototype members. Matches
     the FIT_BANDS array pattern already used above and cloud/aimeer-worker.js's sibling fix. */
  var CONFIDENCE_LEVELS = ["low", "medium", "high"];
  /* Weights for aggregating the model's per-requirement confidence into one headline label.
     Read only after CONFIDENCE_LEVELS.indexOf has confirmed the value is a real level — the array
     check is what keeps Object.prototype members out, exactly as the comment above explains. */
  var CONFIDENCE_WEIGHTS = { low: 0, medium: 0.5, high: 1 };
  var STRENGTH_FACTORS = {
    required: 1,
    neutral: 0.75,
    preferred: 0.5
  };
  var DETERMINISTIC_FACTORS = {
    strong: 1,
    partial: 0.5,
    gap: 0,
    unverified: 0
  };
  var HTML_MARKUP_PATTERN = /<\s*\/?\s*[a-z][^>]*>|<!--[\s\S]*?-->|<!--|-->/i;

  function clipText(value, maxChars) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxChars);
  }

  /* The job description is the one field where line structure carries meaning.
     jd-extractor.js deliberately builds it — bullets become "\n- ", tabs become newlines,
     blank runs collapse to one — and the model reads section boundaries and seniority
     framing from those lines.  So collapse spaces and tabs *within* a line, keep single
     newlines, cap blank runs at one, then clip.  clipText stays as it is for the short
     single-line fields (terms, claims, narrative), and cloud/aimeer-worker.js has the
     same helper so the structure is not flattened again server-side. */
  function clipJdProse(value, maxChars) {
    return String(value || "")
      .replace(/\r\n?/g, "\n")
      .replace(/[^\S\n]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, maxChars);
  }

  function roundScore(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
  }

  function clampScore(value) {
    return Math.max(0, Math.min(100, Number(value) || 0));
  }

  var FIT_BANDS = ["strong", "good", "partial", "limited"];

  function computeFitBand(score) {
    var value = clampScore(score);
    if (value >= 75) return "strong";
    if (value >= 60) return "good";
    if (value >= 40) return "partial";
    return "limited";
  }

  function isPlainObject(value) {
    return !!value && Object.prototype.toString.call(value) === "[object Object]";
  }

  function uniqueStrings(values, maxItems, maxChars) {
    var list = Array.isArray(values) ? values : [];
    var seen = Object.create(null);
    var output = [];
    for (var index = 0; index < list.length; index += 1) {
      var value = clipText(list[index], maxChars);
      if (!value || seen[value]) continue;
      seen[value] = true;
      output.push(value);
      if (output.length >= maxItems) break;
    }
    return output;
  }

  function containsPrivacyTerms(text, privacyTerms) {
    var haystack = String(text || "").toLowerCase();
    for (var index = 0; index < privacyTerms.length; index += 1) {
      var term = String(privacyTerms[index] || "").toLowerCase().trim();
      if (!term || EMPLOYER_BOILERPLATE_TERMS[term]) continue;
      var escapedTerm = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp("(^|[^a-z0-9])" + escapedTerm + "(?=$|[^a-z0-9])", "i").test(haystack)) {
        return true;
      }
    }
    return PERSONAL_IDENTIFIER_PATTERNS.some(function (pattern) {
      return pattern.test(haystack);
    });
  }

  /* CAREFUL: DEFAULT_PRIVACY_EXCLUSIONS.length is doing double duty as the cap on the
     profile-supplied list.  Adding a 10th entry to aimeer-profile.json's privacyExclusions
     without also lengthening the default list would silently drop it, and shortening the
     default list would silently drop real exclusions off the end of the profile's.  Keep the
     two lists the same length, or replace this with an explicit maximum. */
  function getPrivacyTerms(profile) {
    var terms = uniqueStrings(
      profile && profile.privacyExclusions,
      DEFAULT_PRIVACY_EXCLUSIONS.length,
      64
    ).map(function (term) {
      return String(term || "").toLowerCase();
    });
    return terms.length ? terms : DEFAULT_PRIVACY_EXCLUSIONS.slice();
  }

  function compactRequirement(requirement) {
    return {
      id: clipText(requirement && requirement.id, 96),
      term: clipText(requirement && requirement.term, 120),
      original: clipText(requirement && requirement.original, 240),
      strength: clipText(requirement && requirement.strength, 16),
      category: clipText(requirement && requirement.category, 48),
      yearsRequired: Number.isFinite(requirement && requirement.yearsRequired) ? requirement.yearsRequired : null,
      specificHandsOn: !!(requirement && requirement.specificHandsOn),
      classification: clipText(requirement && requirement.classification, 24),
      evidenceType: clipText(requirement && requirement.evidenceType, 24),
      evidenceRefs: uniqueStrings(requirement && requirement.evidenceRefs, MAX_EVIDENCE_REFS, 96)
    };
  }

  function compactCategory(category) {
    if (!isPlainObject(category)) return null;
    return {
      score: clampScore(category.score),
      weight: clampScore(category.weight),
      active: !!category.active,
      key: clipText(category.key, 48),
      label: clipText(category.label, 120),
      matchedRequirements: Math.max(0, Number(category.matchedRequirements) || 0),
      totalRequirements: Math.max(0, Number(category.totalRequirements) || 0)
    };
  }

  function compactMatchList(items) {
    return (Array.isArray(items) ? items : []).slice(0, 8).map(function (item) {
      return {
        term: clipText(item && item.term, 120),
        label: clipText(item && item.label, 220),
        evidenceType: clipText(item && item.evidenceType, 24),
        evidenceRefs: uniqueStrings(item && item.evidenceRefs, MAX_EVIDENCE_REFS, 96)
      };
    });
  }

  function compactDeterministicResult(result) {
    var sourceCategories = result && result.categories && typeof result.categories === "object"
      ? result.categories
      : {};
    var categories = {};
    Object.keys(sourceCategories).forEach(function (key) {
      var compact = compactCategory(sourceCategories[key]);
      if (compact) categories[key] = compact;
    });

    var compact = {
      score: clampScore(result && result.score),
      deterministicScore: clampScore(result && (result.deterministicScore !== undefined ? result.deterministicScore : result.score)),
      confidence: {
        label: clipText(result && result.confidence && result.confidence.label, 16),
        reasons: uniqueStrings(result && result.confidence && result.confidence.reasons, 3, 180)
      },
      categories: categories,
      strongMatches: compactMatchList(result && result.strongMatches),
      partialMatches: compactMatchList(result && result.partialMatches),
      gaps: compactMatchList(result && result.gaps),
      unverified: compactMatchList(result && result.unverified)
    };

    while (JSON.stringify(compact).length > RESULT_CHARS_MAX) {
      if (compact.unverified.length) compact.unverified.pop();
      else if (compact.gaps.length) compact.gaps.pop();
      else if (compact.partialMatches.length) compact.partialMatches.pop();
      else if (compact.strongMatches.length) compact.strongMatches.pop();
      else if (compact.confidence.reasons.length) compact.confidence.reasons.pop();
      else break;
    }
    return compact;
  }

  function compactEvidenceRecord(record) {
    if (!isPlainObject(record)) return null;
    return {
      id: clipText(record.id, 96),
      evidenceType: clipText(record.evidenceType, 24),
      claim: clipText(record.claim, 260),
      technologies: uniqueStrings(record.technologies, 8, 120),
      capabilities: uniqueStrings(record.capabilities, 8, 120),
      scope: uniqueStrings(record.scope, 6, 120),
      sourceLabel: clipText(record.sourceLabel, 80)
    };
  }

  function buildCapabilityVocabulary(evidenceRegistry) {
    var seen = Object.create(null);
    var vocabulary = [];
    for (var index = 0; index < evidenceRegistry.length; index += 1) {
      var record = evidenceRegistry[index];
      var capabilities = Array.isArray(record && record.capabilities) ? record.capabilities : [];
      for (var capabilityIndex = 0; capabilityIndex < capabilities.length; capabilityIndex += 1) {
        var capability = clipText(capabilities[capabilityIndex], 120);
        if (!capability || seen[capability]) continue;
        seen[capability] = true;
        vocabulary.push(capability);
      }
    }
    return vocabulary.sort();
  }

  function areEvidenceTypesCompatible(matchLevel, evidenceRecords) {
    var allowedTypes = MATCH_LEVEL_EVIDENCE_TYPES[matchLevel];
    if (!allowedTypes || !evidenceRecords.length) return true;
    for (var index = 0; index < evidenceRecords.length; index += 1) {
      if (!evidenceRecords[index] || !allowedTypes[evidenceRecords[index].evidenceType]) return false;
    }
    return true;
  }

  /* The model reads the recruiter's own prose, not a keyword digest — judging whether
     adjacent experience actually covers a role needs the posting's wording, seniority
     framing and responsibilities.  Employer boilerplate about pay, benefits and leave is
     expected here and no longer withheld.  A document carrying a third party's personal
     identifiers is different: that prose is withheld outright rather than forwarded, and
     the Worker screens the same text again server-side. */
  function buildScreenedJdText(normalizedJd, privacyTerms) {
    var source = normalizedJd && typeof normalizedJd === "object"
      ? (normalizedJd.normalizedText || normalizedJd.rawText)
      : normalizedJd;
    var text = clipJdProse(source, JD_TEXT_MAX);
    if (!text || containsPrivacyTerms(text, privacyTerms)) {
      return JD_TEXT_WITHHELD_NOTICE;
    }
    return text;
  }

  /* How many requirements the scoring call may carry. The Worker accepts up to
     JD_REASONING_REQUIREMENT_MAX (48), but that is a rejection threshold, not a working budget:
     its reply budget ceilings at JD_REASONING_MAX_TOKENS_CEILING (3400) while each requirement
     needs roughly JD_REASONING_TOKENS_PER_REQUIREMENT (260) for its six prose fields, and
     jdReasoningMaxTokens stops growing at JD_REASONING_REQUIREMENT_TOKEN_CAP (12) for exactly
     that reason. Past that point the model's JSON is truncated mid-object, the whole response
     fails validation, and the report falls back to the keyword estimate — the same visible
     outcome as sending too many, reached a slower way. So select 12 here rather than letting a
     long posting through to be cut off server-side. Keep this equal to the Worker's
     JD_REASONING_REQUIREMENT_TOKEN_CAP; raising one without the other buys nothing. */
  var REQUIREMENT_BUDGET = 12;

  /* Which requirements earn a place when a posting states more than the budget allows. Evidence
     first: a requirement the keyword pass already tied to published evidence is what the report
     has something to say about, and dropping it would leave the model narrating only gaps.
     Then how hard the posting asks for it, then stated durations, which are the one requirement
     type that can gate a candidate outright. */
  function requirementPriority(requirement) {
    var score = 0;
    if (requirement.classification === "strong") score += 40;
    else if (requirement.classification === "partial") score += 30;
    else if (requirement.classification === "gap") score += 20;
    if (requirement.strength === "required") score += 12;
    else if (requirement.strength === "neutral") score += 6;
    if (requirement.yearsRequired !== null) score += 10;
    if (requirement.evidenceRefs.length) score += 5;
    return score;
  }

  /* Selects the highest-priority requirements, then restores the posting's own order so the
     report still reads top-to-bottom. Ties break on document position, so the selection is
     deterministic: the same JD must produce the same payload on every run. */
  function selectRequirements(requirements, budget) {
    if (requirements.length <= budget) return requirements;
    return requirements
      .map(function (requirement, position) {
        return { requirement: requirement, position: position, priority: requirementPriority(requirement) };
      })
      .sort(function (left, right) {
        return right.priority - left.priority || left.position - right.position;
      })
      .slice(0, budget)
      .sort(function (left, right) { return left.position - right.position; })
      .map(function (entry) { return entry.requirement; });
  }

  /* Evidence types a matchLevel is allowed to cite. Derived from the same table the validators
     enforce (MATCH_LEVEL_EVIDENCE_TYPES): every level admits `professional`, `academic`, or both.
     Nothing admits `user-provided`, so a user-provided record cannot be cited at ANY level.

     Sending one anyway was a trap. `user.agile-context` is the only support the profile holds for
     "AI-assisted development", so the model cited it — the sensible move, and the only one
     available — at a professional level, and the Worker refused the entire report with
     `evidence-provenance-invalid`. Every requirement went down with it, which is exactly the
     all-or-nothing failure the per-requirement demotion elsewhere exists to avoid. Provenance
     mismatch is deliberately NOT tolerated (see the Worker: citing self-reported context as
     published delivery is a misuse of the registry, not an omission), so the fix is not to widen
     what is accepted — it is to stop offering evidence the contract forbids citing.

     A requirement whose only support was self-reported now reaches the model with no refs, which
     is an honest description of it: nothing published backs it. It still appears, still gets
     reasoned about, and still shows up in the report as unverified. */
  var CITABLE_EVIDENCE_TYPES = { professional: true, academic: true };

  function isCitableEvidence(record) {
    return !!(record && CITABLE_EVIDENCE_TYPES[record.evidenceType]);
  }

  function keepCitableRefs(evidenceRefs, registryById) {
    return (Array.isArray(evidenceRefs) ? evidenceRefs : []).filter(function (id) {
      return isCitableEvidence(registryById[id]);
    });
  }

  /* The match lists cover the whole posting, not only the requirements that are sent, and carry their own
     copies of the evidence ids. The Worker refuses an id that the request does not declare, so only the
     declared ones may stay. A line with someone's personal identifier in it is not sent at all. */
  function screenMatchLists(compactResult, sentRecords, privacyTerms) {
    var sent = sentRecords.map(function (record) { return record.id; });
    ["strongMatches", "partialMatches", "gaps", "unverified"].forEach(function (key) {
      compactResult[key] = compactResult[key].filter(function (item) {
        return !containsPrivacyTerms(item.term, privacyTerms);
      }).map(function (item) {
        item.evidenceRefs = item.evidenceRefs.filter(function (id) { return sent.indexOf(id) !== -1; });
        return item;
      });
    });
    return compactResult;
  }

  /* The requirement lines come from the same posting as the prose, so they pass the same screen: a skill
     keeps its name without the line it stood in, and a free line is left out. */
  function screenRequirements(requirements, privacyTerms) {
    return requirements.filter(function (requirement) {
      return !containsPrivacyTerms(requirement.term, privacyTerms);
    }).map(function (requirement) {
      if (containsPrivacyTerms(requirement.original, privacyTerms)) requirement.original = requirement.term;
      return requirement;
    });
  }

  function buildInput(normalizedJd, deterministicResult, profile, language) {
    var privacyTerms = getPrivacyTerms(profile);
    var found = Array.isArray(deterministicResult && deterministicResult.requirements) ? deterministicResult.requirements : [];
    var requirements = selectRequirements(screenRequirements(found.map(compactRequirement), privacyTerms), REQUIREMENT_BUDGET);

    var registryById = Object.create(null);
    var recruiterEvidence = Array.isArray(profile && profile.recruiterEvidence) ? profile.recruiterEvidence : [];
    for (var recordIndex = 0; recordIndex < recruiterEvidence.length; recordIndex += 1) {
      var record = compactEvidenceRecord(recruiterEvidence[recordIndex]);
      if (record && record.id) registryById[record.id] = record;
    }

    requirements = requirements.map(function (requirement) {
      var citableRefs = keepCitableRefs(requirement.evidenceRefs, registryById);
      if (citableRefs.length === requirement.evidenceRefs.length) return requirement;
      var copy = {};
      Object.keys(requirement).forEach(function (key) { copy[key] = requirement[key]; });
      copy.evidenceRefs = citableRefs;
      return copy;
    });

    var referencedIds = Object.create(null);
    for (var requirementIndex = 0; requirementIndex < requirements.length; requirementIndex += 1) {
      var refs = requirements[requirementIndex].evidenceRefs;
      for (var refIndex = 0; refIndex < refs.length; refIndex += 1) {
        referencedIds[refs[refIndex]] = true;
      }
    }

    /* A match without a record of its own, such as the degree, still has to be judged against something,
       and the Worker refuses a request that claims a match and names no evidence. */
    var ids = Object.keys(referencedIds);
    if (!ids.length && requirements.some(function (requirement) { return baseFactorForRequirement(requirement) > 0; })) {
      ids = Object.keys(registryById).filter(function (id) { return isCitableEvidence(registryById[id]); }).slice(0, MAX_EVIDENCE_RECORDS);
    }
    var evidenceRegistry = ids.sort().map(function (id) {
      return registryById[id];
    }).filter(Boolean);

    return {
      language: language === "ms" ? "ms" : "en",
      jdText: buildScreenedJdText(normalizedJd, privacyTerms),
      requirements: requirements,
      deterministicResult: screenMatchLists(compactDeterministicResult(deterministicResult || {}), evidenceRegistry, privacyTerms),
      evidenceRegistry: evidenceRegistry,
      capabilityVocabulary: buildCapabilityVocabulary(evidenceRegistry)
    };
  }

  /* jd-decide offers Clef every citable record in the published profile (the Worker does the same
     server-side from the same file), not only the ids the keyword pass referenced, so a decision
     may cite adjacent evidence the keyword pass never touched. This is the input its response is
     validated and merged against: the jd-scoring input with that wider registry and the matching
     capability vocabulary. Everything else, the requirements included, is unchanged. */
  function buildDecisionInput(input, profile) {
    var registry = (Array.isArray(profile && profile.recruiterEvidence) ? profile.recruiterEvidence : [])
      .map(compactEvidenceRecord)
      .filter(function (record) { return record && record.id && isCitableEvidence(record); })
      .sort(function (left, right) { return left.id < right.id ? -1 : left.id > right.id ? 1 : 0; });
    var copy = {};
    Object.keys(input || {}).forEach(function (key) { copy[key] = input[key]; });
    copy.evidenceRegistry = registry;
    copy.capabilityVocabulary = buildCapabilityVocabulary(registry);
    return copy;
  }

  function stripJsonFence(rawOutput) {
    var text = String(rawOutput || "").trim();
    var fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    return fenced ? fenced[1].trim() : text;
  }

  function reject(error) {
    return { ok: false, error: error };
  }

  function ensureOnlyKeys(target, allowedKeys, contextLabel) {
    var keys = Object.keys(target || {});
    for (var index = 0; index < keys.length; index += 1) {
      var key = keys[index];
      if (allowedKeys.indexOf(key) === -1) {
        if (/score/i.test(key)) {
          return "Model-supplied score fields are not allowed in " + contextLabel + ".";
        }
        return "Unknown key " + key + " in " + contextLabel + ".";
      }
    }
    return "";
  }

  /* Only the narrative must carry text — it is the report's headline. A per-requirement field can
     legitimately be blank: a requirement with direct published evidence has no limitation to
     state, and one with no gap needs no verification question. Length no longer rejects either,
     because every value here is clipped to its limit when the reasoning is rebuilt below, so
     checking the length as well only meant a verbose model lost the whole report over a field
     that was about to be trimmed. Type and markup still reject.
     These rules must stay identical to the Worker's validateReasoningTextField — the two
     validators run on the same payload in separate deployment targets, and a rule this side
     applies more strictly would reject responses the Worker had already accepted. */
  var REQUIRED_TEXT_FIELDS = { narrative: true };

  function validateTextField(value, key) {
    if (typeof value !== "string") return key + " must be a string.";
    if (HTML_MARKUP_PATTERN.test(value)) return key + " must not contain HTML or markup.";
    if (REQUIRED_TEXT_FIELDS[key] && !clipText(value, FIELD_LIMITS[key] || 320)) {
      return key + " must be present.";
    }
    return "";
  }

  function validateModelOutput(rawOutput, input) {
    var parsed;
    try {
      parsed = JSON.parse(stripJsonFence(rawOutput));
    } catch (error) {
      return reject("Invalid reasoning JSON: " + error.message);
    }

    if (!isPlainObject(parsed)) return reject("Reasoning output must be a JSON object.");
    var rootKeyError = ensureOnlyKeys(parsed, ROOT_KEYS, "reasoning root");
    if (rootKeyError) return reject(rootKeyError);

    var narrativeError = validateTextField(parsed.narrative, "narrative");
    if (narrativeError) return reject(narrativeError);
    if (parsed.engine !== undefined && ENGINES.indexOf(parsed.engine) === -1) return reject("Invalid engine.");
    if (!Array.isArray(parsed.requirements)) return reject("requirements must be an array.");
    if (parsed.requirements.length !== (Array.isArray(input && input.requirements) ? input.requirements.length : 0)) {
      return reject("Every deterministic requirement must be included exactly once.");
    }

    var overall = parsed.overall;
    if (!isPlainObject(overall)) return reject("overall-missing");
    var overallKeyError = ensureOnlyKeys(overall, ["score", "fitBand", "narrative"], "overall");
    if (overallKeyError) return reject(overallKeyError);
    if (typeof overall.score !== "number" || !Number.isFinite(overall.score) ||
        overall.score < 0 || overall.score > 100) return reject("overall-score-invalid");
    if (FIT_BANDS.indexOf(overall.fitBand) === -1) return reject("overall-fitband-invalid");
    if (typeof overall.narrative !== "string" || !overall.narrative.trim() ||
        overall.narrative.length > FIELD_LIMITS.narrative) return reject("overall-narrative-invalid");

    var inputRequirements = Array.isArray(input && input.requirements) ? input.requirements : [];
    var requirementIndex = Object.create(null);
    for (var index = 0; index < inputRequirements.length; index += 1) {
      requirementIndex[inputRequirements[index].id] = inputRequirements[index];
    }

    var evidenceIndex = Object.create(null);
    var evidenceRegistry = Array.isArray(input && input.evidenceRegistry) ? input.evidenceRegistry : [];
    for (var evidenceRecordIndex = 0; evidenceRecordIndex < evidenceRegistry.length; evidenceRecordIndex += 1) {
      evidenceIndex[evidenceRegistry[evidenceRecordIndex].id] = evidenceRegistry[evidenceRecordIndex];
    }

    var capabilitySet = Object.create(null);
    var capabilityVocabulary = Array.isArray(input && input.capabilityVocabulary) ? input.capabilityVocabulary : [];
    for (var capabilityIndex = 0; capabilityIndex < capabilityVocabulary.length; capabilityIndex += 1) {
      capabilitySet[capabilityVocabulary[capabilityIndex]] = true;
    }

    var seenRequirementIds = Object.create(null);
    var sanitizedRequirements = [];
    for (var requirementOutputIndex = 0; requirementOutputIndex < parsed.requirements.length; requirementOutputIndex += 1) {
      var item = parsed.requirements[requirementOutputIndex];
      if (!isPlainObject(item)) return reject("Each reasoning requirement must be an object.");
      var requirementKeyError = ensureOnlyKeys(item, REQUIREMENT_KEYS, "reasoning requirement");
      if (requirementKeyError) return reject(requirementKeyError);

      var requirementId = clipText(item.requirementId, 96);
      if (!requirementIndex[requirementId]) {
        return reject("Unknown requirement id: " + requirementId + ".");
      }
      if (seenRequirementIds[requirementId]) {
        return reject("Duplicate requirement id: " + requirementId + ".");
      }
      seenRequirementIds[requirementId] = true;

      var matchLevel = clipText(item.matchLevel, 32);
      if (!MATCH_LEVEL_FACTORS.hasOwnProperty(matchLevel)) {
        return reject("Invalid match level: " + matchLevel + ".");
      }

      var confidence = clipText(item.confidence, 16);
      if (CONFIDENCE_LEVELS.indexOf(confidence) === -1) {
        return reject("Invalid confidence level: " + confidence + ".");
      }
      if (item.probability !== undefined && (typeof item.probability !== "number" ||
          !Number.isFinite(item.probability) || item.probability < 0 || item.probability > 1)) {
        return reject("Invalid probability.");
      }

      var recruiterIntentError = validateTextField(item.recruiterIntent, "recruiterIntent");
      if (recruiterIntentError) return reject(recruiterIntentError);
      var expectedOutcomeError = validateTextField(item.expectedOutcome, "expectedOutcome");
      if (expectedOutcomeError) return reject(expectedOutcomeError);
      var limitationError = validateTextField(item.limitation, "limitation");
      if (limitationError) return reject(limitationError);
      var recruiterFramingError = validateTextField(item.recruiterFraming, "recruiterFraming");
      if (recruiterFramingError) return reject(recruiterFramingError);
      var verificationQuestionError = validateTextField(item.verificationQuestion, "verificationQuestion");
      if (verificationQuestionError) return reject(verificationQuestionError);

      if (!Array.isArray(item.evidenceRefs)) return reject("evidenceRefs must be an array.");
      var evidenceRefs = uniqueStrings(item.evidenceRefs, MAX_EVIDENCE_REFS, 96);
      if (item.evidenceRefs.length > MAX_EVIDENCE_REFS || evidenceRefs.length !== item.evidenceRefs.length) {
        return reject("evidenceRefs must be unique and within the allowed size.");
      }
      for (var refIndex = 0; refIndex < evidenceRefs.length; refIndex += 1) {
        if (!evidenceIndex[evidenceRefs[refIndex]]) {
          return reject("Unknown evidence ref: " + evidenceRefs[refIndex] + ".");
        }
      }
      if (EVIDENCE_BASED_MATCH_LEVELS[matchLevel] && !evidenceRefs.length) {
        return reject("Evidence-based conclusions must include evidence refs.");
      }
      var evidenceRecords = evidenceRefs.map(function (evidenceRef) {
        return evidenceIndex[evidenceRef];
      });
      if (!areEvidenceTypesCompatible(matchLevel, evidenceRecords)) {
        return reject("Evidence refs are not compatible with the match level.");
      }

      if (!Array.isArray(item.transferableCapabilities)) return reject("transferableCapabilities must be an array.");
      var transferableCapabilities = uniqueStrings(item.transferableCapabilities, MAX_CAPABILITIES, 120);
      if (item.transferableCapabilities.length > MAX_CAPABILITIES || transferableCapabilities.length !== item.transferableCapabilities.length) {
        return reject("transferableCapabilities must be unique and within the allowed size.");
      }
      for (var transferableIndex = 0; transferableIndex < transferableCapabilities.length; transferableIndex += 1) {
        if (HTML_MARKUP_PATTERN.test(transferableCapabilities[transferableIndex])) {
          return reject("transferableCapabilities must not contain HTML or markup.");
        }
        if (!capabilitySet[transferableCapabilities[transferableIndex]]) {
          return reject("Unsupported capability name: " + transferableCapabilities[transferableIndex] + ".");
        }
      }

      sanitizedRequirements.push({
        requirementId: requirementId,
        recruiterIntent: clipText(item.recruiterIntent, FIELD_LIMITS.recruiterIntent),
        expectedOutcome: clipText(item.expectedOutcome, FIELD_LIMITS.expectedOutcome),
        matchLevel: matchLevel,
        evidenceRefs: evidenceRefs,
        transferableCapabilities: transferableCapabilities,
        limitation: clipText(item.limitation, FIELD_LIMITS.limitation),
        recruiterFraming: clipText(item.recruiterFraming, FIELD_LIMITS.recruiterFraming),
        verificationQuestion: clipText(item.verificationQuestion, FIELD_LIMITS.verificationQuestion),
        confidence: confidence,
        probability: typeof item.probability === "number" ? item.probability : null
      });
    }

    return {
      ok: true,
      reasoning: {
        narrative: clipText(parsed.narrative, FIELD_LIMITS.narrative),
        engine: parsed.engine === "clef" ? "clef" : "",
        requirements: sanitizedRequirements,
        overall: {
          score: clampScore(overall.score),
          fitBand: overall.fitBand,
          narrative: clipText(overall.narrative, FIELD_LIMITS.narrative)
        }
      }
    };
  }

  function baseFactorForRequirement(requirement) {
    return DETERMINISTIC_FACTORS[requirement && requirement.classification] || 0;
  }

  function verifiedFactorForRequirement(requirement) {
    if (!requirement) return 0;
    if (requirement.classification !== "strong") return 0;
    if (requirement.evidenceType === "professional") return 1;
    if (requirement.category === "educationCoursework" && requirement.evidenceType === "academic") return 1;
    return 0;
  }

  function effectiveFactorForRequirement(requirement, reasoningItem, evidenceRecords) {
    var baseFactor = baseFactorForRequirement(requirement);
    if (!reasoningItem) return baseFactor;
    if (requirement.classification === "strong" || requirement.classification === "gap") return baseFactor;
    if (requirement.specificHandsOn && requirement.yearsRequired !== null) return baseFactor;

    var factor = MATCH_LEVEL_FACTORS[reasoningItem.matchLevel];
    if (!Number.isFinite(factor)) return baseFactor;
    if (!reasoningItem.evidenceRefs.length) return baseFactor;
    if (!evidenceRecords || evidenceRecords.length !== reasoningItem.evidenceRefs.length) return baseFactor;
    if (!areEvidenceTypesCompatible(reasoningItem.matchLevel, evidenceRecords || [])) return baseFactor;
    return Math.max(baseFactor, factor);
  }

  function resolveEvidenceRecords(evidenceRefs, evidenceIndex) {
    var records = [];
    for (var index = 0; index < evidenceRefs.length; index += 1) {
      var record = evidenceIndex[evidenceRefs[index]];
      if (record) records.push(record);
    }
    return records;
  }

  function scoreByFactor(requirements, categories, factorResolver) {
    var categoryTotals = Object.create(null);
    var categoryMatched = Object.create(null);
    var categoryWeights = Object.create(null);
    var activeWeight = 0;
    var weightedScore = 0;

    Object.keys(categories || {}).forEach(function (key) {
      categoryWeights[key] = clampScore(categories[key] && categories[key].weight);
    });

    for (var index = 0; index < requirements.length; index += 1) {
      var requirement = requirements[index];
      var category = requirement.category;
      var strengthFactor = STRENGTH_FACTORS[requirement.strength] || STRENGTH_FACTORS.neutral;
      categoryTotals[category] = (categoryTotals[category] || 0) + strengthFactor;
      categoryMatched[category] = (categoryMatched[category] || 0) + (factorResolver(requirement) * strengthFactor);
    }

    Object.keys(categoryTotals).forEach(function (category) {
      var total = categoryTotals[category];
      if (!total) return;
      var weight = categoryWeights[category] || 0;
      var score = weight * ((categoryMatched[category] || 0) / total);
      weightedScore += score;
      activeWeight += weight;
    });

    return activeWeight ? Math.round(clampScore((weightedScore / activeWeight) * 100)) : 0;
  }

  function provenLevel(requirement) {
    return requirement.evidenceType === "academic" ? "academic-foundation" : "direct-professional";
  }

  var DENIALS = ["unverified", "explicit-gap", "learning-bridge"];

  /* What the published profile proves stands, whatever the AI says about it. It sometimes answers
     "unverified" or "adjacent" for a requirement the keyword pass settled, years of experience above all,
     and the report then said two things about one requirement. The doubt shows in the confidence: low when
     the AI denied the proof, medium when it only placed it lower. Years are arithmetic on published dates,
     so they are certain. */
  function keywordVerdict(requirement, answered) {
    return {
      matchLevel: provenLevel(requirement),
      recruiterIntent: "",
      expectedOutcome: "",
      evidenceRefs: requirement.evidenceRefs.slice(),
      transferableCapabilities: [],
      limitation: "",
      recruiterFraming: "",
      verificationQuestion: "",
      confidence: requirement.yearsRequired !== null ? "high" : DENIALS.indexOf(answered.matchLevel) !== -1 ? "low" : "medium",
      probability: null
    };
  }

  function contradictsProof(requirement, reasoningItem) {
    return !!reasoningItem && verifiedFactorForRequirement(requirement) > 0 &&
      reasoningItem.matchLevel !== provenLevel(requirement);
  }

  /* Every requirement belongs to exactly one of the report's lists. */
  function sectionOf(entry) {
    if (entry.verified) return "done";
    if (entry.matchLevel === "learning-bridge") return "missing";
    if (entry.lifted || entry.classification === "partial") return "close";
    if (entry.matchLevel === "explicit-gap" || entry.classification === "gap") return "gap";
    return "missing";
  }

  /* The AI judges at most REQUIREMENT_BUDGET requirements, best-evidenced first, so on a long posting
     the ones it never saw lean towards what is missing. They are listed by name, so that the report does
     not look better than the posting. Free-text lines are kept apart: they are sentences, not skills, and
     the keyword pass cannot tell whether he meets them. */
  function buildUnjudged(allRequirements, judged) {
    var seen = Object.create(null);
    judged.forEach(function (requirement) { seen[requirement.id] = true; });
    var rest = (Array.isArray(allRequirements) ? allRequirements : []).filter(function (requirement) {
      return requirement && requirement.id && !seen[requirement.id];
    });
    function named(classifications) {
      return rest.filter(function (requirement) {
        return requirement.named && classifications.indexOf(requirement.classification) !== -1;
      }).map(function (requirement) { return requirement.said || requirement.term; });
    }
    return {
      done: named(["strong"]),
      close: named(["partial"]),
      missing: named(["gap", "unverified"]),
      lines: rest.filter(function (requirement) { return !requirement.named; }).map(function (requirement) { return requirement.term; })
    };
  }

  function buildSections(entries) {
    function inSection(name) {
      return entries.filter(function (entry) { return sectionOf(entry) === name; });
    }
    return {
      verifiedStrengths: inSection("done"),
      transferableAdvantages: inSection("close"),
      learningBridges: entries.filter(function (entry) { return entry.matchLevel === "learning-bridge"; }),
      explicitGaps: inSection("gap"),
      unverifiedRequirements: inSection("missing"),
      limitations: entries.filter(function (entry) { return !!entry.limitation; }).map(function (entry) {
        return {
          requirementId: entry.requirementId,
          term: entry.term,
          limitation: entry.limitation
        };
      }),
      interviewQuestions: entries.map(function (entry) {
        return {
          requirementId: entry.requirementId,
          term: entry.term,
          question: entry.verificationQuestion
        };
      })
    };
  }

  /* The report's headline confidence. It used to come from the keyword pass even when the score
     came from the model, so "82% · Confidence: Low" could appear with neither number wrong and the
     pair still misleading. Thresholds mirror buildConfidence's three bands in jd-matcher.js so the
     AI and fallback paths stay comparable.
     What the profile proves stands on published work, not on the AI's word, so there the AI can only add
     to it: a proven requirement counts as medium, and as high when the AI agrees. Without that, a job he
     has done from top to bottom was reported as a strong fit with low confidence.
     Returns "" when nothing valid was supplied; mergeResult then leaves the property off entirely
     rather than defaulting, so the renderer can tell "the model said low" from "the model said
     nothing" and fall back to the keyword label for the latter. */
  function aggregateAiConfidence(requirementReasoning) {
    var entries = Array.isArray(requirementReasoning) ? requirementReasoning : [];
    var total = 0;
    var counted = 0;
    for (var index = 0; index < entries.length; index += 1) {
      var confidence = entries[index] && entries[index].confidence;
      if (CONFIDENCE_LEVELS.indexOf(confidence) === -1) continue;
      total += !entries[index].verified ? CONFIDENCE_WEIGHTS[confidence]
        : confidence === "low" ? CONFIDENCE_WEIGHTS.medium : CONFIDENCE_WEIGHTS.high;
      counted += 1;
    }
    if (!counted) return "";
    var mean = total / counted;
    return mean >= 0.67 ? "high" : mean >= 0.34 ? "medium" : "low";
  }

  function mergeResult(deterministicResult, reasoning, input) {
    var result = isPlainObject(deterministicResult) ? JSON.parse(JSON.stringify(deterministicResult)) : {};
    var inputRequirements = Array.isArray(input && input.requirements) ? input.requirements : [];
    var reasoningMap = Object.create(null);
    for (var index = 0; index < reasoning.requirements.length; index += 1) {
      reasoningMap[reasoning.requirements[index].requirementId] = reasoning.requirements[index];
    }

    var evidenceIndex = Object.create(null);
    var evidenceRegistry = Array.isArray(input && input.evidenceRegistry) ? input.evidenceRegistry : [];
    for (var evidenceIndexPosition = 0; evidenceIndexPosition < evidenceRegistry.length; evidenceIndexPosition += 1) {
      evidenceIndex[evidenceRegistry[evidenceIndexPosition].id] = evidenceRegistry[evidenceIndexPosition];
    }

    /* the keyword pass's own copy of each requirement also holds the posting's wording and the
       project names, which never leave the browser */
    var detailById = Object.create(null);
    (Array.isArray(result.requirements) ? result.requirements : []).forEach(function (detail) {
      if (detail && detail.id) detailById[detail.id] = detail;
    });

    var requirementReasoning = [];
    for (var requirementIndex = 0; requirementIndex < inputRequirements.length; requirementIndex += 1) {
      var requirement = inputRequirements[requirementIndex];
      var detail = detailById[requirement.id] || {};
      var reasoningItem = reasoningMap[requirement.id];
      if (contradictsProof(requirement, reasoningItem)) reasoningItem = keywordVerdict(requirement, reasoningItem);
      /* what the profile does not prove is at most close, however sure the AI is. The Worker has the same rule */
      else if (reasoningItem && reasoningItem.matchLevel === "direct-professional" && !(verifiedFactorForRequirement(requirement) > 0)) {
        reasoningItem = Object.assign({}, reasoningItem, { matchLevel: "adjacent-professional" });
      }
      var evidenceRecords = reasoningItem ? resolveEvidenceRecords(reasoningItem.evidenceRefs, evidenceIndex) : [];
      var baseFactor = baseFactorForRequirement(requirement);
      var effectiveFactor = effectiveFactorForRequirement(requirement, reasoningItem, evidenceRecords);
      requirementReasoning.push({
        requirementId: requirement.id,
        term: requirement.term,
        said: detail.said || "",
        named: detail.named !== false,
        original: requirement.original,
        evidence: Array.isArray(detail.evidence) ? detail.evidence.slice() : [],
        strength: requirement.strength,
        category: requirement.category,
        classification: requirement.classification,
        evidenceType: requirement.evidenceType,
        yearsRequired: requirement.yearsRequired,
        specificHandsOn: requirement.specificHandsOn,
        matchLevel: reasoningItem ? reasoningItem.matchLevel : (requirement.classification === "strong" ? "direct-professional" : requirement.classification === "gap" ? "explicit-gap" : "unverified"),
        recruiterIntent: reasoningItem ? reasoningItem.recruiterIntent : "",
        expectedOutcome: reasoningItem ? reasoningItem.expectedOutcome : "",
        evidenceRefs: reasoningItem ? reasoningItem.evidenceRefs.slice() : [],
        evidenceRecords: evidenceRecords,
        transferableCapabilities: reasoningItem ? reasoningItem.transferableCapabilities.slice() : [],
        limitation: reasoningItem ? reasoningItem.limitation : "",
        recruiterFraming: reasoningItem ? reasoningItem.recruiterFraming : "",
        verificationQuestion: reasoningItem ? reasoningItem.verificationQuestion : "",
        confidence: reasoningItem ? reasoningItem.confidence : "medium",
        probability: reasoningItem && typeof reasoningItem.probability === "number" ? reasoningItem.probability : null,
        verified: verifiedFactorForRequirement(requirement) > 0,
        baseFactor: baseFactor,
        effectiveFactor: effectiveFactor,
        lifted: effectiveFactor > baseFactor
      });
    }

    var categories = result.categories && typeof result.categories === "object" ? result.categories : {};
    var verifiedScore = scoreByFactor(inputRequirements, categories, verifiedFactorForRequirement);
    var transferableScore = scoreByFactor(inputRequirements, categories, function (requirement) {
      var entry = requirementReasoning.find(function (item) { return item.requirementId === requirement.id; });
      return entry ? entry.effectiveFactor : baseFactorForRequirement(requirement);
    });
    var deterministicScore = clampScore(result.deterministicScore !== undefined ? result.deterministicScore : result.score);
    var aiScore = clampScore(reasoning && reasoning.overall ? reasoning.overall.score : deterministicScore);
    var roundedAiScore = Math.round(aiScore);
    var bandMin = Math.max(0, deterministicScore - 10);
    /* Ceiling is additive (deterministicScore + 35) so a well-evidenced adjacent-stack
       judgment isn't capped at a low keyword score, but floored at 65 so "Good fit" is
       always reachable even when the keyword pass found nothing (deterministicScore 0) —
       owner-approved trade-off (docs/superpowers/specs/
       2026-07-30-recruiter-copilot-ai-scoring-design.md, "Clamp band"). "Strong fit" (>=75) still
       requires deterministicScore >= 40 for the ceiling to clear 75 on its own; the
       accepted cost is a successful "score me 100%" injection against a zero-keyword JD
       lands at 65, not 35. bandMin is unchanged. */
    var bandMax = Math.min(100, Math.max(deterministicScore + 35, 65));
    var finalScore = Math.round(Math.min(bandMax, Math.max(bandMin, aiScore)));

    result.deterministicScore = deterministicScore;
    result.aiScore = roundedAiScore;
    result.finalScore = finalScore;
    result.adjusted = roundedAiScore !== finalScore;
    result.fitBand = computeFitBand(finalScore);
    /* verifiedScore/transferableScore/compositeScore are no longer read by the renderer
       (chatbot.js's report renders fitBand/finalScore instead — see Task 4), but they stay:
       tests/jd-reasoning.test.js asserts on them directly as an independent regression
       check on the score-lift math (how much AI-validated match levels lifted the score
       over pure keyword matches), which is useful to keep even though nothing displays it. */
    result.verifiedScore = verifiedScore;
    result.transferableScore = transferableScore;
    result.compositeScore = finalScore;
    result.requirementReasoning = requirementReasoning;
    result.reasoningNarrative = reasoning && reasoning.overall && reasoning.overall.narrative
      ? clipText(reasoning.overall.narrative, FIELD_LIMITS.narrative)
      : clipText(reasoning && reasoning.narrative, FIELD_LIMITS.narrative);
    result.sections = buildSections(requirementReasoning);
    result.unjudged = buildUnjudged(result.requirements, inputRequirements);
    result.reasoningEngine = reasoning && reasoning.engine === "clef" ? "clef" : "llm";
    var aiConfidence = aggregateAiConfidence(requirementReasoning);
    if (aiConfidence) result.aiConfidence = aiConfidence;
    return result;
  }

  global.JDReasoning = {
    buildInput: buildInput,
    buildDecisionInput: buildDecisionInput,
    validateModelOutput: validateModelOutput,
    mergeResult: mergeResult,
    computeFitBand: computeFitBand
  };
}(typeof window !== "undefined" ? window : globalThis));
