"""One local model per server, receiving mono 16 kHz signed PCM."""
import base64
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2] / "data" / "paraformer"
sys.path.insert(0, str(root / "runtime"))
import numpy as np
import sherpa_onnx

model = sherpa_onnx.OfflineRecognizer.from_paraformer(
    paraformer=str(root / "model.int8.onnx"), tokens=str(root / "tokens.txt"),
    num_threads=4
)
for line in sys.stdin.buffer:
    samples = np.frombuffer(base64.b64decode(line), dtype="<i2").astype(np.float32)
    samples /= 32768
    stream = model.create_stream()
    stream.accept_waveform(16000, samples)
    model.decode_stream(stream)
    print(base64.b64encode(stream.result.text.strip().encode()).decode(), flush=True)
