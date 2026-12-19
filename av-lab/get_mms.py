import urllib.request as u
from pathlib import Path
import hashlib, tarfile

Path("local").mkdir(exist_ok=True)
root = "https://huggingface.co/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/2100fb247d8e43962eef24491597fbeb8b469531/"
for f in ["vocab.json", "onnx/model_quantized.onnx"]:
    p = Path("local") / Path(f).name
    u.urlretrieve(root + f, p)
    print(p, p.stat().st_size)
if (
    hashlib.sha256(Path("local/model_quantized.onnx").read_bytes()).hexdigest()
    != "dc79e3bd48bffa9b4fb850d6195710d4eeb13e2fdf1f521eccbca512ab530254"
):
    raise ValueError("unexpected model checksum")

with u.urlopen(
    "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz"
) as r, tarfile.open(fileobj=r, mode="r|gz") as tar:
    for item in tar:
        if item.name in [
            "package/dist/" + s
            for s in [
                "ort.wasm.min.js",
                "ort-wasm-simd-threaded.wasm",
                "ort-wasm-simd-threaded.mjs",
            ]
        ]:
            print(item.name)
            (Path("local") / Path(item.name).name).write_bytes(
                tar.extractfile(item).read()
            )
