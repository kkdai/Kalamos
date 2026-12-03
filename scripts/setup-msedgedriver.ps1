<#
.SYNOPSIS
Ensures an `msedgedriver.exe` matching the installed WebView2 Runtime major
version is available for `tauri-driver` on Windows.

.DESCRIPTION
Detects the installed Microsoft Edge WebView2 Runtime version from the Windows
registry (falling back to installed `msedge.exe`), reuses an existing
`msedgedriver.exe` if its major version matches, or downloads the matching
`edgedriver_win64.zip` from Microsoft's official Edge WebDriver CDN into a
temporary directory.

If `GITHUB_ENV` is set, writes `KALAMOS_SMOKE_EDGE_DRIVER=<path>` to it.
#>
[CmdletBinding()]
param(
  [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"

function Get-WebView2Version {
  $regPaths = @(
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    "HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
  )
  foreach ($path in $regPaths) {
    if (Test-Path $path) {
      $pv = (Get-ItemProperty -Path $path -Name "pv" -ErrorAction SilentlyContinue).pv
      if ($pv -and $pv -match '^\d+\.\d+\.\d+\.\d+$') {
        return $pv
      }
    }
  }
  $edgeCandidates = @(
    "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe"
  )
  foreach ($edge in $edgeCandidates) {
    if (Test-Path $edge) {
      $ver = (Get-Item $edge).VersionInfo.ProductVersion
      if ($ver -and $ver -match '^\d+\.\d+\.\d+\.\d+$') {
        return $ver
      }
    }
  }
  throw "Could not detect installed Microsoft Edge WebView2 Runtime version."
}

function Get-DriverMajorVersion([string]$ExePath) {
  if (-not $ExePath -or -not (Test-Path $ExePath)) {
    return $null
  }
  try {
    $out = (& $ExePath --version 2>&1 | Out-String).Trim()
    if ($out -match '(\d+)\.\d+\.\d+\.\d+') {
      return [int]$Matches[1]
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
Write-Host "Detected WebView2 Runtime version: $wv2Version (major $wv2Major)"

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
  $driverMajor = Get-DriverMajorVersion $candidate
  if ($driverMajor -eq $wv2Major) {
    Write-Host "Reusing matching pre-installed msedgedriver: $candidate (major $driverMajor)"
    $selected = $candidate
    break
  } elseif ($driverMajor) {
    Write-Host "Skipping mismatched msedgedriver at $candidate (major $driverMajor != $wv2Major)"
  }
}

if (-not $selected) {
  if (-not $OutDir) {
    $baseTemp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
    $OutDir = Join-Path $baseTemp "kalamos-test\msedgedriver-$wv2Major"
  }
  $cachedExe = Join-Path $OutDir "msedgedriver.exe"
  if ((Get-DriverMajorVersion $cachedExe) -eq $wv2Major) {
    Write-Host "Reusing cached msedgedriver: $cachedExe"
    $selected = $cachedExe
  } else {
    $selected = Download-EdgeDriver -Version $wv2Version -DestDir $OutDir
    if (-not $selected) {
      $resolved = Resolve-LatestVersionForMajor -Major $wv2Major
      if ($resolved) {
        Write-Host "Resolved latest msedgedriver for major ${wv2Major}: $resolved"
        $selected = Download-EdgeDriver -Version $resolved -DestDir $OutDir
      }
    }
  }
}

if (-not $selected -or -not (Test-Path $selected)) {
  throw "Unable to obtain msedgedriver.exe matching WebView2 major version $wv2Major."
}

$versionOut = (& $selected --version 2>&1 | Out-String).Trim()
Write-Host "Selected msedgedriver: $selected ($versionOut)"

if ($env:GITHUB_ENV) {
  "KALAMOS_SMOKE_EDGE_DRIVER=$selected" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
}

Write-Output $selected
