$ErrorActionPreference='Stop'
$projectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$folder=Join-Path $projectRoot 'data/tools'
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$base='https://github.com/yt-dlp/yt-dlp/releases/latest/download'
$checks=Join-Path $folder 'SHA2-256SUMS'
$target=Join-Path $folder 'yt-dlp.exe'
curl.exe -fsSL --max-time 60 "$base/SHA2-256SUMS" -o $checks
if ($LASTEXITCODE) { throw "Checksum download failed" }
$hash=(Select-String -Path $checks -Pattern '^([a-f0-9]{64})\s+\*?yt-dlp\.exe$').Matches[0].Groups[1].Value
curl.exe -fsSL --max-time 180 "$base/yt-dlp.exe" -o "$target.part"
if ($LASTEXITCODE -or (Get-FileHash -LiteralPath "$target.part").Hash -ne $hash) { throw "Download or checksum failed" }
Move-Item -LiteralPath "$target.part" -Destination $target -Force
& $target --ignore-config --version
