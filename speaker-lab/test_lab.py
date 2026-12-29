import contextlib
import io
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

import lab


class Tests(unittest.TestCase):
    def test_rejection(self):
        centers = lab.np.eye(6)
        args = lab.argparse.Namespace(minimum=.4, margin=.08)
        for x, expected in [(centers[0], "Lily"), (centers[0]+centers[1], "Unknown"),
                            (-centers[2], "Unknown")]:
            self.assertEqual(lab.predict(x, centers, args)[0], expected)

    def test_pipeline(self):
        checkpoint = lab.init()
        samples = []
        for name in ("example1.wav", "example2.flac"):
            sample = lab.ROOT / name
            if not sample.exists():
                lab.urllib.request.urlretrieve(lab.BASE + name, sample)
            samples.append(sample)
        model = lab.encoder(checkpoint)
        with tempfile.TemporaryDirectory() as d, patch.object(lab, "ROOT", lab.Path(d)), \
                patch.object(lab, "encoder", return_value=model):
            shutil.copy(checkpoint, lab.ROOT)
            lab.init()
            for i, name in enumerate(lab.NAMES):
                out = lab.ROOT / "train" / name / "sample.wav"
                lab.subprocess.run([lab.imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error",
                                    "-i", str(samples[0]), "-af", f"asetrate={16000+i*500}",
                                    str(out)], check=True)
            target = lab.ROOT / "test" / "Unknown" / "test.flac"
            shutil.copy(samples[1], target)

            def run(*args):
                with patch.object(sys, "argv", ["lab.py", *args]), \
                        contextlib.redirect_stdout(io.StringIO()) as log:
                    lab.main()
                    return log.getvalue()

            run("enroll")
            with lab.np.load(lab.ROOT / "profiles.npz") as profiles:
                self.assertEqual(profiles["centers"].shape, (6, 192))
                lab.np.testing.assert_allclose(lab.np.linalg.norm(profiles["centers"], axis=1),
                                               1, atol=1e-5)
            self.assertIn('"speaker"', run("identify", str(target)))
            run("evaluate")
            report = lab.json.loads((lab.ROOT / "report.json").read_text())
            self.assertGreater(sum(report["rows_actual_cols_predicted"][-1]), 0)
            shutil.copy(out, target.with_suffix(".wav"))
            with self.assertRaisesRegex(SystemExit, "Duplicate"):
                run("evaluate")
