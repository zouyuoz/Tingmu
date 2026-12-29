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

    def test_list_shortcuts_with_num_lock(self):
        win = annotate.tk.Tk()
        win.geometry("+3000+3000")
        app = annotate.App(win)
        self.addCleanup(app.close)
        app.session = offline.Session(self.source)
        app.draw()
        win.update()
        win.focus_force()
        win.update()
        x, y, _, _ = app.list.bbox("0")
        with patch("annotate.winsound.PlaySound") as audio:
            for action in ("ButtonPress", "ButtonRelease"):
                app.list.event_generate(f"<{action}-1>", x=x+8, y=y+5)
            win.update()
            self.assertEqual(win.focus_get(), app.list)

            def press(code, state=8):
                for event in ("KeyPress", "KeyRelease"):
                    app.list.event_generate(f"<{event}>", keycode=code, state=state)

            audio.reset_mock()
            press(82)  # R
            self.assertTrue(audio.called)
            press(50)  # top row 2
            self.assertEqual(app.session.rows[0]["speaker"], "Haewon")
            press(98)  # keypad 2
            press(100)  # keypad 4
            self.assertEqual(app.session.rows[0]["speaker"], "BAE")
            press(88, 8 | 4)  # Ctrl+X
            self.assertEqual(app.session.rows[0]["speaker"], "BAE")
            press(88)
            self.assertEqual(app.session.rows[0]["speaker"], "Skip")
            press(90, 0)  # Z without Num Lock
            self.assertEqual(app.session.rows[0]["speaker"], "BAE")
