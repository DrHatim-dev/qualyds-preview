[CmdletBinding()]
param(
  [switch]$Force,
  [switch]$DryRun,
  [ValidateRange(1, 5)]
  [int]$Concurrency = 3
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $repoRoot "content\agency-image-prompts.json"
$utf8 = New-Object System.Text.UTF8Encoding($false)
$config = [System.IO.File]::ReadAllText($configPath, $utf8) | ConvertFrom-Json

$userProfile = [Environment]::GetFolderPath("UserProfile")
$codexRoot = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $userProfile ".codex" }
$imageCli = Join-Path $codexRoot "skills\.system\imagegen\scripts\image_gen.py"
$python = (Get-Command python -ErrorAction Stop).Source

if (-not (Test-Path -LiteralPath $imageCli)) {
  throw "Bundled image CLI not found at $imageCli"
}

$persistedKey = if (-not $env:OPENAI_API_KEY) {
  [Environment]::GetEnvironmentVariable("OPENAI_API_KEY", "User")
} else {
  $null
}
if (-not $persistedKey -and -not $env:OPENAI_API_KEY) {
  $persistedKey = [Environment]::GetEnvironmentVariable("OPENAI_API_KEY", "Machine")
}
if ($persistedKey) {
  $env:OPENAI_API_KEY = $persistedKey
}

if (-not $DryRun -and -not $env:OPENAI_API_KEY) {
  throw "OPENAI_API_KEY is not configured. Set it locally before running this command."
}

$outputDir = Join-Path $repoRoot $config.outputDir
$scratchDir = Join-Path $repoRoot "tmp\imagegen"
New-Item -ItemType Directory -Force -Path $outputDir, $scratchDir | Out-Null

function Build-Prompt {
  param(
    [Parameter(Mandatory)]
    [pscustomobject]$Concept,
    [Parameter(Mandatory)]
    [ValidateSet("primary", "secondary", "square")]
    [string]$View
  )

  $request = $Concept.$View
  $inputLine = if ($View -eq "primary") {
    ""
  } else {
    "Input images: Image 1 is the approved identity and art-direction reference for the same fictional brand.`n"
  }

  return @"
Use case: $($config.common.useCase)
Asset type: $($config.common.assetType)
${inputLine}Primary request: $request
Subject: $($Concept.niche)
Style/medium: $($config.common.style)
Art direction: $($Concept.direction)
Color palette: $($Concept.palette)
Text (verbatim): "$($Concept.name)"
Constraints: $($config.common.constraints)
Avoid: $($config.common.avoid)
"@.Trim()
}

$primaryBatchPath = Join-Path $scratchDir "agency-primary-jobs.jsonl"
$primaryJobs = [System.Collections.Generic.List[object]]::new()

$showreelPath = Join-Path $outputDir $config.showreel.out
if ($Force -or -not (Test-Path -LiteralPath $showreelPath)) {
  $primaryJobs.Add([ordered]@{
      prompt = @"
Use case: ui-mockup
Asset type: WebGL agency showreel keyframe
Primary request: $($config.showreel.prompt)
Style/medium: shippable premium digital design, cinematic editorial composition, realistic interfaces rather than concept art
Constraints: entirely original fictional work; no readable text; no real brands; no trademarks; no awards; no metrics; no device frames; no watermark
"@.Trim()
      use_case = "ui-mockup"
      model = $config.model
      quality = $config.quality
      size = $config.showreel.size
      output_format = "png"
      no_augment = $true
      out = $config.showreel.out
    })
}

foreach ($concept in $config.concepts) {
  $filename = "$($concept.slug)-primary.png"
  $target = Join-Path $outputDir $filename
  if ($Force -or -not (Test-Path -LiteralPath $target)) {
    $primaryJobs.Add([ordered]@{
        prompt = Build-Prompt -Concept $concept -View "primary"
        use_case = "ui-mockup"
        model = $config.model
        quality = $config.quality
        size = "2048x1152"
        output_format = "png"
        no_augment = $true
        out = $filename
      })
  }
}

