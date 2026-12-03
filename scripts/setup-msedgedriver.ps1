<#
.SYNOPSIS
Ensures an `msedgedriver.exe` matching the installed Microsoft Edge WebView2
Runtime version is available for `tauri-driver` on Windows.

.DESCRIPTION
Reads the installed WebView2 Runtime version strictly from the Windows registry
(`EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}` `pv` value — never
from the standalone Edge browser binary). Reuses an existing `msedgedriver.exe`
only when its exact 4-part version matches the WebView2 Runtime; otherwise
downloads the exact matching `edgedriver_win64.zip` from Microsoft's official
Edge WebDriver CDN (falling back to `LATEST_RELEASE_<major>_WINDOWS` only if
the exact build zip is not published).

If `GITHUB_ENV` is set, exports `KALAMOS_SMOKE_EDGE_DRIVER=<path>` and
`KALAMOS_SMOKE_WEBVIEW2_VERSION=<version>`.
#>
[CmdletBinding()]
param(
  [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Get-WebView2Version {
  $clientKey = "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
  $regPaths = @(
    "HKLM:\SOFTWARE\WOW6432Node\$clientKey",
    "HKLM:\SOFTWARE\$clientKey",
    "HKCU:\SOFTWARE\WOW6432Node\$clientKey",
    "HKCU:\SOFTWARE\$clientKey"
  )
  foreach ($path in $regPaths) {
    if (Test-Path $path) {
      $pv = (Get-ItemProperty -Path $path -Name "pv" -ErrorAction SilentlyContinue).pv
      if ($pv -and $pv.Trim() -match '^\d+\.\d+\.\d+\.\d+$') {
        return $pv.Trim()
      }
    }
  }
  throw "Could not detect installed WebView2 Runtime version from EdgeUpdate registry keys ({F3017226-FE2A-4295-8BDF-00C3A9A7E4C5})."
}

function Get-DriverExactVersion([string]$ExePath) {
  if (-not $ExePath -or -not (Test-Path $ExePath)) {
    return $null
  }
  try {
    $out = (& $ExePath --version 2>&1 | Out-String).Trim()
    if ($out -match '(\d+\.\d+\.\d+\.\d+)') {
      return $Matches[1]
    }
  } catch {
    return $null
  }
  return $null
}

function Resolve-LatestVersionForMajor([int]$Major) {
  $hosts = @(
    "https://msedgedriver.microsoft.com",
    "https://msedgedriver.azureedge.net"
  )
  foreach ($base in $hosts) {
    $url = "$base/LATEST_RELEASE_${Major}_WINDOWS"
    try {
      $resp = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 30
      $bytes = $resp.Content
      if ($bytes -is [string]) {
        $text = $bytes
      } else {
        # Microsoft serves LATEST_RELEASE_* as UTF-16LE with BOM on some endpoints.
        if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) {
          $text = [System.Text.Encoding]::Unicode.GetString($bytes, 2, $bytes.Length - 2)
        } else {
          $text = [System.Text.Encoding]::UTF8.GetString($bytes)
        }
      }
      $clean = ($text -replace "`0", "").Trim()
      if ($clean -match '^\d+\.\d+\.\d+\.\d+$') {
        return $clean
      }
    } catch {
      Write-Host "Note: failed to query $url ($($_.Exception.Message))"
    }
  }
  return $null
}

function Download-EdgeDriver([string]$Version, [string]$DestDir) {
  $hosts = @(
    "https://msedgedriver.microsoft.com",
    "https://msedgedriver.azureedge.net"
  )
  New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
  $zipPath = Join-Path $DestDir "edgedriver_win64.zip"
  foreach ($base in $hosts) {
    $url = "$base/$Version/edgedriver_win64.zip"
    Write-Host "Downloading msedgedriver $Version from $url ..."
    try {
      Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing -TimeoutSec 60
      Expand-Archive -Path $zipPath -DestinationPath $DestDir -Force
      Remove-Item -Force $zipPath -ErrorAction SilentlyContinue
      $exe = Join-Path $DestDir "msedgedriver.exe"
      if (Test-Path $exe) {
        return $exe
      }
    } catch {
      Write-Host "Note: failed to download $url ($($_.Exception.Message))"
    }
  }
  return $null
}

$wv2Version = Get-WebView2Version
$wv2Major = [int]($wv2Version.Split('.')[0])
Write-Host "Detected WebView2 Runtime version from registry: $wv2Version (major $wv2Major)"

$candidates = @()
if ($env:EDGEWEBDRIVER) {
  $candidates += (Join-Path $env:EDGEWEBDRIVER "msedgedriver.exe")
}
$cmd = Get-Command msedgedriver -ErrorAction SilentlyContinue
if ($cmd -and $cmd.Source) {
  $candidates += $cmd.Source
}

$selected = $null
foreach ($candidate in $candidates | Select-Object -Unique) {
  $driverVer = Get-DriverExactVersion $candidate
  if ($driverVer -eq $wv2Version) {
    Write-Host "Reusing exact-matching pre-installed msedgedriver: $candidate ($driverVer)"
    $selected = $candidate
    break
  } elseif ($driverVer) {
    Write-Host "Skipping mismatched msedgedriver at $candidate ($driverVer != $wv2Version)"
  }
}

if (-not $selected) {
  if (-not $OutDir) {
    $baseTemp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
    $OutDir = Join-Path $baseTemp "kalamos-test\msedgedriver-$wv2Version"
  }
  $cachedExe = Join-Path $OutDir "msedgedriver.exe"
  if ((Get-DriverExactVersion $cachedExe) -eq $wv2Version) {
    Write-Host "Reusing cached exact-matching msedgedriver: $cachedExe ($wv2Version)"
    $selected = $cachedExe
  } else {
    $selected = Download-EdgeDriver -Version $wv2Version -DestDir $OutDir
    if (-not $selected) {
      $resolved = Resolve-LatestVersionForMajor -Major $wv2Major
      if ($resolved) {
        Write-Host "Exact build zip unavailable; falling back to latest msedgedriver for major ${wv2Major}: $resolved"
        $selected = Download-EdgeDriver -Version $resolved -DestDir $OutDir
      }
    }
  }
}

if (-not $selected -or -not (Test-Path $selected)) {
  throw "Unable to obtain msedgedriver.exe matching WebView2 Runtime version $wv2Version."
}

$selectedVer = Get-DriverExactVersion $selected
$versionOut = (& $selected --version 2>&1 | Out-String).Trim()
Write-Host "Selected msedgedriver: $selected ($versionOut)"
if (-not $selectedVer -or ([int]($selectedVer.Split('.')[0]) -ne $wv2Major)) {
  throw "Selected msedgedriver version ($selectedVer) does not match WebView2 Runtime major version ($wv2Major)."
}

if ($env:GITHUB_ENV) {
  "KALAMOS_SMOKE_EDGE_DRIVER=$selected" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
  "KALAMOS_SMOKE_WEBVIEW2_VERSION=$wv2Version" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
}

Write-Output $selected
