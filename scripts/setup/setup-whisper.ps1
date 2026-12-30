$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$root = Join-Path $projectRoot 'data/whisper'
New-Item -ItemType Directory -Force -Path $root | Out-Null
function Get-WhisperAsset($Name, $Url, $Hash) {
    $target = Join-Path $root $Name
    if (Test-Path -LiteralPath $target) {
        if ((Get-FileHash -LiteralPath $target).Hash -eq $Hash) { return }
        throw "Existing file differs: $Name"
    }
    Invoke-WebRequest -Uri $Url -OutFile "$target.part" -UseBasicParsing
    if ((Get-FileHash -LiteralPath "$target.part").Hash -ne $Hash) { throw "Checksum mismatch: $Name" }
    Move-Item -LiteralPath "$target.part" -Destination $target
}
Get-WhisperAsset 'runtime.zip' 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-bin-x64.zip' '0D2ECA299C248F965BD0341BCB219DB4B433C7F0C0CE2200D4DF85765E8156A9'
Get-WhisperAsset 'ggml-base.bin' 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin' '60ED5BC3DD14EEA856493D334349B405782DDCAF0028D4B5DF4088345FBA2EFE'
Expand-Archive -LiteralPath (Join-Path $root 'runtime.zip') -DestinationPath $root -Force
Write-Output 'Whisper ready.'