if ($primaryJobs.Count -gt 0) {
  $jsonLines = @($primaryJobs | ForEach-Object { $_ | ConvertTo-Json -Compress -Depth 8 })
  [System.IO.File]::WriteAllLines($primaryBatchPath, $jsonLines, $utf8)

  $batchArgs = @(
    $imageCli,
    "generate-batch",
    "--input", $primaryBatchPath,
    "--out-dir", $outputDir,
    "--concurrency", [string]$Concurrency,
    "--no-augment"
  )
  if ($Force) { $batchArgs += "--force" }
  if ($DryRun) { $batchArgs += "--dry-run" }

  & $python @batchArgs
  if ($LASTEXITCODE -ne 0) {
    throw "Primary GPT Image batch failed with exit code $LASTEXITCODE"
  }
}

foreach ($concept in $config.concepts) {
  $primaryPath = Join-Path $outputDir "$($concept.slug)-primary.png"
  $secondaryPath = Join-Path $outputDir "$($concept.slug)-secondary.png"
  $referencePath = if ($DryRun -and -not (Test-Path -LiteralPath $primaryPath)) {
    Join-Path $repoRoot "docs\design-references\immersive-g-desktop-initial.png"
  } else {
    $primaryPath
  }

  if (-not $DryRun -and -not (Test-Path -LiteralPath $primaryPath)) {
    throw "Missing primary reference image: $primaryPath"
  }

  if ($Force -or -not (Test-Path -LiteralPath $secondaryPath)) {
    $secondaryPromptPath = Join-Path $scratchDir "$($concept.slug)-secondary.txt"
    [System.IO.File]::WriteAllText(
      $secondaryPromptPath,
      (Build-Prompt -Concept $concept -View "secondary"),
      $utf8
    )
    $editArgs = @(
      $imageCli,
      "edit",
      "--image", $referencePath,
      "--prompt-file", $secondaryPromptPath,
      "--model", $config.model,
      "--quality", $config.quality,
      "--size", $concept.secondarySize,
      "--output-format", "png",
      "--out", $secondaryPath,
      "--no-augment"
    )
    if ($Force) { $editArgs += "--force" }
    if ($DryRun) { $editArgs += "--dry-run" }

    & $python @editArgs
    if ($LASTEXITCODE -ne 0) {
      throw "Secondary GPT Image job failed for $($concept.slug) with exit code $LASTEXITCODE"
    }
  }

  if ($concept.PSObject.Properties.Name -contains "square") {
    $squarePath = Join-Path $outputDir "$($concept.slug)-square.png"
    if ($Force -or -not (Test-Path -LiteralPath $squarePath)) {
      $squarePromptPath = Join-Path $scratchDir "$($concept.slug)-square.txt"
      [System.IO.File]::WriteAllText(
        $squarePromptPath,
        (Build-Prompt -Concept $concept -View "square"),
        $utf8
      )
      $squareArgs = @(
        $imageCli,
        "edit",
        "--image", $referencePath,
        "--prompt-file", $squarePromptPath,
        "--model", $config.model,
        "--quality", $config.quality,
        "--size", "2048x2048",
        "--output-format", "png",
        "--out", $squarePath,
        "--no-augment"
      )
      if ($Force) { $squareArgs += "--force" }
      if ($DryRun) { $squareArgs += "--dry-run" }

      & $python @squareArgs
      if ($LASTEXITCODE -ne 0) {
        throw "Square GPT Image job failed for $($concept.slug) with exit code $LASTEXITCODE"
      }
    }
  }
}

$expected = @($config.showreel.out)
foreach ($concept in $config.concepts) {
  $expected += "$($concept.slug)-primary.png"
  $expected += "$($concept.slug)-secondary.png"
  if ($concept.PSObject.Properties.Name -contains "square") {
    $expected += "$($concept.slug)-square.png"
  }
}

if (-not $DryRun) {
  $missing = $expected | Where-Object { -not (Test-Path -LiteralPath (Join-Path $outputDir $_)) }
  if ($missing.Count -gt 0) {
    throw "Image generation finished with missing outputs: $($missing -join ', ')"
  }
}

Write-Host "Agency image pipeline complete: $($expected.Count) expected GPT Image 2 high assets in $outputDir"
