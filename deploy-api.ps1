[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("staging", "production")]
  [string]$Environment,

  [switch]$Yes
)

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $repoRoot

function Invoke-Npm {
  param([string[]]$Arguments)

  & npm @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "npm $($Arguments -join ' ') failed with exit code $LASTEXITCODE."
  }
}

try {
  if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "npm was not found. Install Node.js and ensure npm is on PATH."
  }
  if (-not (Test-Path (Join-Path $repoRoot "node_modules"))) {
    throw "Dependencies are missing. Run 'npm ci' in the memora-api directory first."
  }
  $wrangler = Join-Path $repoRoot "node_modules\.bin\wrangler.cmd"
  if (-not (Test-Path $wrangler)) {
    throw "Wrangler is missing. Run 'npm ci' in the memora-api directory first."
  }

  Write-Host "Running API tests..."
  Invoke-Npm @("test")

  Write-Host "Checking API and database types..."
  Invoke-Npm @("run", "typecheck")

  Write-Host "Linting API source..."
  Invoke-Npm @("run", "lint")

  Write-Host "Dry-running the $Environment Wrangler configuration..."
  $wranglerConfig = Join-Path $repoRoot "apps\api\wrangler.jsonc"
  $dryRunArguments = @(
    "deploy",
    "--dry-run",
    "--env",
    $Environment,
    "--config",
    $wranglerConfig
  )
  $dryRunOutput = & $wrangler @dryRunArguments 2>&1
  $dryRunExitCode = $LASTEXITCODE
  $dryRunOutput | ForEach-Object { Write-Host $_ }
  if ($dryRunExitCode -ne 0) {
    throw "Wrangler dry run failed with exit code $dryRunExitCode."
  }

  $dryRunText = $dryRunOutput -join [Environment]::NewLine
  if ($dryRunText -notmatch 'env\.DB\s+\(') {
    throw "The $Environment environment has no D1 binding in the Wrangler dry-run output."
  }
  if ($dryRunText -notmatch 'env\.PHOTOS\s+\(') {
    throw "The $Environment environment has no R2 PHOTOS binding. Configure it before deploying."
  }
  if ($dryRunText -match 'example\.invalid|00000000-0000-0000-0000-000000000000') {
    throw "The $Environment configuration still contains placeholder values."
  }
  if (
    $Environment -eq "production" -and
    $dryRunText -match 'env\.DB\s+\(memora-dev\)|env\.PHOTOS\s+\(memora-photos-dev\)'
  ) {
    throw "Production is bound to development storage. Fix its D1 and R2 bindings before deploying."
  }

  if (-not $Yes) {
    $confirmation = Read-Host "Type DEPLOY to deploy memora-api to $Environment"
    if ($confirmation -cne "DEPLOY") {
      Write-Host "Deployment cancelled."
      exit 1
    }
  }

  Write-Host "Deploying memora-api to $Environment..."
  Invoke-Npm @("run", "deploy:$Environment", "--workspace", "@memora/api")
  Write-Host "Deployment completed."
}
catch {
  Write-Host "Deployment stopped: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
