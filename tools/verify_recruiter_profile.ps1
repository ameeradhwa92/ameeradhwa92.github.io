Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$profilePath = Join-Path $repoRoot 'assets/data/aimeer-profile.json'
$kbPath = Join-Path $repoRoot 'assets/data/aimeer-kb.txt'
$specPath = Join-Path $repoRoot 'docs/superpowers/specs/2026-07-24-portfolio-site-design.md'
$indexPath = Join-Path $repoRoot 'index.html'
$i18nPath = Join-Path $repoRoot 'assets/js/i18n.js'
$chatbotPath = Join-Path $repoRoot 'assets/js/chatbot.js'
$resumeSourcePath = Join-Path $repoRoot 'docs/resume-source/resume.html'

function Assert-True {
  param(
    [bool]$Condition,
    [string]$Message
  )

  if (-not $Condition) {
    throw $Message
  }
}

function Assert-Contains {
  param(
    [string]$Content,
    [string]$Needle,
    [string]$Label
  )

  Assert-True ($Content.Contains($Needle)) "$Label is missing: $Needle"
}

function Normalize-List {
  param(
    [object[]]$Values
  )

  return @($Values | ForEach-Object { "$_".Trim().ToLowerInvariant() } | Sort-Object -Unique)
}

function Assert-SetEqual {
  param(
    [object[]]$Actual,
    [object[]]$Expected,
    [string]$Label
  )

  $actualNorm = Normalize-List $Actual
  $expectedNorm = Normalize-List $Expected
  $actualJoined = $actualNorm -join '|'
  $expectedJoined = $expectedNorm -join '|'
  Assert-True ($actualJoined -eq $expectedJoined) "$Label mismatch. Actual=[$actualJoined] Expected=[$expectedJoined]"
}

Assert-True (Test-Path $profilePath) "Missing recruiter profile registry: $profilePath"
Assert-True (Test-Path $kbPath) "Missing KB file: $kbPath"
Assert-True (Test-Path $specPath) "Missing design registry file: $specPath"

$profileRaw = Get-Content -Raw $profilePath
$profile = $profileRaw | ConvertFrom-Json
$kb = Get-Content -Raw $kbPath
$spec = Get-Content -Raw $specPath
$index = Get-Content -Raw $indexPath
$i18n = Get-Content -Raw $i18nPath
$chatbot = Get-Content -Raw $chatbotPath
$resumeSource = Get-Content -Raw $resumeSourcePath

Assert-True ($profile.profileVersion -eq '2026-12-27') 'Unexpected profileVersion.'
Assert-True ($profile.noticePeriod.valueMonths -eq 3) 'Expected a three-month notice period.'
Assert-True ($profile.noticePeriod.text -eq 'Stated contractual notice period: three months after confirmation.') 'Unexpected notice-period text.'

$currentRole = @($profile.roles | Where-Object title -eq 'Full Stack Web Specialist' | Select-Object -First 1)[0]
$previousRole = @($profile.roles | Where-Object title -eq 'Web Application Developer' | Select-Object -First 1)[0]

Assert-True ($null -ne $currentRole) 'Missing Full Stack Web Specialist role.'
Assert-True ($null -ne $previousRole) 'Missing Web Application Developer role.'
Assert-True ($currentRole.from -eq '2025-08-01') 'Current-role effective date must be 2025-08-01.'
Assert-True ($previousRole.from -eq '2023-08-14') 'Previous-role start date must be 2023-08-14.'
Assert-True ($previousRole.to -eq '2025-07-31') 'Previous-role end date must be 2025-07-31.'
Assert-True ($currentRole.PSObject.Properties.Name -contains 'sourceDistinction') 'Current role must preserve source distinction.'
Assert-True ($currentRole.sourceDistinction.PSObject.Properties.Name -contains 'letterConfirmedFacts') 'Missing letter-confirmed fact list.'
Assert-True ($profile.PSObject.Properties.Name -contains 'verifiedTenure') 'Missing source-backed verifiedTenure field.'
Assert-True ([double]$profile.verifiedTenure.minimumYears -eq 12) 'Verified tenure must establish at least 12 years.'
Assert-True (@($profile.verifiedTenure.intervals).Count -ge 4) 'Verified tenure must include the public career intervals.'
Assert-True ($profile.verifiedTenure.evidenceType -eq 'public-career-history') 'Verified tenure must identify public career history as its source.'

