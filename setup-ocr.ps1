$ErrorActionPreference = 'Stop'
python -m pip install --target "$PSScriptRoot/data/ocr" rapidocr-onnxruntime==1.4.4
if ($LASTEXITCODE -ne 0) { throw 'OCR setup failed' }
