const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repoRoot = path.join(__dirname, '..');
const fixturesRoot = path.join(__dirname, 'fixtures');
const profilePath = path.join(repoRoot, 'assets', 'data', 'aimeer-profile.json');
const extractorPath = path.join(repoRoot, 'assets', 'js', 'jd-extractor.js');
const matcherPath = path.join(repoRoot, 'assets', 'js', 'jd-matcher.js');

function loadTask6Fixture(name) {
  return fs.readFileSync(path.join(fixturesRoot, name), 'utf8');
}

function loadProfile() {
  return JSON.parse(fs.readFileSync(profilePath, 'utf8'));
}

function loadMatcherHarness() {
  const context = {
    console,
    setTimeout,
    clearTimeout
  };
  context.globalThis = context;
  context.window = context;

  vm.runInNewContext(fs.readFileSync(extractorPath, 'utf8'), context);
  vm.runInNewContext(fs.readFileSync(matcherPath, 'utf8'), context);

  return {
    JDExtractor: context.JDExtractor,
    JDMatcher: context.JDMatcher
  };
}

const profile = loadProfile();
const harness = loadMatcherHarness();
const recruiterEvidenceById = new Map((profile.recruiterEvidence || []).map((record) => [record.id, record]));

function analyze(text) {
  const normalized = harness.JDExtractor.normalize(text);
  const result = harness.JDMatcher.scoreJobDescription(normalized, profile);
  return { normalized, result };
}

function requirementByTerm(result, term) {
  return result.requirements.find((item) => item.term === term);
}

function listTerms(list) {
  return Array.from(list, (item) => item.term);
}

