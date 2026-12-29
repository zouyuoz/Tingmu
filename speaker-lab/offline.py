"""Offline annotation storage and PCM segmentation. No network dependencies."""
import hashlib
import json
from pathlib import Path
import subprocess
import wave

import imageio_ffmpeg
import webrtcvad

from propose import ranges

ROOT = Path(__file__).resolve().parent / "local"
NAMES = ["Lily", "Haewon", "Sullyoon", "BAE", "Jiwoo", "Kyujin"]
LABELS = NAMES + ["Unknown", "Overlap", "Skip"]
FORMATS = ".wav .mp3 .m4a .flac .ogg .opus .aac .webm .mp4 .mkv".split()


def scan():
    base = ROOT / "replays"
    for folder in NAMES + ["Mixed"]:
        (base / folder).mkdir(exist_ok=True, parents=True)
    return sorted(p for p in base.rglob("*") if p.is_file()
                  and p.suffix.lower() in FORMATS and p.resolve().is_relative_to(base.resolve()))


def wav(path, pcm):
    with wave.open(str(path), "wb") as out:
        out.setparams((1, 2, 16000, 0, "NONE", ""))
        out.writeframes(pcm)


def usable(pcm):
    vad = webrtcvad.Vad(2)
    return sum(vad.is_speech(pcm[i:i+640], 16000)
               for i in range(0, len(pcm)-639, 640)) >= 50


class Session:
    def __init__(self, path):
        rel = path.relative_to(ROOT / "replays")
        with path.open("rb") as f:
            self.uid = hashlib.file_digest(f, "sha256").hexdigest()
        self.folder = ROOT / "annotations" / self.uid[:16]
        self.folder.mkdir(parents=True, exist_ok=True)
        self.json = self.folder / "segments.json"
        self.pcm = self.folder / "audio.pcm"
        self.default = next((n for n in NAMES if n.lower() == path.parent.name.lower()), None)
        self.split = "test" if rel.parts[0].lower() == "test" else "train"
        self.source = rel.as_posix()
        if self.json.exists():
            data = json.loads(self.json.read_text(encoding="utf8"))
            if data["sha256"] != self.uid or data["source"] != self.source:
                raise ValueError("這份錄音已有標註，請從原路徑開啟：" + data["source"])
            self.rows = data["segments"]
        else:
            self.rows = None
        if not self.pcm.exists() or self.rows is None:
            tmp = self.folder / "decode.tmp"
            cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-nostdin", "-v", "error",
                   "-i", str(path), "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", str(tmp)]
            subprocess.run(cmd, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            tmp.replace(self.pcm)
        if self.rows is None:
            vad = webrtcvad.Vad(2)
            with self.pcm.open("rb") as f:
                flags = (vad.is_speech(frame, 16000) for frame in iter(
                    lambda: f.read(640), b"") if len(frame) == 640)
                self.rows = [dict(start_ms=a, end_ms=b, speaker=self.default)
                             for a, b in ranges(flags)]
        self.sync()

    def read(self, row):
        with self.pcm.open("rb") as f:
            f.seek(row["start_ms"]*32)
            return f.read((row["end_ms"]-row["start_ms"])*32)

    def destination(self, row):
        label = row["speaker"]
        if label not in LABELS or label == "Skip":
            return None
        if label not in NAMES or not row["usable"]:
            base = ROOT / "excluded" / ("short" if label in NAMES else "other")
        else:
            base = ROOT / self.split
        return base / label / ("vad_" + self.uid[:16]) / f"{row['start_ms']}-{row['end_ms']}.wav"

    def sync(self, old=(), changed=None):
        for r in self.rows if changed is None else changed:
            if "usable" not in r:
                r["usable"] = usable(self.read(r))
            path = self.destination(r)
            r["wav"] = path.relative_to(ROOT).as_posix() if path else None
            if path and not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                tmp = path.with_suffix(".tmp")
                wav(tmp, self.read(r))
                tmp.replace(path)
        keep = {r["wav"] for r in self.rows}
        for r in old:
            path = self.destination(r)
            if path and path.relative_to(ROOT).as_posix() not in keep and path.exists():
                if not path.resolve().is_relative_to(ROOT.resolve()):
                    raise ValueError("輸出位置超出 local")
                path.unlink()
        tmp = self.json.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(version=1, source=self.source, sha256=self.uid,
                            split=self.split, segments=self.rows), ensure_ascii=False, indent=2),
                       encoding="utf8")
        tmp.replace(self.json)

    def replace(self, i, count, new):
        old = self.rows[i:i+count]
        self.rows[i:i+count] = new
        try:
            self.sync(old, new)
        except Exception:
            self.rows[i:i+len(new)] = old
            self.sync(new, old)
            raise
        return old
