"""Produce unlabelled speech ranges in the original media timebase."""
import argparse
import json
import re
import subprocess
from pathlib import Path

import imageio_ffmpeg
import webrtcvad


def ranges(flags):
    start = last = None
    count = 0
    for i, voiced in enumerate(flags):
        if voiced:
            if start is None:
                start = i
            last = i
            count += 1
        if start is not None and (i-last >= 20 or i-start >= 499):
            if count >= 15:
                yield start*20, (last+1)*20
            start = None
            count = 0
    if count >= 15:
        yield start*20, (last+1)*20


def detect(path):
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error", "-i",
           str(path), "-vn", "-ar", "16000", "-ac", "1", "-f", "s16le", "-"]
    vad = webrtcvad.Vad(2)
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as proc:
        flags = (vad.is_speech(frame, 16000) for frame in iter(
            lambda: proc.stdout.read(640), b"") if len(frame) == 640)
        result = list(ranges(flags))
        if proc.wait():
            raise SystemExit("Audio decoding failed")
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("audio", type=Path)
    p.add_argument("video_id", help="YouTube video ID (11 characters)")
    p.add_argument("--offset-ms", type=int, default=0, help="Start time of the clip")
    args = p.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", args.video_id) or args.offset_ms < 0:
        p.error("Invalid ID or offset")
    segments = [dict(start_ms=a+args.offset_ms, end_ms=b+args.offset_ms, speaker=None)
                for a, b in detect(args.audio)]
    out = Path(__file__).resolve().parent / "local" / (args.video_id + ".vad.json")
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(dict(video_id=args.video_id, segments=segments)), encoding="utf8")
    print(out, len(segments))
