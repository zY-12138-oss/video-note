$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
python -m pip install --target "$projectRoot/data/ocr" rapidocr-onnxruntime==1.4.4
if ($LASTEXITCODE -ne 0) { throw 'OCR setup failed' }