$requiredLetterFacts = @(
  'Full Stack Web Specialist effective 2025-08-01.',
  'The redesignation letter confirms the organizational-structure change.'
)

Assert-SetEqual $currentRole.sourceDistinction.letterConfirmedFacts $requiredLetterFacts 'Current-role letter-confirmed facts'

$roleDateParity = @(
  @{ Content = $index; Needle = 'data-i18n="job.retailaim.r">Full Stack Web Specialist since August 2025. Web Application Developer from August 2023.</p>'; Label = 'English job history' },
  @{ Content = $i18n; Needle = '"job.retailaim.r": "Pakar Web Tindanan Penuh sejak Ogos 2025. Pembangun Aplikasi Web dari Ogos 2023."'; Label = 'Bahasa Malaysia job history' },
  @{ Content = $index; Needle = 'data-i18n="rail.retailaim">since August 2023, Full Stack Web Specialist since August 2025</span>'; Label = 'English employer sign' },
  @{ Content = $i18n; Needle = '"rail.retailaim": "sejak Ogos 2023, Pakar Web Tindanan Penuh sejak Ogos 2025"'; Label = 'Bahasa Malaysia employer sign' },
  @{ Content = $chatbot; Needle = 'redesignated effective 1 Aug 2025'; Label = 'English instant chatbot answer' },
  @{ Content = $chatbot; Needle = 'ditukar penetapan jawatan berkuat kuasa 1 Ogos 2025'; Label = 'Bahasa Malaysia instant chatbot answer' },
  @{ Content = $resumeSource; Needle = '<span>Full Stack Web Specialist</span> <span>August 2025 to present</span>'; Label = 'Resume current role' },
  @{ Content = $resumeSource; Needle = '<span>Web Application Developer (as Always Marketing (M) Sdn. Bhd.)</span> <span>August 2023 to July 2025</span>'; Label = 'Resume previous role' }
)
foreach ($surface in $roleDateParity) {
  Assert-Contains $surface.Content $surface.Needle $surface.Label
}

foreach ($surface in @($index, $i18n, $chatbot, $resumeSource)) {
  Assert-True (-not [regex]::IsMatch($surface, '(?i)(promoted|specialist|pakar)[^\r\n<]{0,60}Jan(?:uary)? 2025')) 'A public role surface still associates the redesignation with Jan 2025.'
}

# Facts that stopped being true (2026-12-26). None of them may come back on a public surface.
$retiredClaims = @(
  '(?i)sole developer',
  '(?i)pembangun tunggal',
  '(?i)outstanding[- ]performance',
  '(?i)prestasi cemerlang',
  '(?i)14-step',
  '(?i)14 langkah',
  '(?i)href="https?://ecaf\.',
  '(?i)1,100\+? automated tests'
)
$publicSurfaces = @{ 'index.html' = $index; 'i18n.js' = $i18n; 'chatbot.js' = $chatbot; 'aimeer-kb.txt' = $kb; 'aimeer-profile.json' = $profileRaw; 'resume.html' = $resumeSource }
foreach ($name in $publicSurfaces.Keys) {
  foreach ($claim in $retiredClaims) {
    Assert-True (-not [regex]::IsMatch($publicSurfaces[$name], $claim)) "$name still carries a retired claim: $claim"
  }
}

$diploma = @($profile.education | Where-Object qualification -eq 'Diploma in Computer Science' | Select-Object -First 1)[0]
$degree = @($profile.education | Where-Object qualification -eq 'Bachelor of Information Technology (Hons.) Intelligent Systems Engineering' | Select-Object -First 1)[0]

Assert-True ($null -ne $diploma) 'Missing diploma education entry.'
Assert-True ($null -ne $degree) 'Missing degree education entry.'
Assert-True ([double]$diploma.cgpa -eq 3.03) 'Diploma CGPA must be 3.03.'
Assert-True ([double]$degree.cgpa -eq 2.79) 'Degree CGPA must be 2.79.'