function normalizeTerm(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[()]/g, ' ')
    .replace(/[^a-z0-9+#./\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* whole words only: "Java" is not in "JavaScript" */
function mentions(text, words) {
  const wanted = normalizeTerm(words).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return wanted !== '' && new RegExp(`(^|[^a-z0-9])${wanted}([^a-z0-9]|$)`).test(normalizeTerm(text));
}

function recordNames(record, words) {
  return [record.claim]
    .concat(record.technologies || [], record.capabilities || [], record.scope || [])
    .some((value) => mentions(value, words));
}

/* What a record has to say to support a requirement: the skill's published name or one of its spellings.
   "Production delivery" is jd-matcher.js's own name for a group of phrases; the records use the phrases. */
function wordsFor(requirement) {
  if (requirement.yearsRequired !== null && !requirement.specificHandsOn) return ['years of professional experience'];
  const skills = profile.skills.filter((skill) => (requirement.specificHandsOn
    ? mentions(requirement.original, skill.name)
    : skill.name === requirement.term));
  return skills.flatMap((skill) => [skill.name].concat(skill.aliases || []))
    .concat(requirement.term === 'Production delivery' ? ['CI/CD', 'production deployments'] : requirement.term);
}

const fixtures = [
  {
    name: 'direct ASP.NET Core and C# evidence preserves the baseline score',
    text: `Required Skills:
- ASP.NET Core
- C#
- 5+ years of enterprise web application development
Preferred Skills:
- code reviews
`,
    expectedScore: 100,
    expectedLists: {
      strong: ['5+ years', 'ASP.NET Core', 'C#', 'Enterprise web application development', 'Application quality'],
      partial: [],
      gaps: [],
      unverified: []
    },
    requirementChecks: [
      {
        term: 'ASP.NET Core',
        id: 'req-core-technologies-asp-net-core',
        original: '- ASP.NET Core',
        strength: 'required',
        category: 'coreTechnologies',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.web-api-architecture']
      },
      {
        term: 'C#',
        id: 'req-core-technologies-c-sharp',
        original: 'C#',
        strength: 'required',
        category: 'coreTechnologies',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.web-api-architecture']
      },
      {
        term: '5+ years',
        id: 'req-professional-experience-5-plus-years',
        original: '- 5+ years of enterprise web application development',
        strength: 'required',
        category: 'professionalExperience',
        yearsRequired: 5,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.career-tenure']
      },
      {
        term: 'Application quality',
        id: 'req-professional-experience-application-quality',
        original: 'code reviews',
        strength: 'preferred',
        category: 'professionalExperience',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.application-quality']
      }
    ]
  },
  {
    name: 'Kubernetes stays unverified while Azure delivery evidence stays direct',
    text: `Required Skills:
- Kubernetes
- Azure
- Azure DevOps
- Bicep
Preferred Skills:
- CI/CD
`,
    expectedScore: 30,
    expectedLists: {
      strong: ['Azure', 'Azure DevOps', 'Bicep', 'Production delivery'],
      partial: [],
      gaps: [],
      unverified: ['Kubernetes']
    },
    requirementChecks: [
      {
        term: 'Kubernetes',
        id: 'req-core-technologies-kubernetes',
        original: 'Kubernetes',
        strength: 'required',
        category: 'coreTechnologies',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'unverified',
        evidenceType: 'unverified',
        evidenceRefs: []
      },
      {
        term: 'Azure',
        id: 'req-architecture-delivery-cloud-azure',
        original: '- Azure',
        strength: 'required',
        category: 'architectureDeliveryCloud',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.azure-delivery']
      },
      {
        term: 'Azure DevOps',
        id: 'req-architecture-delivery-cloud-azure-devops',
        original: 'Azure DevOps',
        strength: 'required',
        category: 'architectureDeliveryCloud',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.azure-delivery', 'professional.production-delivery']
      },
      {
        term: 'Production delivery',
        id: 'req-architecture-delivery-cloud-production-delivery',
        original: 'CI/CD',
        strength: 'preferred',
        category: 'architectureDeliveryCloud',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.azure-delivery', 'professional.production-delivery']
      }
    ]
  },
  {
    name: 'Laravel hands-on duration stays partial without changing the score',
    text: `Required Skills:
- Laravel
- 2 years of hands-on experience with Laravel
- 5+ years experience
`,
    expectedScore: 91,
    expectedLists: {
      strong: ['5+ years', 'Laravel'],
      partial: ['2 years of Laravel'],
      gaps: [],
      unverified: []
    },
    requirementChecks: [
      {
        term: 'Laravel',
        id: 'req-core-technologies-laravel',
        original: 'Laravel',
        strength: 'required',
        category: 'coreTechnologies',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.government-systems']
      },
      {
        term: '2 years of Laravel',
        id: 'req-professional-experience-2-years-of-laravel',
        original: '- 2 years of hands-on experience with Laravel',
        strength: 'required',
        category: 'professionalExperience',
        yearsRequired: 2,
        specificHandsOn: true,
        classification: 'partial',
        evidenceType: 'professional',
        evidenceRefs: ['professional.government-systems']
      }
    ]
  },
  {
    name: 'mobile fixtures keep academic OCR evidence distinct',
    text: `Required Skills:
- Android
- Tesseract OCR
`,
    expectedScore: 75,
    expectedLists: {
      strong: ['Android'],
      partial: ['Tesseract OCR'],
      gaps: [],
      unverified: []
    },
    requirementChecks: [
      {
        term: 'Android',
        id: 'req-mobile-android',
        original: 'Android',
        strength: 'required',
        category: 'mobile',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.mobile-delivery']
      },
      {
        term: 'Tesseract OCR',
        id: 'req-mobile-tesseract-ocr',
        original: 'Tesseract OCR',
        strength: 'required',
        category: 'mobile',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'partial',
        evidenceType: 'academic',
        evidenceRefs: []
      }
    ]
  },
  {
    name: 'user-provided Agile and AI context stays partial',
    text: `Required Skills:
- Agile
- AI tools
`,
    expectedScore: 50,
    expectedLists: {
      strong: [],
      partial: ['Agile', 'AI-assisted development'],
      gaps: [],
      unverified: []
    },
    requirementChecks: [
      {
        term: 'Agile',
        id: 'req-professional-experience-agile',
        original: 'Agile',
        strength: 'required',
        category: 'professionalExperience',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'partial',
        evidenceType: 'user-provided',
        evidenceRefs: ['user.agile-context']
      },
      {
        term: 'AI-assisted development',
        id: 'req-core-technologies-ai-assisted-development',
        original: 'AI tools',
        strength: 'required',
        category: 'coreTechnologies',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'partial',
        evidenceType: 'user-provided',
        evidenceRefs: ['user.agile-context']
      }
    ]
  },
  {
    name: 'administrative salary and location questions stay out of the deterministic score',
    text: `Employer Questions:
- Expected monthly basic salary
- Work location
- Which of the following statements best describes your right to work in Malaysia?
`,
    expectedScore: 0,
    expectedLists: {
      strong: [],
      partial: [],
      gaps: [],
      unverified: []
    },
    requirementChecks: []
  },
  {
    name: 'absent mobile requirements stay inactive',
    text: `Required Skills:
- ASP.NET Core
- Azure
- SQL databases
`,
    expectedScore: 100,
    expectedLists: {
      strong: ['ASP.NET Core', 'Azure', 'SQL databases'],
      partial: [],
      gaps: [],
      unverified: []
    },
    requirementChecks: [
      {
        term: 'SQL databases',
        id: 'req-core-technologies-sql-databases',
        original: 'SQL databases',
        strength: 'required',
        category: 'coreTechnologies',
        yearsRequired: null,
        specificHandsOn: false,
        classification: 'strong',
        evidenceType: 'professional',
        evidenceRefs: ['professional.database-design']
      }
    ],
    checkMobileInactive: true
  }
];

test('matcher exposes stable deterministic requirement metadata without changing the baseline score', () => {
  for (const fixture of fixtures) {
    const first = analyze(fixture.text);
    const second = analyze(fixture.text);

    assert.equal(first.result.score, fixture.expectedScore, `${fixture.name}: score should preserve the baseline`);
    assert.equal(first.result.deterministicScore, fixture.expectedScore, `${fixture.name}: deterministicScore should preserve the baseline`);
    assert.equal(first.result.score, first.result.deterministicScore, `${fixture.name}: score and deterministicScore should stay equal`);

    assert.deepEqual(listTerms(first.result.strongMatches), fixture.expectedLists.strong, `${fixture.name}: strong match terms should stay unchanged`);
    assert.deepEqual(listTerms(first.result.partialMatches), fixture.expectedLists.partial, `${fixture.name}: partial match terms should stay unchanged`);
    assert.deepEqual(listTerms(first.result.gaps), fixture.expectedLists.gaps, `${fixture.name}: gap terms should stay unchanged`);
    assert.deepEqual(listTerms(first.result.unverified), fixture.expectedLists.unverified, `${fixture.name}: unverified terms should stay unchanged`);

    assert.ok(Array.isArray(first.result.requirements), `${fixture.name}: requirements[] should be returned`);
    assert.deepEqual(
      first.result.requirements.map((item) => item.id),
      second.result.requirements.map((item) => item.id),
      `${fixture.name}: requirement ids should be stable across repeated runs`
    );

    for (const check of fixture.requirementChecks) {
      const requirement = requirementByTerm(first.result, check.term);
      assert.ok(requirement, `${fixture.name}: expected requirement ${check.term}`);
      assert.equal(requirement.id, check.id, `${fixture.name}: ${check.term} should keep a stable id`);
      assert.equal(requirement.original, check.original, `${fixture.name}: ${check.term} should keep its source text`);
      assert.equal(requirement.strength, check.strength, `${fixture.name}: ${check.term} should keep its requirement strength`);
      assert.equal(requirement.category, check.category, `${fixture.name}: ${check.term} should keep its category`);
      assert.equal(requirement.yearsRequired, check.yearsRequired, `${fixture.name}: ${check.term} should keep its duration metadata`);
      assert.equal(requirement.specificHandsOn, check.specificHandsOn, `${fixture.name}: ${check.term} should keep its hands-on metadata`);
      assert.equal(requirement.classification, check.classification, `${fixture.name}: ${check.term} should keep its classification`);
      assert.equal(requirement.evidenceType, check.evidenceType, `${fixture.name}: ${check.term} should keep its evidence type`);
      assert.deepEqual(
        Array.from(requirement.evidenceRefs).sort(),
        check.evidenceRefs.slice().sort(),
        `${fixture.name}: ${check.term} should keep its evidence refs`
      );
    }

    if (fixture.checkMobileInactive) {
      assert.equal(first.result.categories.mobile.active, false, `${fixture.name}: mobile should remain inactive`);
      assert.equal(
        first.result.requirements.some((item) => item.category === 'mobile'),
        false,
        `${fixture.name}: no mobile requirements should be emitted`
      );
    }
  }
});

test('matcher rejects recruiter evidence refs that are not actually published in the authoritative registry fields', () => {
  const postings = fixtures.map((fixture) => fixture.text)
    .concat([
      'jd-laravel-enterprise.txt',
      'jd-kubernetes-transfer.txt',
      'jd-mobile-framework-transfer.txt',
      'jd-prose-heavy-senior-fullstack.txt'
    ].map(loadTask6Fixture))
    .concat(`Requirements:\n${profile.skills.map((skill) => `- ${skill.name}`).join('\n')}\n`);
  const citedIds = new Set();

  for (const posting of postings) {
    for (const requirement of analyze(posting).result.requirements) {
      const words = wordsFor(requirement);
      for (const ref of requirement.evidenceRefs) {
        const record = recruiterEvidenceById.get(ref);
        assert.ok(record, `${requirement.term}: recruiter evidence ref ${ref} should exist in the profile registry`);
        assert.ok(
          words.some((word) => recordNames(record, word)),
          `${requirement.term}: ${ref} should name it (looked for ${words.join(', ')})`
        );
        citedIds.add(ref);
      }
    }
  }
  assert.ok(citedIds.size >= 10, `the postings should reach most of the registry, not only ${Array.from(citedIds).join(', ')}`);

  const enterprise = analyze(`Required Skills:
- Enterprise web application development
`).result;
  assert.deepEqual(
    Array.from(requirementByTerm(enterprise, 'Enterprise web application development').evidenceRefs),
    [],
    'Enterprise web application development should not cite a registry record that only publishes enterprise web applications as scope'
  );
});

/* 88 until 2026-12-26: its degree line, "Computer Science, Software Engineering, or Information Technology", counted
   as three requirements, two of them only partly met */
test('matcher reproduces the Laravel enterprise regression fixture at the 91-point baseline', () => {
  const result = analyze(loadTask6Fixture('jd-laravel-enterprise.txt')).result;
  const laravelDuration = requirementByTerm(result, '2 years of Laravel');
  const laravel = requirementByTerm(result, 'Laravel');

  assert.equal(result.score, 91, 'the exact Laravel enterprise regression fixture should stay at its baseline');
  assert.equal(result.deterministicScore, 91, 'the deterministic score should preserve the baseline');
  assert.equal(result.confidence.label, 'high', 'the calibrated Laravel fixture should keep high confidence');
  assert.deepEqual(listTerms(result.unverified), [], 'the Laravel enterprise fixture should not introduce unverified requirements');
  assert.deepEqual(
    listTerms(result.partialMatches),
    ['2 years of Laravel', 'Agile', 'AI-assisted development'],
    'the Laravel fixture should keep the approved partial boundaries'
  );
  assert.equal(laravel.classification, 'strong', 'Laravel should stay directly supported');
  assert.equal(laravelDuration.classification, 'partial', 'the named Laravel duration should stay partial when unpublished');
  assert.equal(laravelDuration.specificHandsOn, true, 'the duration requirement should remain tagged as specific hands-on evidence');
  assert.deepEqual(
    Array.from(laravelDuration.evidenceRefs),
    ['professional.government-systems'],
    'the Laravel duration should cite the record that publishes the Laravel work, and nothing else'
  );
  assert.equal(
    requirementByTerm(result, 'AI-assisted development').strength,
    'neutral',
    'the posting calls AI tools "preferred" in its requirements, so they must not count as required'
  );
});

test('matcher keeps Kubernetes unverified while preserving direct Azure delivery evidence in the transfer fixture', () => {
  const result = analyze(loadTask6Fixture('jd-kubernetes-transfer.txt')).result;
  const kubernetes = requirementByTerm(result, 'Kubernetes');
  const azureAppService = requirementByTerm(result, 'Azure App Service');
  const azureDevOps = requirementByTerm(result, 'Azure DevOps');
  const bicep = requirementByTerm(result, 'Bicep');

  assert.equal(result.score, 50, 'the Kubernetes transfer fixture should keep its deterministic baseline');
  assert.deepEqual(listTerms(result.unverified), ['Kubernetes'], 'named Kubernetes should stay unverified in the deterministic baseline');
  assert.equal(kubernetes.classification, 'unverified', 'Kubernetes should stay unverified before reasoning');
  assert.deepEqual(Array.from(kubernetes.evidenceRefs), [], 'Kubernetes should not cite direct evidence refs');
  assert.equal(azureAppService.classification, 'strong');
  assert.deepEqual(Array.from(azureAppService.evidenceRefs), ['professional.azure-delivery']);
  assert.equal(azureDevOps.classification, 'strong');
  assert.deepEqual(
    Array.from(azureDevOps.evidenceRefs).sort(),
    ['professional.azure-delivery', 'professional.production-delivery'],
    'Azure DevOps should retain both Azure and production-delivery provenance'
  );
  assert.equal(bicep.classification, 'strong');
  assert.deepEqual(Array.from(bicep.evidenceRefs), ['professional.azure-delivery']);
});

test('matcher keeps the mobile framework transfer fixture honest about the unproven named framework', () => {
  const result = analyze(loadTask6Fixture('jd-mobile-framework-transfer.txt')).result;
  const xamarin = requirementByTerm(result, 'Xamarin');
  const crossPlatform = requirementByTerm(result, 'Cross-platform mobile development');
  const android = requirementByTerm(result, 'Android');
  const ios = requirementByTerm(result, 'iOS');
  const storeReleases = requirementByTerm(result, 'App store releases');

  assert.equal(result.score, 9, 'the mobile framework transfer fixture should preserve its low deterministic baseline');
  assert.deepEqual(
    listTerms(result.unverified),
    ['Cross-platform mobile development', 'Xamarin'],
    'the unproven framework should stay unverified before reasoning'
  );
  assert.equal(storeReleases.classification, 'strong', 'store releases are published, so that line is proven');
  assert.deepEqual(Array.from(storeReleases.evidenceRefs), ['professional.mobile-delivery']);
  assert.equal(xamarin.classification, 'unverified', 'the named framework must not become a deterministic direct match');
  assert.deepEqual(Array.from(xamarin.evidenceRefs), [], 'the unproven framework must not cite unsupported evidence refs');
  assert.equal(crossPlatform.classification, 'unverified', 'cross-platform delivery should need reasoning rather than deterministic inflation');
  assert.equal(android.classification, 'strong');
  assert.deepEqual(Array.from(android.evidenceRefs), ['professional.mobile-delivery']);
  assert.equal(ios.classification, 'strong');
  assert.deepEqual(Array.from(ios.evidenceRefs), ['professional.mobile-delivery']);
});

/* how postings write a duration: the wording, the requirement it becomes, and the least it asks for */
const WRITTEN_DURATIONS = [
  ['5 years', '5 years', 5],
  ['5+ years', '5+ years', 5],
  ['(5+) years', '5+ years', 5],
  ['5 plus years', '5+ years', 5],
  ['5 (five) years', '5 years', 5],
  ['five (5) years', '5 years', 5],
  ['5 yrs', '5 years', 5],
  ['5+ yrs', '5+ years', 5],
  ['3-5 years', '3 years', 3],
  ['3 \u2013 5 years', '3 years', 3],
  ['3 to 5 yrs', '3 years', 3],
  ['5 tahun', '5 years', 5],
  ['3 hingga 5 tahun', '3 years', 3],
  ['1 year', '1 year', 1],
  ['One (1) year', '1 year', 1],
  ['Two to three years', '2 years', 2],
  ['between 3 and 5 years', '3 years', 3],
  ['3 or more years', '3+ years', 3],
  ['2.5 years', '2.5 years', 2.5],
  ['sekurang-kurangnya dua tahun', '2 years', 2],
  ['antara 3 dan 5 tahun', '3 years', 3]
];

function durationsIn(result) {
  return Array.from(result.requirements)
    .filter((item) => item.yearsRequired !== null)
    .map((item) => [item.term, item.yearsRequired]);
}

test('a duration is read however the posting writes it, by the extractor and the matcher alike', () => {
  for (const [written, term, years] of WRITTEN_DURATIONS) {
    const { normalized, result } = analyze(`Requirements:\n- ${written} of experience in web development\n`);
    assert.deepEqual(
      listTerms(normalized.terms).filter((name) => /year/.test(name)),
      [term],
      `the extractor should read "${written}" as ${term}`
    );
    assert.deepEqual(durationsIn(result), [[term, years]], `the matcher should read "${written}" as ${term}, once`);
    assert.deepEqual(
      Array.from(requirementByTerm(result, term).evidenceRefs),
      ['professional.career-tenure'],
      `"${written}" should cite the published career history`
    );
  }
});

test("an employer's own age is not asked of the candidate, and more years than the profile has is a gap", () => {
  const published = Number(recruiterEvidenceById.get('professional.career-tenure').claim.match(/more than (\d+) years/)[1]);
  const { result } = analyze(`We are a bank with over 60 years behind us.
For 25 years our own engineers have built its core systems.

Requirements:
- 3-5 yrs of experience in web development
- ${published} years of experience in software
- ${published + 1} years of experience in banking
`);

  assert.equal(result.documentedYears, published, 'the years the report counts are the years the career record publishes');
  assert.deepEqual(
    durationsIn(result),
    [['3 years', 3], [`${published} years`, published], [`${published + 1} years of banking`, published + 1]],
    'the 60 and the 25 years belong to the employer'
  );
  assert.equal(requirementByTerm(result, `${published} years`).classification, 'strong');
  assert.equal(requirementByTerm(result, `${published + 1} years of banking`).classification, 'gap');
  assert.deepEqual(Array.from(requirementByTerm(result, `${published + 1} years of banking`).evidenceRefs), []);
});

test('what most .NET postings ask for is read by name, with the project that shows it', () => {
  const { result } = analyze(`Requirements:
- ASP.NET MVC and Web Forms
- LINQ, T-SQL and stored procedures
- jQuery, AJAX and Bootstrap
- Crystal Reports, RDLC or SSRS
`);
  assert.deepEqual(
    Array.from(result.requirements, (item) => [item.term, item.classification, item.evidence[0] || '']),
    [
      ['ASP.NET MVC', 'strong', 'RetailAIM Plus'],
      ['ASP.NET Web Forms', 'strong', 'RetailAIM BackOffice & QuickView'],
      ['LINQ', 'strong', 'RetailAIM Plus'],
      ['Stored procedures', 'strong', 'RetailAIM BackOffice & QuickView'],
      ['jQuery', 'strong', 'RetailAIM Plus'],
      ['Bootstrap', 'strong', 'RetailAIM Plus'],
      ['Crystal Reports', 'strong', 'ClinicPlus'],
      ['RDLC reports', 'strong', 'RetailAIM BackOffice & QuickView'],
      ['SSRS', 'unverified', '']
    ],
    'RDLC is not SSRS'
  );
});

test("the posting's words read as a line of the report", () => {
  const { result } = analyze('Requirements:\n- work with business users\n- payment gateways\n- troubleshooting\n- k8s\n- html\n');
  assert.deepEqual(
    Array.from(result.requirements, (item) => item.said || item.term),
    ['Work with business users', 'Payment gateways', 'Troubleshooting', 'k8s', 'HTML and CSS']
  );
});

const verdicts = (posting) => Array.from(analyze(`Requirements:\n- ${posting}\n`).result.requirements, (item) => `${item.said || item.term}: ${item.classification}`);

test('years are proven by his career only when they are years of his own trade', () => {
  for (const [line, first] of [
    ['5 years in software development', '5 years: strong'],
    ['5+ years building APIs', '5+ years: strong'],
    ['7 years of software engineering in C#, Java or Go', '7 years: strong'],
    ['Sekurang-kurangnya 5 tahun pengalaman dalam pembangunan perisian', '5 years: strong'],
    ['Minimum 5 years of relevant working experience', '5 years: strong'],
    ['8 years of Python development', '8 years of Python: partial'],
    ['Minimum 5 years experience with React', '5 years of React: partial'],
    ['At least 5 years of nursing experience', '5 years of nursing: unverified'],
    ['Nursing experience: 3 years', '3 years of Nursing: unverified'],
    ['At least 3 years of experience in ICU or CCU', '3 years of ICU or CCU: unverified'],
    ['5 years in business development', '5 years of business development: unverified'],
    ['3 years in a managerial role', '3 years of managerial role: unverified'],
    ['3 years of hands-on experience with Kubernetes', '3 years of Kubernetes: unverified']
  ]) assert.equal(verdicts(line)[0], first, line);
  assert.deepEqual(verdicts('React (5 years)'), ['React: strong', '5 years of React: partial']);
  assert.deepEqual(verdicts("Bachelor's degree with 3 years of working experience"), ["Bachelor's degree: strong", '3 years: strong']);
});

test('an everyday word is not taken for the technology of the same name', () => {
  for (const line of ['Able to react quickly to production incidents', 'Able to write SOAP notes and patient charts', 'Experience with ARM processors',
    'Soldering and drug testing', 'Bootstrap a new team', 'Able to express your ideas clearly', 'Swift response to queries', 'Go live support']) {
    assert.deepEqual(verdicts(line), [`${line}: unverified`]);
  }
  assert.ok(verdicts('Knowledge of SWIFT messaging, ISO 20022').every((verdict) => /unverified/.test(verdict)));
  assert.deepEqual(verdicts('Swift, SOAP and Bootstrap'), ['Swift: strong', 'SOAP APIs: strong', 'Bootstrap: strong']);
});

test('what the posting says it does not need is neither met nor missing', () => {
  assert.deepEqual(verdicts('Experience with C# (no React experience needed)'), ['C#: strong']);
  assert.deepEqual(verdicts('Familiar with .NET, not VB.NET'), ['ASP.NET Core: strong']);
  assert.deepEqual(verdicts('No React Native experience is needed either'), []);
  assert.deepEqual(verdicts('Not only C# but also TypeScript'), ['C#: strong', 'TypeScript: strong']);
});

test('a degree in another field is close, however the line ends', () => {
  for (const line of ['Degree in Nursing or related field', 'Degree in Civil Engineering or equivalent', "Bachelor's Degree in Accounting, Finance or related field"]) {
    assert.deepEqual(verdicts(line), [`${line}: partial`]);
  }
  for (const line of ["Bachelor's degree or higher in a related field", 'Degree in Computer Science or related field']) {
    assert.deepEqual(verdicts(line), [`${line}: strong`]);
  }
});

test('no requirement vanishes beside a known skill, in a long line or behind a private-sounding word', () => {
  assert.deepEqual(verdicts('Experience in Go and Python'), ['Golang: unverified', 'Python: strong']);
  assert.deepEqual(verdicts('CI/CD using Fastlane or Codemagic'), ['CI/CD: strong', 'Fastlane: unverified', 'Codemagic: unverified']);
  for (const line of ['Experience with medical device software', 'Knowledge of leave management and payroll systems', 'Digital signatures and HSM']) {
    assert.deepEqual(verdicts(line), [`${line}: unverified`]);
  }
  assert.match(verdicts('Proven ability to translate Bank Negara reporting obligations into submissions and to coordinate penetration tests with external parties every quarter')[0],
    /^Proven ability to translate .*\u2026: unverified$/);
});

test('pay, leave, contract length, contact lines and the footer of a job site are no requirements', () => {
  for (const line of ['Gaji: RM4,500 - RM6,000', 'RM8,000 - RM11,000', '14 days annual leave and medical coverage', 'Taraf Jawatan : Kontrak 2 tahun',
    'Contract duration: 2 years', '12 months contract, renewable up to 3 years', 'Interested? Call Puan Siti 012-3456789, No 12 Jalan Mawar 3, 43000 Kajang',
    'Send your CV to jobs@company.example']) assert.deepEqual(verdicts(line), [], line);
  const { result } = analyze('Requirements\nC#\nSQL Server\nReact\nShow more\nSeniority level\nMid-Senior level\nEmployment type\nFull-time\nJob function\nEngineering\nIndustries\nSoftware Development\nReferrals increase your chances');
  assert.deepEqual(listTerms(result.requirements), ['C#', 'SQL Server', 'React']);
  assert.equal(result.score, 100);
});

test('one "preferred" does not make its whole line optional when the rest is required', () => {
  for (const line of ['C# required, Kubernetes preferred', 'C# (must have), Kubernetes (nice to have)']) {
    const { result } = analyze(`Requirements:\n- ${line}\n`);
    assert.deepEqual(Array.from(result.requirements, (item) => [item.term, item.strength]), [['C#', 'required'], ['Kubernetes', 'preferred']], line);
  }
});

test('the headings of Malaysian postings that the table used to miss are read', () => {
  assert.deepEqual(
    listTerms(analyze('Syarat Lantikan:\nIjazah Sarjana Muda Sains Komputer\nMemiliki lesen memandu\nC#').result.requirements),
    ['Ijazah Sarjana Muda Sains Komputer', 'Memiliki lesen memandu', 'C#']
  );
  assert.equal(requirementByTerm(analyze('What you need to have\nC#\nWhat would be great to have\nFlutter').result, 'Flutter').strength, 'preferred');
});

test('the length of a contract is not a requirement', () => {
  for (const line of ['1 year contract', '2 years contract, renewable', '12 months contract', 'Kontrak 2 tahun kontrak']) {
    assert.deepEqual(listTerms(analyze(`Requirements:\n- C#\n- ${line}\n`).result.requirements), ['C#'], line);
  }
});

test('a degree line is one requirement, however many fields it lists', () => {
  for (const [line, terms] of [
    ['Degree in Computer Science, Information Technology or equivalent', ['Degree in Computer Science, Information Technology or equivalent']],
    ["Bachelor's Degree in Computer Science, Software Engineering, or a related field", ["Bachelor's Degree in Computer Science, Software Engineering, or a related field"]],
    ['Ijazah Sarjana Muda Sains Komputer, Teknologi Maklumat atau setara', ['Ijazah Sarjana Muda Sains Komputer, Teknologi Maklumat atau setara']],
    ['Degree in Computer Science, C#, React', ['Degree in Computer Science', 'C#', 'React']],
    ['Diploma or Degree in Computer Science, Software Engineering, 3 years of experience', ['Diploma or Degree in Computer Science, Software Engineering', '3 years']]
  ]) {
    const { result } = analyze(`Requirements:\n- ${line}\n`);
    assert.deepEqual(listTerms(result.requirements), terms, line);
    assert.equal(result.requirements[0].classification, 'strong', line);
  }
});

test('a choice of levels asks for the lower one, and a degree in another field is close but not the same', () => {
  for (const [line, classification] of [
    ["Bachelor's or Master's degree in Computer Science", 'strong'],
    ['Diploma/Degree in IT', 'strong'],
    ["Bachelor's degree or higher in a related field", 'strong'],
    ["Bachelor's degree", 'strong'],
    ["Master's degree in Data Science", 'gap'],
    ['Degree in Accounting', 'partial'],
    ['Diploma in Business Administration', 'partial']
  ]) {
    const { result } = analyze(`Requirements:\n- ${line}\n`);
    assert.equal(result.requirements.length, 1, line);
    assert.equal(result.requirements[0].classification, classification, line);
  }
});

test('a service that is only sold by the same company is not taken for the one he has used', () => {
  const { result } = analyze('Requirements:\n- Azure Functions\n- Cosmos DB\n- Azure App Service\n');
  assert.deepEqual(
    Array.from(result.requirements, (item) => [item.term, item.classification]),
    [['Azure Functions', 'unverified'], ['Cosmos DB', 'unverified'], ['Azure App Service', 'strong']]
  );
});

test('a line that calls itself optional is preferred, even under a Requirements heading', () => {
  for (const line of [
    'Kubernetes is a plus',
    'Kubernetes is a big plus',
    'Kubernetes is an added advantage',
    'Kubernetes would be an advantage',
    'Exposure to Kubernetes as a bonus',
    'Kubernetes (nice to have)',
    'Kubernetes - good to have',
    'Kubernetes preferred',
    'Kubernetes is desirable',
    'Kubernetes (optional)'
  ]) {
    const { result } = analyze(`Requirements:\n- C#\n- ${line}\n`);
    assert.equal(requirementByTerm(result, 'Kubernetes').strength, 'preferred', line);
    assert.equal(requirementByTerm(result, 'C#').strength, 'required', `${line}: the line above it stays required`);
  }

  const { result } = analyze(`Requirements:
- 2 years with Flutter is a plus
- Retail experience is an advantage
`);
  assert.deepEqual(
    Array.from(result.requirements, (item) => [item.term, item.strength]),
    [['2 years of Flutter', 'preferred'], ['Flutter', 'preferred'], ['Retail experience is an advantage', 'preferred']],
    'durations and free lines follow the same rule as named skills'
  );
});

test('a missing optional skill costs less than a missing required one', () => {
  const required = analyze('Requirements:\n- C#\n- Kubernetes\n').result.score;
  const optional = analyze('Requirements:\n- C#\n- Kubernetes is a plus\n').result.score;
  assert.ok(optional > required, `optional ${optional}, required ${required}`);
});

test('every other common way of calling a line optional is read too', () => {
  for (const line of [
    'Kubernetes will be a plus',
    'Kubernetes will be an added advantage',
    'Kubernetes (a plus)',
    'Kubernetes is considered a plus',
    'Kubernetes is advantageous'
  ]) {
    const { result } = analyze(`Requirements:\n- ${line}\n`);
    assert.equal(requirementByTerm(result, 'Kubernetes').strength, 'preferred', line);
  }
});

test('words that only mark a line as optional are not a requirement of their own', () => {
  for (const words of ['nice to have', 'good to have', 'preferred', 'optional']) {
    const { result } = analyze(`Requirements:\n- Kubernetes, ${words}\n`);
    assert.deepEqual(listTerms(result.requirements), ['Kubernetes'], words);
  }
});

test('technologies the profile does not have are reported by name, never proven', () => {
  const { result } = analyze(`Requirements:
- Experience with Kubernetes, Kafka and Terraform
- Hands-on work in Docker and AWS
- C#
`);
  const missing = ['Kubernetes', 'Kafka', 'Terraform', 'Docker', 'AWS'];

  assert.deepEqual(listTerms(result.unverified).sort(), missing.slice().sort());
  for (const name of missing) {
    const requirement = requirementByTerm(result, name);
    assert.equal(requirement.classification, 'unverified', name);
    assert.equal(requirement.named, true, `${name} is a skill, not a free line`);
    assert.deepEqual(Array.from(requirement.evidence), [], name);
    assert.deepEqual(Array.from(requirement.evidenceRefs), [], name);
  }
});

test('a longer name is not also counted as the shorter one inside it', () => {
  const { result } = analyze('Requirements:\nReact Native\nAzure DevOps\n');
  assert.deepEqual(listTerms(result.requirements), ['React Native', 'Azure DevOps']);
});

test('a longer name in a bulleted line is not also counted as the shorter one inside it', () => {
  const { result } = analyze('Requirements:\n- React Native\n- Azure DevOps\n');
  assert.deepEqual(listTerms(result.requirements), ['React Native', 'Azure DevOps']);
});

test('a skill that joins the profile is proven from then on, whatever the list of missing technologies says', () => {
  const posting = harness.JDExtractor.normalize('Requirements:\n- Docker\n- Kubernetes\n');
  const updated = JSON.parse(JSON.stringify(profile));
  updated.skills.push({ name: 'Docker', aliases: [], evidence: ['RetailAIM Plus'], evidenceType: 'professional' });

  assert.equal(requirementByTerm(harness.JDMatcher.scoreJobDescription(posting, profile), 'Docker').classification, 'unverified');
  const result = harness.JDMatcher.scoreJobDescription(posting, updated);
  assert.equal(requirementByTerm(result, 'Docker').classification, 'strong');
  assert.equal(requirementByTerm(result, 'Kubernetes').classification, 'unverified');
});

test('every published skill is found by its own name and shown with its proof', () => {
  const { result } = analyze(`Requirements:\n${profile.skills.map((skill) => `- ${skill.name}`).join('\n')}\n`);
  for (const skill of profile.skills) {
    const requirement = requirementByTerm(result, skill.name);
    assert.ok(requirement, `${skill.name} should be found in a posting that names it`);
    assert.match(requirement.classification, /^(?:strong|partial)$/, skill.name);
    assert.notEqual(requirement.evidence.length, 0, `${skill.name} should say where he used it`);
  }
});

test('REST, EKS and AKS count only in capitals', () => {
  const words = analyze(`Requirements:
- Support the rest of the team
- Terbuka kepada eks pegawai bank
`).result;
  assert.equal(requirementByTerm(words, 'REST APIs'), undefined, '"the rest of the team" is not REST');
  assert.equal(requirementByTerm(words, 'Kubernetes'), undefined, '"eks pegawai" is a former officer');

  const names = analyze(`Requirements:
- REST services
- EKS or AKS
`).result;
  assert.equal(requirementByTerm(names, 'REST APIs').classification, 'strong');
  assert.equal(requirementByTerm(names, 'Kubernetes').classification, 'unverified');
});

test("requirements follow the posting's order: named skills, years and free lines together", () => {
  const { result } = analyze(`Responsibilities:
- Own our Kubernetes clusters

Requirements:
- Experience with trade promotion systems
- Docker and C#
- 5+ years of experience
- Comfort with on-call work
- Azure, SQL Server and React

Nice to have:
- Kafka
`);
  assert.deepEqual(listTerms(result.requirements), [
    'Kubernetes',
    'Experience with trade promotion systems',
    'Docker',
    'C#',
    '5+ years',
    'Comfort with on-call work',
    'Azure',
    'SQL Server',
    'React',
    'Kafka'
  ]);
});

test('a line with a list in brackets keeps its place in the order', () => {
  const { result } = analyze(`Requirements:
- AWS (S3, Glue)
- Terraform
- Docker
`);
  const named = listTerms(result.requirements).filter((term) => ['AWS', 'Terraform', 'Docker'].includes(term));
  assert.deepEqual(named, ['AWS', 'Terraform', 'Docker']);
});

test('a short name is placed at its own line, not at an earlier word that contains it', () => {
  const { result } = analyze(`Requirements:
- JavaScript
- Docker
- Java
`);
  assert.deepEqual(listTerms(result.requirements), ['JavaScript', 'Docker', 'Java']);
});

test('what an employer says about itself is left out, and an unknown heading after it is read', () => {
  const { result } = analyze(`About us:
We run Kubernetes and have grown for 8 years.

The person we want:
- C#
- 5+ years of experience

What we offer:
- Training for AWS certifications
`);
  assert.deepEqual(listTerms(result.requirements), ['C#', '5+ years']);
});

test('degree levels are read in English and in Malay', () => {
  for (const [line, classification] of [
    ['Diploma in Information Technology', 'strong'],
    ["Bachelor's Degree in Computer Science", 'strong'],
    ["Master's Degree in Computer Science", 'gap'],
    ['PhD in Computer Science', 'gap'],
    ['Diploma Teknologi Maklumat', 'strong'],
    ['Ijazah Sarjana Muda Sains Komputer', 'strong'],
    ['Ijazah Sarjana Sains Komputer', 'gap'],
    ['Doktor Falsafah Sains Komputer', 'gap']
  ]) {
    const { result } = analyze(`Requirements:\n- ${line}\n`);
    assert.equal(result.requirements.length, 1, line);
    assert.equal(result.requirements[0].classification, classification, line);
    assert.equal(result.requirements[0].evidenceType, 'academic', line);
  }
});

test("a requirement keeps the posting's own word for it, and says whether it names a skill", () => {
  const { result } = analyze(`Requirements:
- CI/CD
- k8s
- C#
- 5+ years of experience
- Experience with trade promotion systems
`);
  assert.deepEqual(
    Array.from(result.requirements, (item) => [item.term, item.said, item.named]),
    [
      ['Production delivery', 'CI/CD', true],
      ['Kubernetes', 'k8s', true],
      ['C#', '', true],
      ['5+ years', '', true],
      ['Experience with trade promotion systems', '', false]
    ]
  );
});

test("evidence is looked up by the skill's own name, and by its other spellings only when that finds nothing", () => {
  assert.deepEqual(
    Array.from(requirementByTerm(analyze('Requirements:\n- ASP.NET Core\n').result, 'ASP.NET Core').evidenceRefs),
    ['professional.web-api-architecture'],
    'the government systems were built in ASP.NET, which is only another spelling of this skill'
  );

  const record = (id, fields) => ({
    id: `professional.${id}`, evidenceType: 'professional', claim: id, technologies: [], capabilities: [], scope: [], ...fields
  });
  const refsWith = (recruiterEvidence) => {
    const custom = {
      ...profile,
      skills: [{ name: 'Laravel', aliases: ['Lumen'], evidence: ['A project'], evidenceType: 'professional' }],
      recruiterEvidence
    };
    const result = harness.JDMatcher.scoreJobDescription(harness.JDExtractor.normalize('Requirements:\n- Laravel\n'), custom);
    return Array.from(requirementByTerm(result, 'Laravel').evidenceRefs);
  };
  const ownName = record('own-name', { technologies: ['Laravel'] });
  const asCapability = record('capability', { capabilities: ['laravel'] });
  const otherSpelling = record('other-spelling', { technologies: ['Lumen'] });
  const scopeOnly = record('scope-only', { scope: ['Laravel'] });

  assert.deepEqual(refsWith([otherSpelling, ownName, asCapability]), ['professional.own-name', 'professional.capability']);
  assert.deepEqual(refsWith([otherSpelling, scopeOnly]), ['professional.other-spelling']);
  assert.deepEqual(refsWith([scopeOnly]), [], 'scope says where the work was, not what it proves');
  assert.deepEqual(
    refsWith(['a', 'b', 'c', 'd', 'e'].map((id) => record(id, { technologies: ['Laravel'] }))),
    ['professional.a', 'professional.b', 'professional.c', 'professional.d'],
    'the Worker refuses a requirement that cites more than four records'
  );
});
