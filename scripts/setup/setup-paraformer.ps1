$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$root = Join-Path $projectRoot "data/paraformer"
New-Item -ItemType Directory -Force -Path $root | Out-Null
$url = "https://huggingface.co/csukuangfj/sherpa-onnx-paraformer-zh-2024-03-09/resolve/906992d326ebf0c5171cde675aa0902be9e5bc6c"
function Get-ParaformerFile($name,$hash) {
    $file = Join-Path $root $name
    if (Test-Path -LiteralPath $file) {
        if ((Get-FileHash -LiteralPath $file).Hash -eq $hash) { return }
        throw "Existing file differs: $file"
    }
    Invoke-WebRequest -UseBasicParsing -Uri "$url/$name" -OutFile "$file.part"
    if ((Get-FileHash -LiteralPath "$file.part").Hash -ne $hash) { throw "Invalid file: $name" }
    Move-Item -LiteralPath "$file.part" -Destination $file
}
Get-ParaformerFile "model.int8.onnx" "90BC03034AE1BEF9575F8CC798CD1519C8BE8AA9E8B458A033E32017FF4D584C"
Get-ParaformerFile "tokens.txt" "6C0E3B35CECE259829E6CB5B8D90D13DB88F61EA3A2953D11898E4B2BFD7A2E2"
python -m pip install --target "$root/runtime" sherpa-onnx==1.12.39 numpy
if ($LASTEXITCODE -ne 0) { throw "Python setup failed" }
