import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import annotate
import offline
import lab


class OfflineTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for mod in (offline, annotate, lab):
            ctx = patch.object(mod, "ROOT", self.root)
            ctx.start()
            self.addCleanup(ctx.stop)
        offline.scan()
        self.source = self.root / "replays" / "Lily" / "測試.wav"
        shutil.copy(Path(__file__).parent / "local" / "example1.wav", self.source)

    def test_solo(self):
        s = offline.Session(self.source)
        self.assertEqual(s.rows[0]["speaker"], "Lily")
        paths = lab.files("train", "Lily")
        self.assertTrue(paths)
        for p in paths:
            self.assertTrue(list(lab.chunks(p)))
        s.replace(0, 1, [dict(s.rows[0], speaker="BAE")])
        self.assertFalse(paths[0].exists())
        self.assertTrue(lab.files("train", "BAE"))
        self.assertEqual(offline.Session(self.source).rows[0]["speaker"], "BAE")
        with self.assertRaises(ValueError):
            offline.Session(Path(shutil.copy(self.source, self.root / "replays" / "Mixed")))

    def test_mixed(self):
        path = self.source.rename(self.root / "replays" / "Mixed" / self.source.name)
        win = annotate.tk.Tk()
        win.withdraw()
        app = annotate.App(win)
        self.addCleanup(app.close)
        app.session = offline.Session(path)
        app.draw()
        app.select(0, False)
        self.assertIsNone(app.session.rows[0]["speaker"])
        with patch("annotate.winsound.PlaySound") as play:
            app.slider.set(500)
            app.split()
            app.mark("Haewon")
            self.assertTrue(play.called)
            self.assertEqual(app.i, 1)
            app.mark("Jiwoo")
            self.assertTrue(lab.files("train", "Jiwoo"))
            rows = json.loads(app.session.json.read_text(encoding="utf8"))["segments"]
            self.assertTrue(rows[0]["wav"].startswith("excluded/short/"))
            self.assertEqual(rows[1]["speaker"], "Jiwoo")
            app.restore()
            self.assertFalse(lab.files("train", "Jiwoo"))
            app.restore()
            app.restore()
            self.assertEqual(len(app.session.rows), 1)
            app.mark("Skip")
            self.assertIsNone(offline.Session(path).rows[0]["wav"])
