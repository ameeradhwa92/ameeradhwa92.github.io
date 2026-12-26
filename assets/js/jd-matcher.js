(function (global) {
  "use strict";

  var CATEGORY_ORDER = [
    "coreTechnologies",
    "professionalExperience",
    "architectureDeliveryCloud",
    "domainIntegrations",
    "mobile",
    "educationCoursework",
    "languagesCommunication"
  ];

  var CATEGORY_META = {
    coreTechnologies: { label: "Core technologies", weight: 35 },
    professionalExperience: { label: "Professional experience and seniority", weight: 20 },
    architectureDeliveryCloud: { label: "Production architecture, delivery, and cloud", weight: 15 },
    domainIntegrations: { label: "Domain and integrations", weight: 10 },
    mobile: { label: "Mobile delivery", weight: 5 },
    educationCoursework: { label: "Education and coursework", weight: 10 },
    languagesCommunication: { label: "Communication and collaboration", weight: 5 }
  };

  var STRENGTH_FACTOR = {
    required: 1,
    neutral: 0.75,
    preferred: 0.5
  };

  var MATCH_FACTOR = {
    strong: 1,
    partial: 0.5,
    gap: 0,
    unverified: 0
  };

  var PRIVACY_TERMS = [
    "salary",
    "compensation",
    "current pay",
    "expected pay",
    "current package",
    "salary expectation",
    "salary expectations"
  ];

  /* These count only when the posting writes them in capitals: "REST", not "the rest of the team". */
  var AMBIGUOUS_SHORT_ALIASES = {
    ts: true,
    ef: true,
    arm: true,
    rest: true,
    eks: true,
    aks: true
  };

  /* Everyday words that are also the name of a technology: "react quickly", SWIFT payments, SOAP notes. Each
     pattern reads the text on one side of the word, in lower case. */
  var HOMONYMS = {
    react: { after: /^ (?:to|quickly|well|fast|calmly|swiftly|promptly|appropriately|under)\b/ },
    swift: { line: /\biso 20022\b|\bmt\/mx\b/, before: /\b(?:payments?|messaging|banking|via|through) (?:and |or )?$/,
      after: /^ (?:and (?:accurate|efficient)|response|resolution|turnaround|action|messag\w*|payments?|network|gpi|codes?|mt|mx)\b/ },
    soap: { after: /^ notes?\b/ },
    arm: { line: /\bcortex\b/, after: /^[ -](?:processors?|based|architecture|microcontrollers?|cpus?)\b/ },
    testing: { before: /\b(?:drug|soil|blood|lab|laboratory|materials?|water|urine|medical|concrete|food) $/ },
    bootstrap: { after: /^ (?:an?|the|our|your|new)\b/ },
    express: { after: /^ (?:your|yourself|their|themselves|his|her|ideas|interest|opinions|views|thoughts|in)\b/ },
    helm: { before: /\bat the $/ },
    rust: { after: /^ (?:prevention|removal|proof\w*)\b/ }
  };
  /* "no React experience needed", "not VB.NET": named, and not asked for */
  var NEGATED_BEFORE = /(?:\b(?:no|without|tanpa|bukan|don t need|do not need|tidak perlu)(?: (?!only\b|less\b|later\b|limited\b|doubt\b)[a-z]+){0,2}|\bnot|\bother than) $/;

  /* the most a requirement may cite; jd-reasoning.js and the Worker hold the same number */
  var MAX_EVIDENCE_REFS = 4;

  /* a line that says it is optional is optional, even under a "Requirements" heading */
  var OPTIONAL_WORDS = "(?:an? (?:big |huge |strong |added |additional |definite |great )?(?:plus|bonus|advantage)|" +
    "(?:added|additional) (?:plus|bonus|advantage)|advantageous|(?:nice|good) to have|prefer(?:red|able)|desirable|optional|" +
    "not (?:required|mandatory|compulsory|essential|necessary)|(?:satu )?kelebihan(?: tambahan)?|diutamakan|digalakkan|tidak wajib)";
  var OPTIONAL_LINE_PATTERN = new RegExp("\\b" + OPTIONAL_WORDS + "\\b", "i");
  /* "Kubernetes, nice to have": what follows the comma says how much it matters, not what is needed */
  var ONLY_OPTIONAL_PATTERN = new RegExp("^(?:(?:is|are|would|will|be|but|and|also|highly|strongly|considered|as|adalah|akan|menjadi|merupakan)\\s+)*" +
    OPTIONAL_WORDS + "[\\s.!)]*$", "i");

  /* "Azure" alone asks for any of the Azure services that the profile lists by name */
  var SKILL_FAMILIES = [
    {
      canonical: "Azure",
      aliases: ["azure", "microsoft azure"],
      category: "architectureDeliveryCloud",
      skillNames: ["Azure SQL", "Azure DevOps", "Azure App Service", "Bicep"]
    }
  ];

  /* Technologies postings often name and the published profile does not. The report used to leave
     them out unless the posting listed them as bare bullets, so a job asking for "Kubernetes and
     Kafka" scored as if it had not. Naming one here only makes it visible as a requirement: it has no
     evidence, so it is reported as not in the profile. A skill added to aimeer-profile.json wins over
     the entry here. One string per technology: its name, then its other spellings. */
  var OTHER_TECHNOLOGIES = [
    "Kubernetes|k8s|aks|eks|azure kubernetes service", "Docker", "Terraform", "Ansible", "Jenkins", "GitLab|gitlab ci", "Helm",
    "AWS|amazon web services", "Google Cloud|gcp|google cloud platform",
    "Azure Functions", "Azure Service Bus", "Azure Data Factory", "Cosmos DB|azure cosmos db", "Logic Apps|azure logic apps",
    "SSRS|sql server reporting services", "SSIS|sql server integration services", "SSAS|sql server analysis services",
    "Kafka|apache kafka", "RabbitMQ", "Redis", "MongoDB|mongo", "Elasticsearch|elastic search", "Cassandra",
    "DynamoDB", "Oracle Database|oracle|oracle db|pl/sql", "MariaDB", "Snowflake", "Databricks",
    "Apache Spark|pyspark", "Hadoop", "Airflow|apache airflow", "Power BI|powerbi", "Tableau",
    "Angular|angularjs|angular.js", "Vue|vue.js|vuejs", "Next.js|nextjs", "Nuxt|nuxt.js", "Node.js|nodejs|node js",
    "NestJS|nest.js", "Express|express.js|expressjs", "GraphQL", "gRPC", "Microservices|micro-services|micro services",
    "Spring Boot|spring framework|spring mvc", "Django", "Flask", "Golang|go lang|go", "C++", "Scala", "Perl",
    "COBOL", "Elixir", "MATLAB", "Blazor", "SignalR", "WCF|windows communication foundation", "WPF", "WinForms|windows forms", ".NET MAUI|maui", "Xamarin",
    "React Native", "SwiftUI", "Jetpack Compose", "Objective-C|objective c", "WordPress", "Drupal", "Magento", "Shopify",
    "SharePoint", "Dynamics 365|dynamics crm|business central", "Power Platform|power apps|powerapps|power automate",
    "ServiceNow", "MuleSoft", "ABAP|sap abap", "Selenium", "Cypress", "TensorFlow", "PyTorch", "scikit-learn", "LangChain",
    "Blockchain|solidity", "Telerik", "Material UI|mui|material-ui", "Redux|redux toolkit", "Linux|ubuntu|red hat",
    "RPA|uipath|robotic process automation", "Bash|shell scripting|shell scripts", "Fastlane", "Codemagic", "dbt",
    "Prometheus", "Grafana", "Splunk", "Datadog", "Jest", "Appium", "JMeter", "Postman", "SonarQube", "CloudFormation",
    "Nginx", "Hibernate", "IBM Integration Bus", "IBM MQ", "TIBCO", "Keycloak", "Jira", "BigQuery", "Informatica", "Talend"
  ];

  function roundScore(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
  }

  function clampScore(value) {
    return Math.max(0, Math.min(100, value));
  }

  function normalizeKey(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[()]/g, " ")
      .replace(/[^a-z0-9+#./\s-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /* a line of the posting as the report prints it: its own words, with a capital and without the full stop */
  function asTerm(text) {
    var words = text.replace(/[\s.;,*]+$/, "")
      /* the posting's own bullet or number: "✅ ", "➢ ", "7) ", "O " */
      .replace(/^(?:[^\p{L}\p{N}("'.+#]+|\d{1,2}[.)]\s+|[oO]\s+(?=[A-Z]))+/u, "");
    if (words.indexOf("(") === -1) words = words.replace(/\)+$/, "");
    return /^[a-z]+(?![A-Za-z])/.test(words) ? words.charAt(0).toUpperCase() + words.slice(1) : words;
  }

  function toKebabCase(value) {
    return String(value || "")
      .replace(/#/g, " sharp ")
      .replace(/\+/g, " plus ")
      .replace(/DevOps/g, "Devops")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/&/g, " and ")
      .replace(/[^A-Za-z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, "-")
      .toLowerCase();
  }

  function monthsBetween(from, to) {
    var start = new Date(from + "T00:00:00Z");
    var end = new Date((to || "2026-07-26") + "T00:00:00Z");
    if (!(start instanceof Date) || isNaN(start) || !(end instanceof Date) || isNaN(end) || end < start) return 0;
    var years = end.getUTCFullYear() - start.getUTCFullYear();
    var months = end.getUTCMonth() - start.getUTCMonth();
    var total = years * 12 + months;
    if (end.getUTCDate() >= start.getUTCDate()) total += 1;
    return Math.max(0, total);
  }

  function mergeCareerIntervals(intervals, fallbackEnd) {
    var normalized = [];
    for (var index = 0; index < intervals.length; index += 1) {
      var interval = intervals[index] || {};
      var start = new Date(String(interval.from || "") + "T00:00:00Z");
      var endText = interval.to || fallbackEnd;
      var end = new Date(String(endText || "") + "T00:00:00Z");
      if (isNaN(start) || isNaN(end) || end < start) continue;
      normalized.push({ start: start, end: end });
    }
    normalized.sort(function (left, right) { return left.start - right.start; });

    var merged = [];
    for (var itemIndex = 0; itemIndex < normalized.length; itemIndex += 1) {
      var item = normalized[itemIndex];
      var previous = merged.length ? merged[merged.length - 1] : null;
      if (previous && item.start <= new Date(previous.end.getTime() + 86400000)) {
        if (item.end > previous.end) previous.end = item.end;
      } else {
        merged.push({ start: item.start, end: item.end });
      }
    }
    return merged;
  }

  function intervalMonths(interval) {
    return monthsBetween(
      interval.start.toISOString().slice(0, 10),
      interval.end.toISOString().slice(0, 10)
    );
  }

  function hasPrivacyTerm(text, exclusions) {
    var value = normalizeKey(text);
    for (var index = 0; index < PRIVACY_TERMS.length; index += 1) {
      if (value.indexOf(PRIVACY_TERMS[index]) !== -1) return true;
    }
    for (var exIndex = 0; exIndex < exclusions.length; exIndex += 1) {
      if (value.indexOf(normalizeKey(exclusions[exIndex])) !== -1) return true;
    }
    return false;
  }

  function uniquePush(list, seen, value) {
    var key = normalizeKey(value);
    if (!key || seen[key]) return;
    seen[key] = true;
    list.push(value);
  }

  function createSkillEntry(name, category) {
    return {
      canonical: name,
      category: category || inferCategory(name),
      aliases: [],
      evidence: [],
      evidenceRefs: [],
      evidenceType: null,
      hasProfessional: false,
      hasAcademic: false,
      hasUserProvided: false
    };
  }

  /* The records that name this skill as a technology or capability. `names` starts with the skill's own
     name; its other spellings are tried only when no record uses that name, so "ASP.NET Core" does not
     cite older ASP.NET work while a record says "ASP.NET Core". `scope` is deliberately not read: it
     says where the work was, not what it proves. */
  function resolveRecruiterEvidenceRefs(names, recruiterEvidence) {
    function naming(wanted) {
      return recruiterEvidence.filter(function (record) {
        return record && record.id && [].concat(record.technologies || [], record.capabilities || []).some(function (value) {
          return wanted.indexOf(normalizeKey(value)) !== -1;
        });
      }).map(function (record) { return record.id; }).slice(0, MAX_EVIDENCE_REFS);
    }
    var keys = names.map(normalizeKey);
    var own = naming(keys.slice(0, 1));
    return own.length ? own : naming(keys.slice(1));
  }

  function assignRequirementIds(requirements) {
    var seen = Object.create(null);
    for (var index = 0; index < requirements.length; index += 1) {
      var requirement = requirements[index];
      var baseId = [
        "req",
        toKebabCase(requirement.category),
        /* a line in Chinese or Tamil leaves nothing, and the Worker takes no id over 96 characters */
        toKebabCase(requirement.term).slice(0, 60).replace(/-+$/, "") || "line"
      ].join("-");
      var nextId = baseId;
      var suffix = 2;
      while (seen[nextId]) {
        nextId = baseId + "-" + suffix;
        suffix += 1;
      }
      seen[nextId] = true;
      requirement.id = nextId;
    }
    return requirements;
  }

  function buildRequirementResult(requirement, classification) {
    return {
      id: requirement.id,
      term: classification.term,
      original: requirement.original,
      strength: requirement.strength,
      heading: requirement.heading,
      category: classification.category || requirement.category,
      yearsRequired: requirement.yearsRequired,
      specificHandsOn: !!requirement.specificHandsOn,
      /* `named` is false for a free-text line; `said` is the posting's own word where it differs */
      named: !!requirement.aliasEntry || requirement.yearsRequired !== null,
      said: requirement.said || "",
      classification: classification.classification,
      evidenceType: classification.evidenceType,
      evidence: Array.isArray(classification.evidence) ? classification.evidence.slice() : [],
      evidenceRefs: Array.isArray(classification.evidenceRefs) ? classification.evidenceRefs.slice() : []
    };
  }

  function inferCategory(term) {
    var key = normalizeKey(term);
    if (!key) return "coreTechnologies";
    if (/\b(year|senior|lead|delivery|ownership)\b/.test(key)) return "professionalExperience";
    if (/\b(azure|cloud|devops|app service|bicep|iac|ci cd|cicd|git)\b/.test(key)) return "architectureDeliveryCloud";
    if (/\b(android|ios|flutter|kotlin|java|swift|ionic|mobile|ocr|tesseract)\b/.test(key)) return "mobile";
    if (/\b(rest|soap|salesforce|sap|autocount|payment|whatsapp|push notification|integration)\b/.test(key)) return "domainIntegrations";
    if (/\b(english|bahasa|malay|communication|stakeholder)\b/.test(key)) return "languagesCommunication";
    if (/\b(degree|diploma|bachelor|coursework|subject|cgpa|algorithm|computer science|software engineering|information technology|ijazah|sarjana|sains komputer|kejuruteraan perisian|teknologi maklumat)\b/.test(key)) return "educationCoursework";
    return "coreTechnologies";
  }

  function addEvidenceFlags(entry, type, evidence) {
    var normalizedType = normalizeKey(type);
    if (normalizedType.indexOf("professional") !== -1 || normalizedType.indexOf("employment") !== -1) entry.hasProfessional = true;
    if (normalizedType.indexOf("academic") !== -1) entry.hasAcademic = true;
    if (normalizedType.indexOf("user provided") !== -1 || normalizedType.indexOf("user-provided") !== -1) entry.hasUserProvided = true;
    if (!entry.evidenceType) {
      if (entry.hasProfessional) entry.evidenceType = "professional";
      else if (entry.hasAcademic) entry.evidenceType = "academic";
      else if (entry.hasUserProvided) entry.evidenceType = "user-provided";
    } else if (entry.hasProfessional) {
      entry.evidenceType = "professional";
    } else if (entry.evidenceType !== "professional" && entry.hasAcademic) {
      entry.evidenceType = "academic";
    }
    for (var index = 0; index < evidence.length; index += 1) {
      if (entry.evidence.indexOf(evidence[index]) === -1) entry.evidence.push(evidence[index]);
    }
  }

  function buildProfileIndex(profile) {
    var aliasMap = Object.create(null);
    var skillMap = Object.create(null);
    var recruiterEvidence = Array.isArray(profile && profile.recruiterEvidence) ? profile.recruiterEvidence : [];
    var professionalEvidence = [];
    var academicEvidence = [];
    var userProvidedEvidence = [];
    var professionalSeen = Object.create(null);
    var academicSeen = Object.create(null);
    var userProvidedSeen = Object.create(null);

    function registerAlias(alias, entry) {
      var key = normalizeKey(alias);
      if (!key) return;
      if (!Array.isArray(entry.aliases)) entry.aliases = [];
      if (entry.aliases.indexOf(alias) === -1) entry.aliases.push(alias);
      aliasMap[key] = entry;
    }

    function registerSkill(entry, aliases) {
      skillMap[entry.canonical] = entry;
      registerAlias(entry.canonical, entry);
      for (var aliasIndex = 0; aliasIndex < aliases.length; aliasIndex += 1) {
        registerAlias(aliases[aliasIndex], entry);
      }
      entry.evidenceRefs = resolveRecruiterEvidenceRefs([entry.canonical].concat(aliases || []), recruiterEvidence);
    }

    OTHER_TECHNOLOGIES.forEach(function (line) {
      var names = line.split("|");
      registerSkill(createSkillEntry(names[0]), names.slice(1));
    });

    var skills = Array.isArray(profile && profile.skills) ? profile.skills : [];
    for (var skillIndex = 0; skillIndex < skills.length; skillIndex += 1) {
      var skill = skills[skillIndex];
      var entry = createSkillEntry(skill.name, skill.category || inferCategory(skill.name));
      var evidenceRecords = Array.isArray(skill.evidenceRecords) && skill.evidenceRecords.length
        ? skill.evidenceRecords
        : (skill.evidence || []).map(function (name) {
            return { name: name, evidenceType: skill.evidenceType || "professional" };
          });
      for (var recordIndex = 0; recordIndex < evidenceRecords.length; recordIndex += 1) {
        var record = evidenceRecords[recordIndex];
        addEvidenceFlags(entry, record.evidenceType || skill.evidenceType || "professional", [record.name]);
      }
      registerSkill(entry, skill.aliases || []);
    }

    SKILL_FAMILIES.forEach(function (family) {
      var familyEntry = createSkillEntry(family.canonical, family.category);
      family.skillNames.forEach(function (name) {
        var member = skillMap[name];
        if (member) addEvidenceFlags(familyEntry, member.evidenceType || "professional", member.evidence);
      });
      registerSkill(familyEntry, family.aliases);
    });

    var evidenceGroups = Array.isArray(profile && profile.evidence) ? profile.evidence : [];
    for (var groupIndex = 0; groupIndex < evidenceGroups.length; groupIndex += 1) {
      var group = evidenceGroups[groupIndex];
      var items = Array.isArray(group.items) ? group.items : [];
      for (var itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
        if (normalizeKey(group.label).indexOf("professional") !== -1) uniquePush(professionalEvidence, professionalSeen, items[itemIndex]);
        else if (normalizeKey(group.label).indexOf("academic") !== -1) uniquePush(academicEvidence, academicSeen, items[itemIndex]);
        else uniquePush(userProvidedEvidence, userProvidedSeen, items[itemIndex]);
      }
    }

    var education = Array.isArray(profile && profile.education) ? profile.education : [];
    var educationTerms = Object.create(null);
    function registerStudies(item) {
      var studied = Array.isArray(item.subjects) ? item.subjects.slice() : [];
      (Array.isArray(item.projects) ? item.projects : []).forEach(function (project) {
        if (Array.isArray(project.stack)) studied = studied.concat(project.stack);
      });
      studied.forEach(function (name) {
        educationTerms[normalizeKey(name)] = { name: name, evidence: "Part of the " + item.qualification };
      });
    }
    var hasRelevantDegree = false;
    var highestQualificationLevel = 0;
    var highestQualificationLabel = "undisclosed qualification";
    for (var educationIndex = 0; educationIndex < education.length; educationIndex += 1) {
      var item = education[educationIndex];
      if (/\b(computer science|information technology|intelligent systems)\b/i.test(item.qualification || "")) {
        hasRelevantDegree = true;
      }
      var qualificationLevel = inferQualificationLevel(item.qualification);
      if (qualificationLevel > highestQualificationLevel) {
        highestQualificationLevel = qualificationLevel;
        highestQualificationLabel = item.qualification;
      }
      registerAlias(item.qualification, {
        canonical: item.qualification,
        category: "educationCoursework",
        evidenceType: "academic",
        evidence: [item.qualification + ", " + item.institution],
        isQualification: true,
        hasProfessional: false,
        hasAcademic: true,
        hasUserProvided: false
      });
      registerStudies(item);
    }

    var verifiedTenure = profile && profile.verifiedTenure && typeof profile.verifiedTenure === "object"
      ? profile.verifiedTenure
      : {};
    var roles = Array.isArray(verifiedTenure.intervals) && verifiedTenure.intervals.length
      ? verifiedTenure.intervals
      : (Array.isArray(profile && profile.roles) ? profile.roles : []);
    var mergedIntervals = mergeCareerIntervals(roles, verifiedTenure.asOf || profile.profileVersion || "2026-07-26");
    var documentedMonths = 0;
    for (var roleIndex = 0; roleIndex < mergedIntervals.length; roleIndex += 1) {
      documentedMonths += intervalMonths(mergedIntervals[roleIndex]);
    }
    var minimumYears = Number(verifiedTenure.minimumYears) || 0;
    var documentedYears = Math.max(roundScore(documentedMonths / 12), minimumYears);
    var tenureEvidence = Array.isArray(verifiedTenure.evidence) && verifiedTenure.evidence.length
      ? verifiedTenure.evidence.slice()
      : ["Published role intervals establish approximately " + documentedYears + " years of professional tenure."];

    return {
      aliasMap: aliasMap,
      skillMap: skillMap,
      hasRelevantDegree: hasRelevantDegree,
      highestQualificationLevel: highestQualificationLevel,
      highestQualificationLabel: highestQualificationLabel,
      educationTerms: educationTerms,
      privacyExclusions: Array.isArray(profile && profile.privacyExclusions) ? profile.privacyExclusions.slice() : [],
      professionalEvidence: professionalEvidence,
      academicEvidence: academicEvidence,
      userProvidedEvidence: userProvidedEvidence,
      documentedYears: documentedYears,
      tenureEvidence: tenureEvidence,
      tenureRefs: resolveRecruiterEvidenceRefs(["years of professional experience"], recruiterEvidence)
    };
  }

  /* the levels of study a text names: 1 diploma, 2 degree, 3 master's, 4 doctorate */
  function qualificationLevels(text) {
    /* the "degree" in "Master's degree" is not a second one */
    var key = normalizeKey(text)
      .replace(/\b(master(?: s|s)?|doctoral|doctorate) degree\b/g, "$1")
      .replace(/\bijazah (sarjana(?! muda)|doktor)\b/g, "$1");
    return [/\bdiploma\b/, /\b(?:bachelors?|degree|hons|ijazah|sarjana muda)\b/, /\b(?:masters?|msc|mba|sarjana(?! muda))\b/, /\b(?:phd|doctorate|doctoral|doktor falsafah)\b/]
      .map(function (pattern, position) { return pattern.test(key) ? position + 1 : 0; })
      .filter(Boolean);
  }

  function inferQualificationLevel(text) {
    return Math.max.apply(null, qualificationLevels(text).concat(0));
  }

  var STUDY_FIELD_PATTERN = /\b(?:computer science|computing|information (?:technology|systems?)|software|engineering|mathematics|data science|artificial intelligence|cyber ?security|multimedia|equivalent|(?:related|relevant) (?:field|discipline|qualification|study|studies)s?|sains komputer|teknologi maklumat|kejuruteraan|setara|berkaitan)\b/i;
  var LONGEST_QUALIFICATION = 100;

  /* "Degree in Accounting": the level is his, the field is not */
  function asksForAnotherField(text) {
    var field = normalizeKey(text).match(/\b(?:diploma|degree|bachelors?|masters?|muda)\s+(?:in|of|dalam)\s+(.+)$/);
    /* "or a related field" is related to the field it follows */
    var named = field ? field[1].replace(/(?:^|\s)(?:(?:or|and|atau|dan)\s+)?(?:an?\s+|any\s+|other\s+|yang\s+|its\s+)*(?:related|relevant|equivalent|similar|setara|berkaitan)\b.*$/, "") : "";
    return !!named && !/\b(?:comput(?:er|ing)|information|software|data|artificial|it|ict|cs|^engineering|^science|stem|technical|technology|quantitative|any|sains komputer|teknologi)\b/.test(named);
  }

  /* "Degree in Computer Science, Information Technology or equivalent" is one requirement: the commas list what
     would do. A very long list keeps its first part. */
  function joinQualifications(parts) {
    return parts.reduce(function (joined, part) {
      var last = joined.length - 1;
      if (last < 0 || !inferQualificationLevel(joined[last]) || !(inferQualificationLevel(part) || STUDY_FIELD_PATTERN.test(part))) return joined.concat(part);
      var whole = joined[last] + ", " + part;
      if (whole.length <= LONGEST_QUALIFICATION) joined[last] = whole;
      return joined;
    }, []);
  }

  function splitLine(line) {
    return String(line || "")
      .replace(/^\s*[-*•]\s*/g, "")
      .split(/[;,](?!\d{3}\b)\s*/g)            /* "RM4,500" is one number */
      .map(function (part) { return dropOddBrackets(part.trim()); })
      .filter(Boolean);
  }

  /* "AWS (S3, Glue, Lambda)" splits into "AWS (S3", "Glue" and "Lambda)" */
  function dropOddBrackets(part) {
    if (part.indexOf("(") === -1) return part.replace(/\)+$/, "");
    return part.indexOf(")") === -1 ? part.replace("(", "") : part;
  }

  function isAdministrativeSection(heading) {
    var key = normalizeKey(heading);
    /* "Company Context" collects the headings that describe the employer rather than the
       candidate — "How we work", "About us", "Benefits", "Why join us". Nothing under them is a
       requirement, so they are skipped on the same footing as the application-question blocks
       "Administrative" was introduced for. */
    return key === "administrative" || key === "company context";
  }

  /* Which sections may contribute a *generic* requirement — a line the alias table and the
     duration pass both failed to recognize, kept on the strength of the heading above it alone.
     Alias and duration matches are harvested from every section regardless; only this untyped
     fallback is gated, because it is the one that cannot tell a requirement from a sentence.
     Ungated, an ordinary prose posting yielded 84 phantom requirements ("Talks", "How We Work",
     "This Is Probably Not The Right Fit."), which buried the real matches and pushed the payload
     past the Worker's requirement ceiling. A posting whose headings are all unrecognized now
     scores on its named technologies rather than on its sentences, and jd-extractor.js already
     warns the visitor that no headings were found. */
  function isRequirementBearingSection(heading) {
    var key = normalizeKey(heading);
    return key === "required skills" || key === "preferred skills" || key === "years of experience";
  }

  /* A stated requirement reads as a phrase ("Strong ORM experience", "Claude Code"); the prose
     around it reads as a sentence about the employer or a fragment left over from splitting one.
     Three signals separate them, all cheap and all conservative — a line only has to look like a
     requirement, not parse as one:
       - a lead-in ends with a colon ("You should have experience with tools such as:")
       - a sentence about us/you, or a fragment continuing the previous line ("and review loops.")
       - length: past ~18 words a line is describing something, not naming it
     The word ceiling is deliberately generous. Real requirements run long ("Comfort working in
     systems that use explicit result or error flows rather than exception-driven business
     logic." is 16), and dropping a genuine requirement is the worse error: the report simply
     never mentions it, with nothing on screen to say so. */
  var PROSE_LEAD_PATTERN = /^(?:and|or|but|so|we|our|us|you'll|you will|you're|they|this is|that is|it is|there is|there are|if you|join|here)\b/i;
  var PROSE_MAX_WORDS = 18;

  function looksLikeProse(text) {
    var value = String(text || "").trim();
    if (!value) return true;
    if (/:$/.test(value)) return true;
    if (PROSE_LEAD_PATTERN.test(value)) return true;
    return value.split(/\s+/).filter(Boolean).length > PROSE_MAX_WORDS;
  }

  function isAdministrativeLine(text) {
    var key = normalizeKey(String(text || "").replace(/^\s*[-*\u2022]\s*/, ""));
    return /^(employer questions|application questions|work location|location|salary|gaji|rm ?\d|myr ?\d|expected monthly basic salary|right to work|which of the following)/.test(key) ||
      (key.split(" ").length <= 12 && /\b(?:years?|months?|tahun|bulan) (?:contract|kontrak)\b/.test(key));
  }

  /* how to reach the employer: what stands on such a line names no requirement, apart from a skill */
  function isContactLine(text) {
    return /\S@\w/.test(text) || /(?:^|[^\d])(?:\+?6?0)1\d[- ]?\d{3,4}[- ]?\d{4}(?!\d)/.test(text);
  }

  /* What the employer offers. "Medical leave" is an offer; "medical device software" and "leave management
     systems" are requirements. */
  function isOffer(text) {
    var key = normalizeKey(text);
    return /\b(?:\d+ days?|annual|medical|maternity|paternity|paid|unpaid|sick|emergency) leave\b/.test(key) ||
      /\bmedical (?:coverage|insurance|benefits?|cards?|claims?|allowance)\b/.test(key) ||
      /\b(?:attractive|competitive|flexible|employee|staff|company|other|fringe) benefits\b/.test(key) || /^benefits$/.test(key);
  }

  /* one clause of the line: the part a comma, semicolon or full stop closes, around the wanted words */
  function clauseWith(line, words, pattern) {
    var wanted = String(words || "").toLowerCase();
    return String(line || "").replace(/\b(e\.g|i\.e|etc)\./gi, "$1").split(pattern).find(function (clause) {
      return clause.toLowerCase().indexOf(wanted) !== -1;
    }) || String(line || "");
  }

  /* "C# required, Kubernetes preferred": what makes one thing optional says nothing about the rest. A line that
     only says "a plus" at its end means everything in it. */
  function strengthIn(line, words, sectionStrength) {
    var sentence = clauseWith(line, words, /;\s*|\.\s+/);
    if (!OPTIONAL_LINE_PATTERN.test(sentence)) return sectionStrength;
    if (/\b(?:must[- ]have|must|wajib)\b|(^|[^t] |[^o]t )\brequired\b/i.test(sentence.replace(/\bnot required\b/gi, ""))) {
      return OPTIONAL_LINE_PATTERN.test(clauseWith(sentence, words, /,(?!\d{3}\b)\s*/)) ? "preferred" : sectionStrength;
    }
    return "preferred";
  }

  function isLongRequirement(line) {
    var text = String(line || "").replace(/^\s*[-*\u2022]\s*/, ""), words = text.split(/\s+/).length;
    return words > PROSE_MAX_WORDS && words <= 45 && !/:$/.test(text) && !PROSE_LEAD_PATTERN.test(text) && !/\b(?:we|our|us|kami)\b/i.test(text);
  }
  function shorten(line) {
    return String(line).replace(/^\s*[-*\u2022]\s*/, "").split(/\s+/).slice(0, 12).join(" ").replace(/[\s,;:.(]+$/, "") + "\u2026";
  }

  function hasAliasBoundaries(normalizedText, aliasKey, startIndex) {
    var before = startIndex > 0 ? normalizedText.charAt(startIndex - 1) : "";
    var afterIndex = startIndex + aliasKey.length;
    var after = afterIndex < normalizedText.length ? normalizedText.charAt(afterIndex) : "";
    return !/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after);
  }

  function hasUppercaseShortAlias(source, aliasKey) {
    var upper = aliasKey.toUpperCase();
    var pattern = new RegExp("(^|[^A-Za-z0-9])" + upper + "([^A-Za-z0-9]|$)");
    return pattern.test(String(source || ""));
  }

  /* whether the words at this place stand for the technology, and the posting asks for it */
  function isMeant(source, normalized, key, at) {
    if (AMBIGUOUS_SHORT_ALIASES[key] && !hasUppercaseShortAlias(source, key)) return false;
    if (key === "go" && !/(?:^|[,/(]|\b(?:in|with|and|or|of|using|like|dan|atau|dalam))\s*Go\s*(?:$|[,/).;]|and\b|or\b|dan\b|atau\b|developer|programming|\()/.test(String(source || "").trim())) return false;
    var before = normalized.slice(0, at), after = normalized.slice(at + key.length);
    if (NEGATED_BEFORE.test(before)) return false;
    var homonym = HOMONYMS[key];
    if (!homonym) return true;
    return !(homonym.line && homonym.line.test(normalized)) && !(homonym.before && homonym.before.test(before)) &&
      !(homonym.after && homonym.after.test(after));
  }

  function aliasMatches(source, alias) {
    var normalized = normalizeKey(source);
    var key = normalizeKey(alias);
    if (!normalized || !key) return false;
    if (normalized === key) return true;

    var fromIndex = 0;
    while (fromIndex <= normalized.length - key.length) {
      var foundAt = normalized.indexOf(key, fromIndex);
      if (foundAt === -1) return false;
      if (hasAliasBoundaries(normalized, key, foundAt)) {
        if (isMeant(source, normalized, key, foundAt)) return true;
      }
      fromIndex = foundAt + 1;
    }
    return false;
  }

  function collectAliasOccurrences(source, index, anyMeaning) {
    var normalized = normalizeKey(source);
    if (!normalized) return [];

    var occurrences = [];
    var keys = Object.keys(index.aliasMap).sort(function (left, right) { return right.length - left.length || left.localeCompare(right); });
    for (var keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
      var key = keys[keyIndex];
      var fromIndex = 0;
      while (fromIndex <= normalized.length - key.length) {
        var foundAt = normalized.indexOf(key, fromIndex);
        if (foundAt === -1) break;
        if (hasAliasBoundaries(normalized, key, foundAt)) {
          if (anyMeaning || isMeant(source, normalized, key, foundAt)) {
            occurrences.push({
              entry: index.aliasMap[key],
              aliasKey: key,
              start: foundAt,
              end: foundAt + key.length
            });
          }
        }
        fromIndex = foundAt + 1;
      }
    }

    occurrences.sort(function (left, right) {
      var leftLength = left.end - left.start;
      var rightLength = right.end - right.start;
      return left.start - right.start ||
        rightLength - leftLength ||
        left.aliasKey.localeCompare(right.aliasKey) ||
        left.entry.canonical.localeCompare(right.entry.canonical);
    });

    var kept = [];
    var seen = Object.create(null);
    for (var occurrenceIndex = 0; occurrenceIndex < occurrences.length; occurrenceIndex += 1) {
      var candidate = occurrences[occurrenceIndex];
      var candidateKey = [
        normalizeKey(candidate.entry.canonical),
        candidate.start,
        candidate.end
      ].join("|");
      if (seen[candidateKey]) continue;

      var contained = false;
      for (var keptIndex = 0; keptIndex < kept.length; keptIndex += 1) {
        var existing = kept[keptIndex];
        if (candidate.start >= existing.start && candidate.end <= existing.end) {
          contained = true;
          break;
        }
      }
      if (contained) continue;

      seen[candidateKey] = true;
      kept.push(candidate);
    }
    return kept;
  }

  function findAliasMatches(source, index) {
    var matches = [];
    var seen = Object.create(null);
    var occurrences = collectAliasOccurrences(source, index);
    for (var occurrenceIndex = 0; occurrenceIndex < occurrences.length; occurrenceIndex += 1) {
      var occurrence = occurrences[occurrenceIndex];
      var matchKey = [
        normalizeKey(occurrence.entry.canonical),
        occurrence.start,
        occurrence.end
      ].join("|");
      if (seen[matchKey]) continue;
      seen[matchKey] = true;
      matches.push(occurrence);
    }
    return matches;
  }

  function findBestAliasOccurrence(source, entry, preferredAlias) {
    var variants = [];
    var seen = Object.create(null);

    function addVariant(value) {
      var key = normalizeKey(value);
      if (!key || seen[key]) return;
      seen[key] = true;
      variants.push(key);
    }

    addVariant(preferredAlias);
    addVariant(entry && entry.canonical);
    var aliases = Array.isArray(entry && entry.aliases) ? entry.aliases : [];
    for (var aliasIndex = 0; aliasIndex < aliases.length; aliasIndex += 1) addVariant(aliases[aliasIndex]);

    var normalized = normalizeKey(source);
    var best = null;
    for (var variantIndex = 0; variantIndex < variants.length; variantIndex += 1) {
      var key = variants[variantIndex];
      var fromIndex = 0;
      while (fromIndex <= normalized.length - key.length) {
        var foundAt = normalized.indexOf(key, fromIndex);
        if (foundAt === -1) break;
        if (hasAliasBoundaries(normalized, key, foundAt)) {
          if (isMeant(source, normalized, key, foundAt)) {
            var candidate = {
              aliasKey: key,
              start: foundAt,
              end: foundAt + key.length
            };
            if (!best ||
              candidate.start < best.start ||
              (candidate.start === best.start && (candidate.end - candidate.start) > (best.end - best.start)) ||
              (candidate.start === best.start && candidate.end === best.end && candidate.aliasKey === normalizeKey(preferredAlias))) {
              best = candidate;
            }
          }
        }
        fromIndex = foundAt + 1;
      }
    }
    return best;
  }

  /* people, not skills: what the posting asks for is the work with them */
  var PEOPLE = /^(?:business users|vendors|product owners|cross-functional teams)$/i;

  /* the posting's own word for a skill, where it says more than the skill's name: "CI/CD" for
     "Production delivery". Empty where one contains the other, such as ".NET" and "ASP.NET Core". */
  function postingWord(source, match, canonical) {
    if (!match) return "";
    var name = normalizeKey(canonical);
    if (name.indexOf(match.aliasKey) !== -1 || match.aliasKey.indexOf(name) !== -1) return "";
    var at = String(source || "").toLowerCase().indexOf(match.aliasKey);
    if (at === -1) return "";
    var word = String(source).slice(at, at + match.aliasKey.length);
    if (PEOPLE.test(word)) return "Work with " + word.toLowerCase();
    /* a phrase gets a capital in the report's lists; "k8s" and "html" stay as they were typed */
    return /^[a-z]{4,}[a-z -]*$/.test(word) && word.length > 5 ? asTerm(word) : word;
  }

  function createAliasRequirement(entry, source, strength, heading, aliasMatch) {
    aliasMatch = aliasMatch || findBestAliasOccurrence(source, entry, entry.canonical);
    return {
      term: entry.canonical,
      said: postingWord(source, aliasMatch, entry.canonical),
      original: String(source || "").replace(/\s+/g, " ").trim(),
      strength: strength || "neutral",
      heading: heading || null,
      category: entry.category,
      aliasEntry: entry,
      aliasMatch: aliasMatch,
      yearsRequired: null,
      specificHandsOn: false,
      normalizedText: normalizeKey(source)
    };
  }

  /* A stated duration: "5 years", "5+ years", "(5+) years", "5 (five) years", "5 yrs", "5 tahun", and a range such as
     "5-7 years", which asks for its lower end. jd-extractor.js has already turned "five" and "between 5 and 7" into
     these. "5 years ago" and "a 2 years contract" are no experience. Keep it equal to the pattern in jd-extractor.js. */
  var YEARS_PATTERN = /(?:\(\s*)?\b(\d+(?:\.\d+)?)\s*(\+|plus)?\s*\)?\s*(?:(?:-|to|hingga)\s*\d+(?:\.\d+)?\s*\+?\s*)?(?:\([a-z]+\)\s*)?(?:years?|yrs?|tahun)\b(?!\s+(?:ago|old|contract|bond|lalu|lepas|kontrak)\b)/gi;

  /* No posting asks for more than this. A bigger number is the employer's own history: "a bank with over
     60 years behind it". */
  var MOST_YEARS_ASKED = 20;

  function findDurations(text) {
    return Array.from(String(text || "").matchAll(YEARS_PATTERN));
  }

  /* the length of a contract, or the employer's own history */
  function isOtherDuration(text, stated) {
    var before = text.slice(0, stated.index), after = text.slice(stated.index + stated[0].length);
    if (/^[^.;,]*\b(?:experience|pengalaman)\b/i.test(after)) return false;
    return /\b(?:contract|kontrak|renewable|tempoh|bond)\b[^.;,]{0,25}$/i.test(before) || /^\s*\(?(?:fixed[- ]term |renewable )?(?:contract|kontrak|bond)\b/i.test(after) ||
      /\b(?:we|we've|kami)\b[^.;,]*\bfor (?:about |over |more than |almost )?$/i.test(before);
  }

  /* what years are asked in when they are asked in his own trade, and the words around them that name nothing */
  var OWN_TRADE = /\b(?:software|full[- ]?stack|web|programmer|programming|coding|developers?|back[- ]?end|front[- ]?end|information technology|it|apis?|perisian|pengaturcaraan|pengaturcara|pembangun)\b/gi;
  var OTHER_TRADE = /\b(?:lead\w*|manag\w*|supervis\w*|sales|marketing|audit\w*|account\w*|nurs\w*|teach\w*|support|business|civil|mechanical|electrical|hardware|recruit\w*|memimpin|mengurus|pengurus\w*|penyelia\w*)\b/i;
  var FILLER = "at|least|a|an|the|of|in|on|as|is|are|be|to|for|with|and|or|any|our|your|you|we|who|has|have|having|had|must|should|possess|possesses|bring|need|needs|required|preferred|plus|added|advantage|" +
    "minimum|min|maximum|max|more|than|over|up|about|around|approximately|total|full|time|years?|yrs?|" +
    "experiences?|experienced|working|work|works|worked|hands|hand|proven|solid|strong|good|relevant|related|similar|same|prior|previous|practical|professional|commercial|industry|industrial|field|area|areas|role|roles|position|positions|capacity|environment|background|track|record|equivalent|post|graduation|" +
    "developing|development|develop|building|build|built|designing|design|delivering|deliver|shipping|creating|maintaining|implementing|writing|engineering|engineers?|production|enterprise|scalable|complex|large|scale|modern|commercial|applications?|apps?|systems?|solutions?|products?|projects?|platforms?|services?|technology|technologies|candidates?|applicants?|junior|mid|senior|level|" +
    "sekurang|kurangnya|kurang|pengalaman|berpengalaman|kerja|bekerja|dalam|bidang|berkaitan|yang|atau|dan|dengan|sebagai|mempunyai|memiliki|lebih|daripada|minimum|tahun|pembangunan|aplikasi|sistem|laman|relevan|calon|jawatan|diperlukan|diutamakan|digalakkan|di|membangunkan";
  var LEADING_FILLER = new RegExp("^(?:[^a-z0-9]*(?:" + FILLER + ")(?![a-z0-9+#])|[^a-z0-9]+)+", "i");
  var TRAILING_FILLER = new RegExp("(?:(?:^|[^a-z0-9])(?!roles?|positions?|development)(?:" + FILLER + ")[^a-z0-9]*$|[^a-z0-9+#]+$)", "i");

  function withoutFiller(text) {
    var words = text.replace(LEADING_FILLER, ""), shorter = words;
    do { words = shorter; shorter = words.replace(TRAILING_FILLER, ""); } while (shorter !== words);
    return words;
  }

  /* What the years are in. "8 years of Python" and "3 years in ICU" ask for more than his 12 years of software
     work can prove; "5 years in software development" does not. Returns null when no subject is named, or it
     is his own trade; else its name and, for a technology, the entry that may hold evidence. */
  function subjectOfYears(source, stated, index) {
    var before = source.slice(0, stated.index).split(/[;,]\s*|\.\s+/).pop();
    var after = source.slice(stated.index + stated[0].length).split(/[;,](?!\d{3}\b)\s*|\.\s+|\.$|\b(?:including|of which|with at least|with minimum)\b|\bwith (?:an? )?(?=degree|diploma|bachelor)/i)[0];
    function technologies(text) {
      return findAliasMatches(text, index).map(function (match) { return match.entry; }).filter(function (entry, position, list) {
        return !entry.isQualification && ["professionalExperience", "educationCoursework", "languagesCommunication"].indexOf(entry.category) === -1 &&
          list.indexOf(entry) === position;
      });
    }
    /* "5 years of software engineering in C# or Java" are years of software engineering */
    var first = findAliasMatches(after, index)[0], lead = first ? normalizeKey(after).slice(0, first.start) : "";
    if (/\b(?:software|web|full[- ]?stack|back[- ]?end|application|perisian) (?:engineer\w*|develop\w*|programm\w*)|\bpembangunan (?:perisian|web|aplikasi)\b/.test(lead)) return null;
    var named = technologies(after);
    if (!named.length) named = technologies(before);
    if (named.length) {
      return { name: named.slice(0, 2).map(function (entry) { return entry.canonical; }).join(/\bor\b|\batau\b|\//i.test(after) ? " / " : ", "),
        entry: named.find(function (entry) { return entry.hasProfessional; }) || named[0] };
    }
    /* before the number only what is said to be experience counts: "Nursing experience: 3 years" */
    var experience = /\b(?:experience|pengalaman)\b/i.test(before) && !inferQualificationLevel(before) ? before : "";
    var words = withoutFiller(after) || withoutFiller(experience);
    if (!words || !/[a-z]{2}/i.test(words)) return null;
    var other = OTHER_TRADE.test(words);
    if (!other && (OWN_TRADE.lastIndex = 0, OWN_TRADE.test(words))) return null;
    return { name: dropOddBrackets(words.split(/\s+/).slice(0, 8).join(" ").slice(0, 60)), entry: null };
  }

  function createYearsRequirement(yearsMatch, source, strength, heading, index) {
    if (Number(yearsMatch[1]) > MOST_YEARS_ASKED) return { ignored: true };
    /* jd-extractor.js hands over only the number, so find it again in the line it came from */
    var sourceText = String(source || "");
    var stated = findDurations(sourceText).find(function (match) { return match[1] === yearsMatch[1]; });
    if (stated && isOtherDuration(sourceText, stated)) return { ignored: true };
    var subject = stated ? subjectOfYears(sourceText, stated, index) : null;
    return {
      term: yearsMatch[1] + (yearsMatch[2] ? "+ years" : yearsMatch[1] === "1" ? " year" : " years") + (subject ? " of " + subject.name : ""),
      original: String(source || "").replace(/\s+/g, " ").trim(),
      strength: strength || "neutral",
      heading: heading || null,
      category: "professionalExperience",
      aliasEntry: null,
      yearsRequired: Number(yearsMatch[1]),
      normalizedText: normalizeKey(source),
      /* years of one technology: nobody published them, so neither his career nor the AI can vouch for them */
      specificHandsOn: !!(subject && subject.entry),
      subject: subject
    };
  }

  function createGenericRequirement(source, strength, heading, index) {
    var text = String(source || "").replace(/\s+/g, " ").trim();
    if (!text) return null;
    if (/^or\s+(a\s+)?related\s+field\.?$/i.test(text)) return { ignored: true };
    if (hasPrivacyTerm(text, []) || isOffer(text)) return { ignored: true };
    if (/\b(?:nric|home address|date of birth)\b/.test(normalizeKey(text))) return { ignored: true };
    var resolved = resolveAlias(text, index);
    if (resolved) return createAliasRequirement(resolved, text, strength, heading);
    return {
      term: asTerm(text),
      original: text,
      strength: strength || "neutral",
      heading: heading || null,
      category: inferCategory(text),
      aliasEntry: null,
      yearsRequired: null,
      specificHandsOn: false,
      normalizedText: normalizeKey(text)
    };
  }

  function resolveAlias(text, index) {
    var normalized = normalizeKey(text);
    if (!normalized) return null;
    if (index.aliasMap[normalized]) return index.aliasMap[normalized];
    var matches = findAliasMatches(text, index);
    if (matches.length) return matches[0];
    if (index.educationTerms[normalized]) {
      return {
        canonical: index.educationTerms[normalized].name,
        category: "educationCoursework",
        evidenceType: "academic",
        evidence: [index.educationTerms[normalized].evidence],
        hasProfessional: false,
        hasAcademic: true,
        hasUserProvided: false
      };
    }
    return null;
  }

  /* "React Native" does not ask for React */
  function isInsideLongerName(source, entry, match, index) {
    return !!match && findAliasMatches(source, index).some(function (other) {
      return other.entry !== entry && other.start <= match.start && other.end >= match.end;
    });
  }

  var LONGEST_LINE = 100000;

  function extractRequirements(normalizedJd, index) {
    var requirements = [];
    var seen = Object.create(null);
    var sections = Array.isArray(normalizedJd && normalizedJd.sections) ? normalizedJd.sections : [];
    var sourceSections = sections.length ? sections : [{ heading: null, strength: "neutral", lines: String(normalizedJd && normalizedJd.normalizedText || "").split("\n") }];

    /* The report follows the posting from top to bottom, so that it can be ticked off against it: every
       requirement remembers its line, and where in that line it stands. */
    var lineNumbers = Object.create(null);
    var lineCount = 0;
    sourceSections.forEach(function (section) {
      (Array.isArray(section.lines) ? section.lines : []).forEach(function (line) {
        lineCount += 1;
        if (!lineNumbers[line]) lineNumbers[line] = lineCount;
      });
    });
    function addAt(line, start, requirement) {
      if (requirement) requirement.place = (lineNumbers[line] || lineCount + 1) * LONGEST_LINE + start;
      addRequirement(requirement);
    }

    function addRequirement(requirement) {
      if (!requirement || requirement.ignored) return;
      var dedupeKey = [requirement.category, normalizeKey(requirement.term)].join("|");
      var existingIndex = seen[dedupeKey];
      if (existingIndex !== undefined) {
        var existing = requirements[existingIndex];
        var existingStrength = STRENGTH_FACTOR[existing.strength] || STRENGTH_FACTOR.neutral;
        var nextStrength = STRENGTH_FACTOR[requirement.strength] || STRENGTH_FACTOR.neutral;
        if (nextStrength > existingStrength) requirements[existingIndex] = requirement;
        return;
      }
      seen[dedupeKey] = requirements.length;
      requirements.push(requirement);
    }

    var normalizedTerms = Array.isArray(normalizedJd && normalizedJd.terms) ? normalizedJd.terms : [];
    for (var termIndex = 0; termIndex < normalizedTerms.length; termIndex += 1) {
      var atomic = normalizedTerms[termIndex] || {};
      if (isAdministrativeSection(atomic.section)) continue;
      var sourceText = atomic.sourceText || atomic.term || "";
      var sectionStrength = atomic.section === "Preferred Skills" ? "preferred" : atomic.section === "Required Skills" ? "required"
        : atomic.strength === "preferred" ? "neutral" : atomic.strength;
      var atomicYears = String(atomic.term || "").match(/^(\d+(?:\.\d+)?)\s*(\+)?\s+years?$/i);
      if (atomicYears) {
        addAt(sourceText, Math.max(0, sourceText.indexOf(atomicYears[1])),
          createYearsRequirement(atomicYears, sourceText, strengthIn(sourceText, atomicYears[1], sectionStrength), atomic.section, index));
        continue;
      }
      var atomicEntry = index.aliasMap[normalizeKey(atomic.term)] || resolveAlias(atomic.term, index);
      if (!atomicEntry) continue;
      var atomicMatch = findBestAliasOccurrence(sourceText, atomicEntry, atomic.term);
      /* it stands there with another meaning, or as something the job does not need */
      if (!atomicMatch && (atomicEntry.aliases || []).concat(atomic.term, atomicEntry.canonical).some(function (alias) {
        return normalizeKey(sourceText).indexOf(normalizeKey(alias)) !== -1;
      })) continue;
      if (isInsideLongerName(sourceText, atomicEntry, atomicMatch, index)) continue;
      var atomicStrength = strengthIn(sourceText, atomicMatch && atomicMatch.aliasKey, sectionStrength);
      addAt(sourceText, atomicMatch ? atomicMatch.start : 0,
        createAliasRequirement(atomicEntry, sourceText, atomicStrength, atomic.section, atomicMatch));
    }

    for (var sectionIndex = 0; sectionIndex < sourceSections.length; sectionIndex += 1) {
      var section = sourceSections[sectionIndex];
      if (isAdministrativeSection(section.heading)) continue;
      var lines = Array.isArray(section.lines) ? section.lines : [];
      for (var lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
        if (isAdministrativeLine(lines[lineIndex])) continue;
        var contact = isContactLine(lines[lineIndex]);
        var lineFound = false;
        var parts = joinQualifications(splitLine(lines[lineIndex]));
        if (!parts.length) parts = [String(lines[lineIndex] || "").trim()];
        var nextStart = 0;
        for (var partIndex = 0; partIndex < parts.length; partIndex += 1) {
          var source = parts[partIndex];
          var start = nextStart;
          nextStart += normalizeKey(source).length + 1;
          var foundSpecific = false;
          var strength = strengthIn(lines[lineIndex], source.split(",")[0].slice(0, 40), section.strength);
          var durations = findDurations(source);
          for (var durationIndex = 0; durationIndex < durations.length; durationIndex += 1) {
            addAt(lines[lineIndex], start + durations[durationIndex].index,
              createYearsRequirement(durations[durationIndex], source, strength, section.heading, index));
            foundSpecific = true;
          }
          /* "a degree with 3 years of experience" is two requirements */
          var study = durations.length ? source.slice(0, durations[0].index).split(/\b(?:with|and|plus|dengan|dan|serta)\b(?=[^,]*$)/)[0].trim() : "";
          if (study && inferQualificationLevel(study) && isRequirementBearingSection(section.heading)) {
            addAt(lines[lineIndex], start, createGenericRequirement(study, strength, section.heading, index));
          }
          var aliases = findAliasMatches(source, index);
          for (var aliasIndex = 0; aliasIndex < aliases.length; aliasIndex += 1) {
            addAt(lines[lineIndex], start + aliases[aliasIndex].start,
              createAliasRequirement(aliases[aliasIndex].entry, source, strength, section.heading, aliases[aliasIndex]));
            foundSpecific = true;
          }
          /* named, but as something else or as not needed */
          if (!foundSpecific && !contact && collectAliasOccurrences(source, index, true).some(function (match) {
            return NEGATED_BEFORE.test(normalizeKey(source).slice(0, match.start));
          })) foundSpecific = true;
          if (!foundSpecific && !contact && isRequirementBearingSection(section.heading) && !looksLikeProse(source) && !ONLY_OPTIONAL_PATTERN.test(source)) {
            addAt(lines[lineIndex], start, createGenericRequirement(source, strength, section.heading, index));
            foundSpecific = true;
          }
          if (foundSpecific) lineFound = true;
        }
        /* a long requirement that names nothing known is still one: better its first words than silence */
        if (!lineFound && !contact && isRequirementBearingSection(section.heading) && isLongRequirement(lines[lineIndex])) {
          addAt(lines[lineIndex], 0, createGenericRequirement(shorten(lines[lineIndex]), section.strength, section.heading, index));
        }
      }
    }
    return assignRequirementIds(dedupeNestedAliasRequirements(requirements)
      .sort(function (left, right) { return left.place - right.place; }));
  }

  function dedupeNestedAliasRequirements(requirements) {
    var keep = [];
    var groups = Object.create(null);

    for (var index = 0; index < requirements.length; index += 1) {
      var requirement = requirements[index];
      if (!requirement || !requirement.aliasEntry || !requirement.aliasMatch) {
        keep.push(requirement);
        continue;
      }
      var groupKey = [
        requirement.normalizedText,
        normalizeKey(requirement.heading),
        requirement.strength
      ].join("|");
      if (!groups[groupKey]) groups[groupKey] = [];
      groups[groupKey].push(requirement);
    }

    var groupKeys = Object.keys(groups);
    for (var groupIndex = 0; groupIndex < groupKeys.length; groupIndex += 1) {
      var group = groups[groupKeys[groupIndex]];
      group.sort(function (left, right) {
        var leftLength = left.aliasMatch.end - left.aliasMatch.start;
        var rightLength = right.aliasMatch.end - right.aliasMatch.start;
        return rightLength - leftLength ||
          left.aliasMatch.start - right.aliasMatch.start ||
          left.term.localeCompare(right.term);
      });

      var kept = [];
      for (var itemIndex = 0; itemIndex < group.length; itemIndex += 1) {
        var candidate = group[itemIndex];
        var contained = false;
        for (var keptIndex = 0; keptIndex < kept.length; keptIndex += 1) {
          var existing = kept[keptIndex];
          if (candidate.aliasMatch.start >= existing.aliasMatch.start &&
              candidate.aliasMatch.end <= existing.aliasMatch.end &&
              normalizeKey(candidate.term) !== normalizeKey(existing.term)) {
            contained = true;
            break;
          }
        }
        if (!contained) kept.push(candidate);
      }

      kept.sort(function (left, right) {
        return left.aliasMatch.start - right.aliasMatch.start ||
          left.term.localeCompare(right.term);
      });
      for (var keptRequirementIndex = 0; keptRequirementIndex < kept.length; keptRequirementIndex += 1) {
        keep.push(kept[keptRequirementIndex]);
      }
    }

    return keep;
  }

  function classifyRequirement(requirement, index) {
    var strengthFactor = STRENGTH_FACTOR[requirement.strength] || STRENGTH_FACTOR.neutral;
    if (requirement.yearsRequired !== null) {
      if (requirement.specificHandsOn) {
        var professionalHandsOn = requirement.subject;
        if (professionalHandsOn.entry.hasProfessional && index.documentedYears >= requirement.yearsRequired) {
          return {
            id: requirement.id,
            term: requirement.term,
            original: requirement.original,
            label: "Partial match (professional evidence; specific duration is not published)",
            category: requirement.category,
            classification: "partial",
            evidenceType: "professional",
            evidence: professionalHandsOn.entry.evidence.slice(),
            evidenceRefs: Array.isArray(professionalHandsOn.entry.evidenceRefs) ? professionalHandsOn.entry.evidenceRefs.slice() : [],
            strength: requirement.strength,
            strengthFactor: strengthFactor
          };
        }
      }
      if (requirement.subject && index.documentedYears >= requirement.yearsRequired) {
        return {
          id: requirement.id,
          term: requirement.term,
          original: requirement.original,
          label: "Unverified (the recruiter profile does not show years in this)",
          category: requirement.category,
          classification: "unverified",
          evidenceType: "unverified",
          evidence: [],
          evidenceRefs: [],
          strength: requirement.strength,
          strengthFactor: strengthFactor
        };
      }
      if (index.documentedYears >= requirement.yearsRequired) {
        return {
          id: requirement.id,
          term: requirement.term,
          original: requirement.original,
          label: "Strong match (documented professional tenure)",
          category: requirement.category,
          classification: "strong",
          evidenceType: "professional",
          evidence: index.tenureEvidence.slice(),
          evidenceRefs: index.tenureRefs.slice(),
          strength: requirement.strength,
          strengthFactor: strengthFactor
        };
      }
      return {
        id: requirement.id,
        term: requirement.term,
        original: requirement.original,
        label: "Gap (documented professional tenure is below this stated threshold)",
        category: requirement.category,
        classification: "gap",
        evidenceType: "professional",
        evidence: index.tenureEvidence.slice(),
        evidenceRefs: [],
        strength: requirement.strength,
        strengthFactor: strengthFactor
      };
    }

    var aliasEntry = requirement.aliasEntry || resolveAlias(requirement.term, index);
    if (aliasEntry) {
      if (aliasEntry.hasProfessional) {
        return {
          id: requirement.id,
          term: aliasEntry.canonical,
          original: requirement.original,
          label: "Strong match (professional evidence)",
          category: aliasEntry.category || requirement.category,
          classification: "strong",
          evidenceType: "professional",
          evidence: aliasEntry.evidence.slice(),
          evidenceRefs: Array.isArray(aliasEntry.evidenceRefs) ? aliasEntry.evidenceRefs.slice() : [],
          strength: requirement.strength,
          strengthFactor: strengthFactor
        };
      }
      if (aliasEntry.hasAcademic) {
        return {
          id: requirement.id,
          term: aliasEntry.canonical,
          original: requirement.original,
          label: aliasEntry.isQualification
            ? "Strong match (academic exposure: published qualification evidence)" : "Partial match (academic exposure)",
          category: aliasEntry.category || requirement.category,
          classification: aliasEntry.isQualification ? "strong" : "partial",
          evidenceType: "academic",
          evidence: aliasEntry.evidence.slice(),
          evidenceRefs: Array.isArray(aliasEntry.evidenceRefs) ? aliasEntry.evidenceRefs.slice() : [],
          strength: requirement.strength,
          strengthFactor: strengthFactor
        };
      }
      if (aliasEntry.hasUserProvided || aliasEntry.evidenceType === "user-provided") {
        return {
          id: requirement.id,
          term: aliasEntry.canonical,
          original: requirement.original,
          label: "Partial match (user-provided context)",
          category: aliasEntry.category || requirement.category,
          classification: "partial",
          evidenceType: "user-provided",
          evidence: aliasEntry.evidence.slice(),
          evidenceRefs: Array.isArray(aliasEntry.evidenceRefs) ? aliasEntry.evidenceRefs.slice() : [],
          strength: requirement.strength,
          strengthFactor: strengthFactor
        };
      }
    }

    /* of "Bachelor's or Master's degree", the lower one is enough */
    var requiredQualificationLevel = Math.min.apply(null, qualificationLevels(requirement.term).concat(5)) % 5;
    if (requiredQualificationLevel > 0 && requirement.category === "educationCoursework") {
      if (index.highestQualificationLevel >= requiredQualificationLevel) {
        var otherField = asksForAnotherField(requirement.term);
        return {
          id: requirement.id,
          term: requirement.term,
          original: requirement.original,
          label: otherField ? "Partial match (academic exposure: a qualification in another field)"
            : "Strong match (academic exposure: published qualification evidence)",
          category: requirement.category,
          classification: otherField ? "partial" : "strong",
          evidenceType: "academic",
          evidence: [index.highestQualificationLabel],
          evidenceRefs: [],
          strength: requirement.strength,
          strengthFactor: strengthFactor
        };
      }
      if (index.highestQualificationLevel > 0) {
        return {
          id: requirement.id,
          term: requirement.term,
          original: requirement.original,
          label: "Gap (published qualification evidence does not reach this stated level)",
          category: requirement.category,
          classification: "gap",
          evidenceType: "academic",
          evidence: [index.highestQualificationLabel],
          evidenceRefs: [],
          strength: requirement.strength,
          strengthFactor: strengthFactor
        };
      }
    }

    if (requirement.category === "educationCoursework" && index.hasRelevantDegree) {
      return {
        id: requirement.id,
        term: requirement.term,
        original: requirement.original,
        label: "Partial match (academic exposure: relevant computing degree)",
        category: requirement.category,
        classification: "partial",
        evidenceType: "academic",
        evidence: [index.highestQualificationLabel],
        evidenceRefs: [],
        strength: requirement.strength,
        strengthFactor: strengthFactor
      };
    }

    return {
      id: requirement.id,
      term: requirement.term,
      original: requirement.original,
      label: "Unverified (no direct evidence in the recruiter profile)",
      category: requirement.category,
      classification: "unverified",
      evidenceType: "unverified",
      evidence: [],
      evidenceRefs: [],
      strength: requirement.strength,
      strengthFactor: strengthFactor
    };
  }

  function mergeMatches(target, items) {
    var map = Object.create(null);
    for (var index = 0; index < items.length; index += 1) {
      var item = items[index];
      var key = [item.category, normalizeKey(item.term)].join("|");
      var existing = map[key];
      if (!existing || item.strengthFactor > existing.strengthFactor) {
        map[key] = item;
      }
    }
    return Object.keys(map).map(function (key) { return map[key]; }).sort(function (left, right) {
      return right.strengthFactor - left.strengthFactor || left.term.localeCompare(right.term);
    });
  }

  function scoreCategory(requirements, classifications, categoryKey) {
    var meta = CATEGORY_META[categoryKey];
    var categoryRequirements = requirements.filter(function (item) { return item.category === categoryKey; });
    var categoryClassifications = classifications.filter(function (item) { return item.category === categoryKey; });
    var matchedWeight = 0;
    var totalWeight = 0;
    for (var index = 0; index < categoryRequirements.length; index += 1) {
      totalWeight += STRENGTH_FACTOR[categoryRequirements[index].strength] || STRENGTH_FACTOR.neutral;
    }
    for (var classIndex = 0; classIndex < categoryClassifications.length; classIndex += 1) {
      matchedWeight += (MATCH_FACTOR[categoryClassifications[classIndex].classification] || 0) * categoryClassifications[classIndex].strengthFactor;
    }
    var score = totalWeight ? meta.weight * (matchedWeight / totalWeight) : 0;
    return {
      key: categoryKey,
      label: meta.label,
      weight: meta.weight,
      active: categoryRequirements.length > 0,
      score: roundScore(score),
      matchedRequirements: categoryClassifications.length,
      totalRequirements: categoryRequirements.length,
      matchedTerms: categoryClassifications.map(function (item) { return item.term; })
    };
  }

  function buildConfidence(score, requirements, classifications) {
    var total = requirements.length;
    var strongCount = classifications.filter(function (item) { return item.classification === "strong"; }).length;
    var partialCount = classifications.filter(function (item) { return item.classification === "partial"; }).length;
    var gapCount = classifications.filter(function (item) { return item.classification === "gap"; }).length;
    var unverifiedCount = classifications.filter(function (item) { return item.classification === "unverified"; }).length;
    var reasons = [];

    if (!strongCount) reasons.push("No direct evidence matched the requested stack.");
    if (partialCount) reasons.push(partialCount + " requirement(s) rely on transferable or academic exposure.");
    if (gapCount) reasons.push(gapCount + " requirement(s) conflict with published profile evidence.");
    if (unverifiedCount) reasons.push(unverifiedCount + " requirement(s) remain unverified in the profile.");
    if (!reasons.length) reasons.push("Most requested requirements have direct supporting evidence.");

    var label = "high";
    if (!total || score < 25 || strongCount / total < 0.34 || gapCount / total >= 0.34) label = "low";
    else if (score < 65 || strongCount / total < 0.67) label = "medium";

    return { label: label, reasons: reasons };
  }

  function buildInterviewTopics(partials, unverified) {
    var topics = [];
    var seen = Object.create(null);

    function pushTopic(item, prompt) {
      var key = normalizeKey(item.term);
      if (!key || seen[key]) return;
      seen[key] = true;
      topics.push({
        term: item.term,
        category: item.category,
        prompt: prompt
      });
    }

    for (var partialIndex = 0; partialIndex < partials.length; partialIndex += 1) {
      pushTopic(partials[partialIndex], "Clarify hands-on depth with " + partials[partialIndex].term + " beyond the current " + partials[partialIndex].evidenceType + " evidence.");
    }
    for (var unverifiedIndex = 0; unverifiedIndex < unverified.length; unverifiedIndex += 1) {
      pushTopic(unverified[unverifiedIndex], "Ask for concrete delivery examples or production exposure covering " + unverified[unverifiedIndex].term + ".");
    }
    return topics.slice(0, 5);
  }

  function scoreJobDescription(normalizedJd, profile) {
    var index = buildProfileIndex(profile || {});
    var requirements = extractRequirements(normalizedJd || {}, index);
    var classifications = [];
    var detailedRequirements = [];
    for (var reqIndex = 0; reqIndex < requirements.length; reqIndex += 1) {
      var classification = classifyRequirement(requirements[reqIndex], index);
      classifications.push(classification);
      detailedRequirements.push(buildRequirementResult(requirements[reqIndex], classification));
    }

    var categoryScores = {};
    for (var catIndex = 0; catIndex < CATEGORY_ORDER.length; catIndex += 1) {
      var key = CATEGORY_ORDER[catIndex];
      categoryScores[key] = scoreCategory(requirements, classifications, key);
    }

    var strongMatches = mergeMatches([], classifications.filter(function (item) { return item.classification === "strong"; }));
    var partialMatches = mergeMatches([], classifications.filter(function (item) { return item.classification === "partial"; }));
    var gaps = mergeMatches([], classifications.filter(function (item) { return item.classification === "gap"; }));
    var unverified = mergeMatches([], classifications.filter(function (item) { return item.classification === "unverified"; }));

    var totalScore = 0;
    var activeWeight = 0;
    for (var scoreIndex = 0; scoreIndex < CATEGORY_ORDER.length; scoreIndex += 1) {
      var category = categoryScores[CATEGORY_ORDER[scoreIndex]];
      if (!category.active) continue;
      totalScore += category.score;
      activeWeight += category.weight;
    }
    totalScore = activeWeight ? Math.round(clampScore((totalScore / activeWeight) * 100)) : 0;

    var professionalEvidence = [];
    var academicEvidence = [];
    var userProvidedEvidence = [];
    var professionalSeen = Object.create(null);
    var academicSeen = Object.create(null);
    var userSeen = Object.create(null);

    for (var classIndex = 0; classIndex < classifications.length; classIndex += 1) {
      var item = classifications[classIndex];
      if (item.evidenceType === "professional") {
        for (var proIndex = 0; proIndex < item.evidence.length; proIndex += 1) uniquePush(professionalEvidence, professionalSeen, item.evidence[proIndex]);
      } else if (item.evidenceType === "academic") {
        for (var acadIndex = 0; acadIndex < item.evidence.length; acadIndex += 1) uniquePush(academicEvidence, academicSeen, item.evidence[acadIndex]);
      } else if (item.evidenceType === "user-provided") {
        for (var userIndex = 0; userIndex < item.evidence.length; userIndex += 1) uniquePush(userProvidedEvidence, userSeen, item.evidence[userIndex]);
      }
    }

    var confidence = buildConfidence(totalScore, requirements, classifications);

    return {
      score: totalScore,
      deterministicScore: totalScore,
      documentedYears: Math.floor(index.documentedYears),
      requirements: detailedRequirements,
      categories: categoryScores,
      strongMatches: strongMatches,
      partialMatches: partialMatches,
      gaps: gaps,
      unverified: unverified,
      evidence: {
        professional: professionalEvidence,
        academic: academicEvidence,
        userProvided: userProvidedEvidence,
        privacyExclusions: index.privacyExclusions.slice()
      },
      interviewTopics: buildInterviewTopics(partialMatches, unverified),
      confidence: confidence
    };
  }

  global.JDMatcher = {
    scoreJobDescription: scoreJobDescription
  };
}(typeof window !== "undefined" ? window : globalThis));
