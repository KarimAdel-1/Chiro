# Set up the GitHub MCP server for Kiro (read-only CI access). Run it yourself:
#   powershell -ExecutionPolicy Bypass -File infra\dev\setup-github-mcp.ps1
#
# 1. Asks for a fine-grained GitHub token (input hidden; never printed, logged or saved to a file).
# 2. Checks the token can read KarimAdel-1/Kiviro and its Actions runs.
# 3. Stores it in the user environment variable GITHUB_MCP_TOKEN.
# 4. Creates .kiro/settings/mcp.json, which references ${GITHUB_MCP_TOKEN} and holds no secret.
# The token is NOT put in .env: Kiro doesn't read .env for MCP servers.

$ErrorActionPreference = 'Stop'
$repo = 'KarimAdel-1/Kiviro'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$configPath = Join-Path $root '.kiro\settings\mcp.json'

# Ctrl+V often doesn't paste into a hidden prompt (it types a control character instead), so the
# simplest path is: copy the token, then just press Enter here and it's read from the clipboard.
Write-Host "Copy the GitHub token for $repo, then press Enter."
Write-Host '(Or paste it: right-click usually works in this window; Ctrl+V often does not.)'
$secure = Read-Host 'Token (hidden; leave empty to use the clipboard)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  # Drop control characters such as the ^V a failed Ctrl+V paste leaves behind.
  $token = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) -replace '[\x00-\x1F\x7F]', '').Trim()
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

$fromClipboard = $false
if ($token.Length -lt 20) {
  $token = ((Get-Clipboard -Raw) -replace '[\x00-\x1F\x7F]', '').Trim()
  $fromClipboard = $true
}

if ($token -notmatch '^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$') {
  $where = if ($fromClipboard) { 'The clipboard does not hold' } else { 'That is not' }
  Write-Host "$where a GitHub token (expected github_pat_... or ghp_...). Copy the token and run this again. Nothing was changed." -ForegroundColor Red
  exit 1
}

# Check the token works before saving it.
$headers = @{ Authorization = "Bearer $token"; 'User-Agent' = 'kiviro-setup'; Accept = 'application/vnd.github+json' }
try {
  $null = Invoke-RestMethod -UseBasicParsing -TimeoutSec 30 -Headers $headers "https://api.github.com/repos/$repo"
  $runs = Invoke-RestMethod -UseBasicParsing -TimeoutSec 30 -Headers $headers "https://api.github.com/repos/$repo/actions/runs?per_page=1"
} catch {
  $status = $_.Exception.Response.StatusCode.value__
  Write-Host "GitHub refused the token (HTTP $status). Check it has access to $repo with Actions: Read-only and Contents: Read-only. Nothing was changed." -ForegroundColor Red
  exit 1
}
Write-Host "Token works: it can read $repo ($($runs.total_count) workflow run(s) visible)." -ForegroundColor Green

[Environment]::SetEnvironmentVariable('GITHUB_MCP_TOKEN', $token, 'User')
Remove-Variable token, headers
Write-Host 'Saved to the user environment variable GITHUB_MCP_TOKEN.' -ForegroundColor Green
if ($fromClipboard) {
  # Don't leave the token sitting in the clipboard.
  cmd /c 'echo off | clip'
  Write-Host 'Cleared the clipboard.' -ForegroundColor Green
}

if (Test-Path $configPath) {
  Write-Host "$configPath already exists; left unchanged." -ForegroundColor Yellow
} else {
  New-Item -ItemType Directory -Force (Split-Path $configPath) | Out-Null
  $config = @'
{
  "mcpServers": {
    "github": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_MCP_TOKEN}",
        "X-MCP-Toolsets": "actions,repos,pull_requests",
        "X-MCP-Readonly": "true"
      },
      "disabled": false,
      "autoApprove": ["actions_list", "actions_get", "get_job_logs"],
      "disabledTools": []
    }
  }
}
'@
  # UTF-8 without BOM, LF line endings (matches the repo's Prettier style).
  [IO.File]::WriteAllText($configPath, ($config -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding $false))
  Write-Host "Created $configPath (no secret inside)." -ForegroundColor Green
}

Write-Host ''
Write-Host 'Next: restart the PC (needed for WSL anyway), open Kiro, and approve GITHUB_MCP_TOKEN when it asks.'
