Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$indexPath = Join-Path $repoRoot 'index.html'
$i18nPath = Join-Path $repoRoot 'assets/js/i18n.js'
$chatbotPath = Join-Path $repoRoot 'assets/js/chatbot.js'
$cssPath = Join-Path $repoRoot 'assets/css/style.css'

function Assert-True {
  param(
    [bool]$Condition,
    [string]$Message
  )

  if (-not $Condition) {
    throw $Message
  }
}

function Assert-Match {
  param(
    [string]$Content,
    [string]$Pattern,
    [string]$Message
  )

  Assert-True ([regex]::IsMatch($Content, $Pattern, [System.Text.RegularExpressions.RegexOptions]::Singleline)) $Message
}

function Assert-Contains {
  param(
    [string]$Content,
    [string]$Needle,
    [string]$Label
  )

  Assert-True ($Content.Contains($Needle)) "$Label is missing: $Needle"
}

Assert-True (Test-Path $indexPath) "Missing index.html: $indexPath"
Assert-True (Test-Path $i18nPath) "Missing i18n.js: $i18nPath"
Assert-True (Test-Path $chatbotPath) "Missing chatbot.js: $chatbotPath"
Assert-True (Test-Path $cssPath) "Missing style.css: $cssPath"

$index = Get-Content -Raw -Encoding UTF8 $indexPath
$i18n = Get-Content -Raw -Encoding UTF8 $i18nPath
$chatbot = Get-Content -Raw -Encoding UTF8 $chatbotPath
$css = Get-Content -Raw -Encoding UTF8 $cssPath

$stableIds = @(
  'chat-jd-toggle',
  'chat-jd-panel',
  'chat-jd-input',
  'chat-jd-file',
  'chat-jd-file-name',
  'chat-jd-analyze',
  'chat-jd-clear',
  'chat-jd-disclaimer',
  'chat-jd-status',
  'chat-jd-progress',
  'chat-jd-result'
)

foreach ($id in $stableIds) {
  Assert-Match $index "id=`"$id`"" "Missing recruiter UI control id '$id' in index.html."
}

# The matcher is a section of the page and not a part of the chat panel: a recruiter uses it
# without opening AIMeer, and closing the chat must not take the report away. Only the chip that
# leads there stands in the chat.
$matcher = [regex]::Match($index, '<section class="match" id="match" aria-labelledby="chat-jd-title">[\s\S]*?</section>').Value
$chatPanel = [regex]::Match($index, '<section class="chat-panel" id="chat-panel"[\s\S]*?</section>').Value
Assert-True ($matcher.Length -gt 0) 'The job matcher must be a section of the page: <section class="match" id="match" aria-labelledby="chat-jd-title">.'
Assert-Contains $matcher 'id="chat-jd-title"' 'The heading of the match section'
foreach ($id in ($stableIds | Where-Object { $_ -ne 'chat-jd-toggle' })) {
  Assert-Contains $matcher "id=`"$id`"" 'The match section'
}
Assert-Contains $chatPanel 'id="chat-jd-toggle"' 'The chat panel'

$requiredKeys = [regex]::Matches($index, 'data-i18n="(chat\.jd\.[^"]+)"') |
  ForEach-Object { $_.Groups[1].Value } |
  Sort-Object -Unique

Assert-True ($requiredKeys.Count -gt 0) 'No recruiter data-i18n keys were found in index.html.'
Assert-True ($requiredKeys -contains 'chat.jd.fileAction') 'Recruiter file action key chat.jd.fileAction is missing from index.html.'

foreach ($key in $requiredKeys) {
  Assert-Match $index "data-i18n=`"$([regex]::Escape($key))`"[^>]*>[^<]+" "English DOM source is missing data-i18n key '$key' with visible text."
  Assert-Match $i18n "`"$([regex]::Escape($key))`"\s*:\s*`"[^`"]+`"" "Bahasa Melayu translation is missing key '$key'."
}

$disclaimerEn = 'This is an estimated compatibility score based only on the job description and Ameer''s published profile. It is not an objective hiring decision, technical assessment, or guarantee of suitability.'
$disclaimerMs = 'Ini ialah skor keserasian anggaran yang berasaskan hanya pada huraian jawatan dan profil terbitan Ameer. Ia bukan keputusan pengambilan pekerja yang objektif, penilaian teknikal, atau jaminan kesesuaian.'

Assert-Contains $index $disclaimerEn 'English disclaimer'
Assert-Contains $i18n $disclaimerMs 'Bahasa Melayu disclaimer'
Assert-Match $index 'id="chat-jd-disclaimer"[\s\S]*?This is an estimated compatibility score based only on the job description and Ameer''s published profile\.' 'Recruiter disclaimer element must contain the exact English disclaimer text.'
Assert-Match $chatbot 'createJdNode\("p",\s*"chat-jd-result-disclaimer",\s*t\("jdDisclaimer"\)\)' 'chatbot.js must render the disclaimer again with every recruiter result.'
Assert-Match $chatbot 'jdDisclaimer:\s*"This is an estimated compatibility score based only on the job description and Ameer''s published profile\.' 'chatbot.js must keep the exact English disclaimer text for dynamic result rendering.'

# NOTE: this file is saved with a UTF-8 BOM on purpose. Windows PowerShell 5.1 reads a file
# without one in the ANSI codepage and mangles every character outside ASCII, so copy with a
# curly quote, a dash or an accent in it would be compared in a corrupted form and go red for
# the wrong reason. If you re-save this file, keep -Encoding UTF8 (or an editor that preserves
# the BOM).
$expectedChips = @(
  'What''s Ameer''s strongest experience?',
  'Walk me through his cloud &amp; Azure work',
  'Match a job description'
)

