"""Local Chinese subtitle worker. Keep both ONNX sessions warm across frames."""
import base64
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "data" / "ocr"))
import cv2
import numpy as np
from rapidocr_onnxruntime import RapidOCR

cv2.setNumThreads(2)
engine = RapidOCR(intra_op_num_threads=3, inter_op_num_threads=1,
                  det_limit_type="max", det_limit_side_len=1280)


def subtitle(image):
    height, width = image.shape[:2]
    rows, _ = engine(image, use_cls=False)
    candidates = []
    for box, text, confidence in rows or []:
        x, y = np.mean(box, axis=0)
        h = np.ptp(np.asarray(box)[:, 1])
        if confidence < .73 or h < 12 or not any(c.isalnum() for c in text):
            continue
        # Prefer the centered subtitle over code, slide titles and player labels.
        rank = confidence - abs(y / height - .5) * .65 - abs(x / width - .5) * .85
        candidates.append((rank, x, y, h, text, confidence))
    if not candidates:
        return "", 0
    best = max(candidates)
    line = sorted((r for r in candidates if abs(r[2]-best[2]) < .45*best[3]
                   and r[3] >= .55*best[3]), key=lambda r: r[1])
    text = " ".join(r[4] for r in line)
    score = sum(len(r[4])*r[5] for r in line) / sum(len(r[4]) for r in line)
    return text, score


if __name__ == "__main__":
    for raw in sys.stdin.buffer:
        try:
            page = raw.startswith(b"page:")
            image = cv2.imdecode(np.frombuffer(base64.b64decode(raw.removeprefix(b"page:")), np.uint8), cv2.IMREAD_COLOR)
            if page:
                rows, _ = engine(image, use_cls=False)
                text = "\n".join(t for _, t, confidence in rows or [] if confidence >= .72)
                score = 1 if text else 0
            else:
                text, score = subtitle(image)
            print(f"{score:.4f}:" + base64.b64encode(text.encode()).decode(), flush=True)
        except Exception as error:
            print(error, file=sys.stderr)
            print("!", flush=True)
