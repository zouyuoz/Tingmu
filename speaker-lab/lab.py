"""Local CPU speaker enrollment and held-out evaluation."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import urllib.request

import imageio_ffmpeg
import numpy as np
import torch
import webrtcvad

ROOT = Path(__file__).resolve().parent / "local"
NAMES = "Lily Haewon Sullyoon BAE Jiwoo Kyujin".split()
BASE = "https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb/resolve/0f99f2d0ebe89ac095bcc5903c4dd8f72b367286/"
SHA = "0575cb64845e6b9a10db9bcb74d5ac32b326b8dc90352671d345e2ee3d0126a2"
FORMATS = ".wav .mp3 .m4a .flac .ogg .opus .aac .webm .mp4 .mkv".split()


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def init():
    for split in ("train", "test"):
        for name in NAMES + (["Unknown"] if split == "test" else []):
            (ROOT / split / name).mkdir(parents=True, exist_ok=True)
    path = ROOT / "embedding_model.ckpt"
    if not path.exists() or digest(path) != SHA:
        temp = path.with_suffix(".part")
        urllib.request.urlretrieve(BASE + path.name, temp)
        if digest(temp) != SHA:
            raise SystemExit("Checkpoint SHA256 mismatch")
        temp.replace(path)
    print(ROOT)
    return path


def encoder(path):
    from speechbrain.lobes.features import Fbank
    from speechbrain.lobes.models.ECAPA_TDNN import ECAPA_TDNN
    from speechbrain.processing.features import InputNormalization

    torch.set_num_threads(min(4, torch.get_num_threads()))
    bank = Fbank(n_mels=80)
    norm = InputNormalization(norm_type="sentence", std_norm=False)
    model = ECAPA_TDNN(input_size=80, channels=[1024]*4 + [3072],
                       kernel_sizes=[5,3,3,3,1], dilations=[1,2,3,4,1],
                       attention_channels=128, lin_neurons=192)
    model.load_state_dict(torch.load(path, map_location="cpu", weights_only=True))
    model.eval()

    @torch.inference_mode()
    def encode(pcm):
        wave = torch.from_numpy(np.frombuffer(pcm, "<i2").astype("float32")) / 32768
        features = norm(bank(wave[None]), torch.ones(1))
        return unit(model(features).flatten().numpy())
    return encode


def unit(x):
    return x / max(np.linalg.norm(x), 1e-10)


def chunks(path):
    # 20 ms frames at 16 kHz, signed 16-bit mono.
    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-nostdin",
               "-i", str(path), "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"]
    vad = webrtcvad.Vad(2)
    buf = bytearray()
    with subprocess.Popen(command, stdout=subprocess.PIPE) as proc:
        while len(frame := proc.stdout.read(640)) == 640:
            if vad.is_speech(frame, 16000):
                buf.extend(frame)
            if len(buf) == 160000:
                yield bytes(buf)
                buf.clear()
        if proc.wait():
            raise SystemExit(f"Decode failed: {path}")
    if len(buf) >= 32000:
        yield bytes(buf)


def extract(path, encode):
    vectors = [encode(c) for c in chunks(path)]
    if not vectors:
        raise SystemExit(f"Need at least 1 s of detected speech: {path}")
    print(f"{path.name}: {len(vectors)} chunks")
    return np.stack(vectors)


def files(split, name):
    return sorted(p for p in (ROOT / split / name).rglob("*")
                  if p.is_file() and p.suffix.lower() in FORMATS)


def enroll(encode):
    seen, centers = {}, []
    for name in NAMES:
        paths = files("train", name)
        if not paths:
            raise SystemExit(f"Missing audio: {ROOT / 'train' / name}")
        vectors = []
        for path in paths:
            key = digest(path)
            if key in seen:
                raise SystemExit(f"Duplicate: {path} and {seen[key]}")
            seen[key] = path
            vectors.extend(extract(path, encode))
        centers.append(unit(np.mean(vectors, axis=0)))
    np.savez(ROOT / "profiles.npz", centers=centers, hashes=list(seen), names=NAMES)
    print("Saved profiles.npz")


def predict(vector, centers, args):
    scores = centers @ unit(vector)
    best, second = np.argsort(-scores)[:2]
    accepted = scores[best] >= args.minimum and scores[best]-scores[second] >= args.margin
    return NAMES[best] if accepted else "Unknown", dict(zip(NAMES, scores.round(4).tolist()))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["init", "enroll", "identify", "evaluate"])
    parser.add_argument("audio", nargs="?", type=Path)
    parser.add_argument("--minimum", type=float, default=0.4)
    parser.add_argument("--margin", type=float, default=0.08)
    args = parser.parse_args()
    path = init()
    if args.action == "init":
        return
    if args.action == "identify" and not args.audio:
        parser.error("identify requires an audio file")
    encode = encoder(path)
    if args.action == "enroll":
        return enroll(encode)
    if not (ROOT / "profiles.npz").exists():
        raise SystemExit("Run enroll first")
    with np.load(ROOT / "profiles.npz") as data:
        centers, seen = data["centers"], set(data["hashes"])
        if data["names"].tolist() != NAMES:
            raise SystemExit("Member list changed. Run enroll again.")
    if args.action == "identify":
        label, scores = predict(extract(args.audio, encode).mean(0), centers, args)
        print(json.dumps(dict(speaker=label, scores=scores), indent=2))
        return
    labels = NAMES + ["Unknown"]
    matrix = np.zeros((7, 7), dtype=int)
    for i, name in enumerate(labels):
        for audio in files("test", name):
            key = digest(audio)
            if key in seen:
                raise SystemExit(f"Duplicate training/test file: {audio}")
            seen.add(key)
            for vector in extract(audio, encode):
                label, _ = predict(vector, centers, args)
                matrix[i, labels.index(label)] += 1
    if not matrix.sum():
        raise SystemExit("No test data")
    report = dict(labels=labels, rows_actual_cols_predicted=matrix.tolist(),
                  accuracy=float(matrix.trace()/matrix.sum()),
                  missing=[n for n,row in zip(labels,matrix) if not row.sum()],
                  minimum=args.minimum, margin=args.margin)
    (ROOT / "report.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print(labels, matrix, report, sep="\n")


if __name__ == "__main__":
    main()