# The whole label, from tag to tag: nothing may stand before or after these words.
foreach ($chip in $expectedChips) {
  Assert-Contains $chatPanel ">$chip</button>" 'AIMeer suggestion chip'
}

Assert-Match $index '<button class="chat-jd-file-btn" id="chat-jd-file-trigger" type="button" aria-controls="chat-jd-file" data-i18n="chat\.jd\.fileAction">' 'Recruiter file chooser must be a focusable button that controls the hidden file input.'
Assert-Match $chatbot 'jdFileTrigger\.addEventListener\("click",\s*function \(\)\s*\{\s*jdFile\.click\(\);\s*\}\);' 'chatbot.js must wire the visible recruiter file button to the hidden file input.'

# Every script the page loads, in order. The cache-busting tag is left out, so bumping ?v= on a
# deploy does not break this: the load ORDER is what matters here, not the query.
$scriptOrder = @(
  'assets/js/i18n.js',
  'assets/js/main.js',
  'assets/js/jd-extractor.js',
  'assets/js/jd-matcher.js',
  'assets/js/jd-reasoning.js',
  'assets/js/chatbot.js',
  'assets/js/aimeer-local-core.js',
  'assets/vendor/gsap/gsap.min.js',
  'assets/js/shelf-core.js',
  'assets/js/pack-art.js',
  'assets/js/shop.js',
  'assets/js/demos.js',
  'assets/js/motion.js'
)
$scriptTags = @([regex]::Matches(($index -replace '<!--[\s\S]*?-->', ''), '<script\b[^>]*\bsrc="([^"?]+)[^"]*"[^>]*>'))
$loadedScripts = @($scriptTags | ForEach-Object { $_.Groups[1].Value })
Assert-True (($loadedScripts -join ', ') -ceq ($scriptOrder -join ', ')) "The scripts must load in this order: $($scriptOrder -join ', '); found: $($loadedScripts -join ', ')"
foreach ($tag in $scriptTags) {
  Assert-True ($tag.Value -match '\sdefer>$') "Every script must be deferred, or it runs before the page is there and out of order: $($tag.Value)"
}

# The cache-busting tag must be consistent across every versioned asset, or a
# deploy refreshes some files and serves others stale — the confusing half-updated
# state this mechanism exists to prevent.
# @() forces an array — under Set-StrictMode a scalar string has no .Count.
$versionTags = @([regex]::Matches($index, '(?:href|src)="assets/(?:css|js)/[^"]*\?v=([^"]+)"') |
  ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique)
$unversioned = @([regex]::Matches($index, '(?:href|src)="(assets/(?:css|js)/[^"?]+)"') |
  ForEach-Object { $_.Groups[1].Value })
Assert-True ($versionTags.Count -eq 1) "index.html must carry exactly one ?v= cache-busting tag value across its CSS and JS assets; found: $($versionTags -join ', ')"
Assert-True ($unversioned.Count -eq 0) "Every CSS and JS asset must carry the ?v= tag, or a deploy refreshes some files and serves others stale; un-versioned: $($unversioned -join ', ')"

# The bar is decorative and aria-hidden on purpose: chat-jd-status is already role="status"
# aria-live="polite", so a second live region would announce every phase twice.
Assert-Match $index 'id="chat-jd-progress"[^>]*aria-hidden="true"' 'The recruiter progress bar must stay aria-hidden so the existing status live region is the only announcer.'

# Project rule: prefers-reduced-motion disables animation. A progress bar that keeps sliding is
# exactly the kind of motion that rule exists to stop.
# Extract the blocks first, then test containment. A single regex cannot do this: the media block
# holds many rules, so any [^}] run stops at the first inner closing brace, and [\s\S]*? would
# happily match a .chat-jd-progress-bar rule sitting outside the block entirely.
$reducedMotionBlocks = @([regex]::Matches($css, '@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}'))
Assert-True ($reducedMotionBlocks.Count -gt 0) 'style.css must carry at least one prefers-reduced-motion block.'

$motionSelectors = @{
  '.chat-jd-progress-bar'             = 'the recruiter progress bar'
  '.chat-msg'                         = 'the chat bubble entrance'
  '.chat-typing i'                    = 'the typing dots'
  '.carton.opened :is(.label, .demo)' = 'the unfolding of a carton'
}
foreach ($selector in $motionSelectors.Keys) {
  # The whole selector, alone or in a list: ".chat-msg" must not be satisfied by a rule for
  # ".chat-msg-local.is-streaming::after", nor ".chat-typing i" by one for ".thinking .chat-typing i".
  $pattern = '(?:[{},]|\*/)\s*' + [regex]::Escape($selector) + '\s*(?:,[^{}]*)?\{[^}]*animation:\s*none'
  $disabled = $false
  foreach ($block in $reducedMotionBlocks) {
    if ($block.Value -match $pattern) { $disabled = $true }
  }
  Assert-True $disabled "The reduced-motion block must disable $($motionSelectors[$selector]) animation ($selector)."
}

# Smooth scrolling is motion too: a log that eases under prefers-reduced-motion still moves.
$scrollDisabled = $false
foreach ($block in $reducedMotionBlocks) {
  if ($block.Value -match '\.chat-log[^}]*scroll-behavior:\s*auto') { $scrollDisabled = $true }
}
Assert-True $scrollDisabled 'The reduced-motion block must set scroll-behavior: auto on .chat-log.'

Write-Host 'Recruiter UI verification passed.'