$requiredPrivacyExclusions = @(
  'salary',
  'nric',
  'home address',
  'date of birth',
  'benefits',
  'leave',
  'medical',
  'signatures',
  'confidential contract language'
)

$profilePrivacy = @($profile.privacyExclusions)
Assert-SetEqual $profilePrivacy $requiredPrivacyExclusions 'Profile privacy exclusions'

$requiredFactSnippets = @(
  'Verified tenure: 12+ years of professional software delivery',
  'Full Stack Web Specialist effective 2025-08-01',
  'Web Application Developer from 2023-08-14 to 2025-07-31',
  'Stated contractual notice period: three months after confirmation.',
  'organizational-structure change',
  'CGPA 3.03',
  'CGPA 2.79',
  'Evidence label: professional',
  'Evidence label: academic',
  'Evidence label: user-provided context'
)

Assert-Contains $kb 'RECRUITER EVIDENCE REGISTRY' 'KB'
foreach ($snippet in $requiredFactSnippets) {
  Assert-Contains $kb $snippet 'KB'
}

foreach ($snippet in $requiredFactSnippets[1..6]) {
  Assert-Contains $spec $snippet 'Design registry'
}

$kbPrivacyLine = 'Privacy exclusions for recruiter matching: salary, nric, home address, date of birth, benefits, leave, medical, signatures, confidential contract language.'
$specPrivacyLine = 'Recruiter-facing privacy exclusions: salary, nric, home address, date of birth, benefits, leave, medical, signatures, confidential contract language.'
Assert-Contains $kb $kbPrivacyLine 'KB'
Assert-Contains $spec $specPrivacyLine 'Design registry'

$kbPrivacyValues = (($kbPrivacyLine -split ':', 2)[1] -split ',') | ForEach-Object { $_.Trim().TrimEnd('.') }
$specPrivacyValues = (($specPrivacyLine -split ':', 2)[1] -split ',') | ForEach-Object { $_.Trim().TrimEnd('.') }
Assert-SetEqual $kbPrivacyValues $requiredPrivacyExclusions 'KB privacy exclusions'
Assert-SetEqual $specPrivacyValues $requiredPrivacyExclusions 'Design registry privacy exclusions'

$mixedSkills = @(
  $profile.skills | Where-Object {
    $_.PSObject.Properties.Name -contains 'evidenceType' -and $_.evidenceType -eq 'mixed'
  }
)
Assert-True ($mixedSkills.Count -eq 0) "Skills must not use evidenceType 'mixed'."

foreach ($skill in @($profile.skills)) {
  if ($skill.PSObject.Properties.Name -contains 'evidenceRecords') {
    Assert-True (@($skill.evidenceRecords).Count -gt 0) "Skill '$($skill.name)' has empty evidenceRecords."
    foreach ($record in @($skill.evidenceRecords)) {
      Assert-True ($record.evidenceType -in @('professional', 'academic')) "Skill '$($skill.name)' has invalid evidenceType '$($record.evidenceType)'."
    }
  }
}

$kbPublicContent = $kb.Replace($kbPrivacyLine, '')

$forbiddenPatterns = @(
  '(?i)\b\d{6}-\d{2}-\d{4}\b',
  '(?i)\b(address|home address|date of birth|dob|benefits|leave entitlement|medical coverage|signature|signatures|confidential contract language)\b',
  '(?i)\bno\.\s*\d+\b',
  '(?i)\bjalan\b',
  '(?i)\blorong\b',
  '(?i)\btaman\b',
  '(?i)\brm\s*\d',
  '(?i)\bborn in\s+\d{4}\b',
  '(?i)\bsalary amount\b'
)

foreach ($pattern in $forbiddenPatterns) {
  Assert-True (-not [regex]::IsMatch($kbPublicContent, $pattern)) "Forbidden content found in KB matching pattern: $pattern"
}

Write-Host 'Recruiter profile verification passed.'
