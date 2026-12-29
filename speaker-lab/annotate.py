"""Windows desktop interface for offline speaker annotation."""
from concurrent.futures import ThreadPoolExecutor
import os
import time
import tkinter as tk
from tkinter import ttk, messagebox
import winsound

from offline import ROOT, LABELS, Session, scan, wav


def stamp(ms):
    return f"{ms//60000:02d}:{ms//1000%60:02d}.{ms%1000:03d}"


class App:
    def __init__(self, win):
        self.win = win
        win.title("聽幕  /  離線語者標註")
        win.geometry("930x680")
        win.minsize(810, 550)
        win.configure(bg="#111827")
        win.option_add("*Font", ("Microsoft JhengHei UI", 11))
        self.pool = ThreadPoolExecutor(1)
        self.session = self.started = None
        self.i = 0
        self.undo = []
        self.keys = set()
        self.status = tk.StringVar(value="將錄音放入成員資料夾或 Mixed，再按重新掃描。")
        self.progress = tk.StringVar()
        def bar():
            box = tk.Frame(win, bg="#111827")
            box.pack(fill="x", padx=18, pady=5)
            return box

        def button(box, title, fn, accent=False):
            b = tk.Button(box, text=title, command=fn, relief="flat", padx=9, pady=6,
                          bg="#6ee7cd" if accent else "#29364c",
                          fg="#102136" if accent else "white", takefocus=False)
            b.pack(side="left", padx=3)
            return b

        def label(box, **kw):
            tk.Label(box, bg="#111827", fg="#dbeafe", anchor="w", **kw).pack(side="left")

        box = bar()
        label(box, text="聽幕   /   語者標註     ", font=("Microsoft JhengHei UI", 16, "bold"))
        button(box, "錄音資料夾", lambda: os.startfile(ROOT / "replays"))
        button(box, "重新掃描", self.refresh)
        button(box, "查看 JSON", lambda: self.session and os.startfile(self.session.folder))
        button(box, "分類音檔", lambda: self.session and os.startfile(ROOT / self.session.split))
        box = bar()
        self.open_button = button(box, "分析／繼續", self.open, True)
        self.files = ttk.Combobox(box, state="readonly")
        self.files.pack(fill="x", expand=True, padx=6, pady=6)
        label(bar(), textvariable=self.status)
        label(bar(), textvariable=self.progress)
        box = bar()
        for i, name in enumerate(LABELS):
            button(box, ("X  略過" if i==8 else f"{i+1}  {name}"), lambda n=name:self.mark(n))
        box = bar()
        button(box, "空白  播放／暫停", self.toggle)
        button(box, "R  重播", self.play)
        button(box, "N  下一個待審", self.next)
        button(box, "S  從游標切開", self.split)
        button(box, "Z  復原", self.restore)
        button(box, "上一段", lambda:self.select(self.i-1))
        button(box, "下一段", lambda:self.select(self.i+1))
        self.slider = tk.Scale(win, orient="horizontal", showvalue=False, resolution=20,
                               bg="#111827", troughcolor="#31435d", activebackground="#6ee7cd",
                               highlightthickness=0, bd=0, sliderlength=15)
        self.slider.pack(fill="x", padx=20)
        self.slider.bind("<ButtonPress-1>", lambda e:self.stop())
        table = tk.Frame(win)
        table.pack(fill="both", expand=True, padx=20, pady=12)
        self.list = ttk.Treeview(table, columns=("n","a","b","len","name","output"),
                                 show="headings", selectmode="browse")
        for k, title, width in zip(self.list["columns"], ["段落","起點","終點","長度","說話者","輸出"],
                                    [55,120,120,80,115,155]):
            self.list.heading(k, text=title)
            self.list.column(k, width=width, anchor="center")
        scroll = ttk.Scrollbar(table, command=self.list.yview)
        self.list.configure(yscrollcommand=scroll.set)
        scroll.pack(side="right", fill="y")
        self.list.pack(fill="both", expand=True)
        self.list.bind("<ButtonRelease-1>", self.clicked)
        self.list.bind("<Return>", lambda e:self.select(int(self.list.focus() or 0)))
        win.bind("<KeyPress>", self.key)
        win.bind("<KeyRelease>", lambda e:self.keys.discard(e.keycode))
        win.bind("<FocusOut>", lambda e:self.keys.clear())
        win.protocol("WM_DELETE_WINDOW", self.close)
        self.refresh()
        win.update_idletasks()
        win.minsize(min(win.winfo_reqwidth(), win.winfo_screenwidth()-40), 550)
        self.tick()

    def refresh(self):
        self.paths = scan()
        self.files["values"] = [str(p.relative_to(ROOT/"replays")) for p in self.paths]
        if self.paths:
            self.files.current(0)
        else:
            self.files.set("尚無錄音")

    def open(self):
        index = self.files.current()
        if index < 0:
            return
        self.stop()
        self.session = None
        self.undo.clear()
        self.list.delete(*self.list.get_children())
        self.progress.set("")
        self.status.set("正在解碼、偵測語音並建立檔案，長錄音請稍候…")
        self.open_button.config(state="disabled")
        task = self.pool.submit(Session, self.paths[index])
        def done():
            if not task.done():
                return self.win.after(100, done)
            self.open_button.config(state="normal")
            try:
                self.session = task.result()
            except Exception as exc:
                self.status.set("分析失敗，請確認檔案及磁碟空間")
                return messagebox.showerror("分析失敗", str(exc))
            self.draw()
            self.win.focus_set()
            if self.session.rows:
                self.select(self.pending(0) or 0, False)
                self.status.set("已自動儲存。按空白鍵試聽，按數字鍵標註。")
            else:
                self.status.set("沒有偵測到語音")
        done()

    def draw(self, full=True):
        s = self.session
        if full:
            self.list.delete(*self.list.get_children())
        for i in (range(len(s.rows)) if full else [self.i]):
            r = s.rows[i]
            a,b = r["start_ms"],r["end_ms"]
            output = (r["wav"] or "—").split("/")[0]
            if output == "excluded":
                output = "另存 · 短句或其他"
            values = (i+1, stamp(a), stamp(b), f"{(b-a)/1000:.2f}s",r["speaker"] or "待審",output)
            if full:
                self.list.insert("", "end", iid=str(i), values=values)
            else:
                self.list.item(str(i), values=values)
        pending = sum(r["speaker"] is None for r in s.rows)
        ready = sum((r["wav"] or "").startswith(s.split+"/") for r in s.rows)
        self.progress.set(f"{len(s.rows)} 段   ·   待審 {pending}   ·   {s.split} 已輸出 {ready}   |   {s.source}")

    def active(self):
        return self.session and self.session.rows

    def clicked(self, e):
        item = self.list.identify_row(e.y)
        if item:
            self.list.focus_set()
            self.select(int(item))

    def select(self, i, play=True):
        if not self.active() or not 0 <= i < len(self.session.rows):
            return
        self.stop()
        self.i = i
        self.list.selection_set(str(i))
        self.list.focus(str(i))
        self.list.see(str(i))
        r = self.session.rows[i]
        self.slider.config(to=r["end_ms"]-r["start_ms"])
        self.slider.set(0)
        if play:
            self.play()

    def stop(self):
        if self.started is not None:
            winsound.PlaySound(None, 0)
            self.started = None

    def play(self, offset=0):
        if not self.active():
            return
        self.stop()
        path = self.session.folder / "preview.wav"
        pcm = self.session.read(self.session.rows[self.i])
        if offset*32 >= len(pcm):
            offset = 0
        wav(path, pcm[offset*32:])
        winsound.PlaySound(str(path), winsound.SND_FILENAME | winsound.SND_ASYNC | winsound.SND_NODEFAULT)
        self.started = time.monotonic()-offset/1000
        self.status.set(f"正在播放第 {self.i+1} 段，按數字標註，X 略過")

    def toggle(self):
        if self.started is None:
            self.play(self.slider.get())
        else:
            self.stop()
            self.status.set("暫停，拖動游標後可切段")

    def tick(self):
        if self.started is not None:
            ms = int((time.monotonic()-self.started)*1000)
            self.slider.set(ms)
            if ms >= self.slider.cget("to"):
                self.started = None
                self.status.set("已播完，按 R 重播")
        self.win.after(35, self.tick)

    def pending(self, start):
        rows = self.session.rows
        return next((j for j in list(range(start,len(rows)))+list(range(start))
                     if rows[j]["speaker"] is None), None)

    def next(self):
        if self.active():
            j = self.pending(self.i+1)
            if j is not None:
                return self.select(j)
            self.status.set("全部完成，JSON 和分類音檔已儲存")

    def edit(self, new):
        self.stop()
        old = self.session.replace(self.i, 1, new)
        self.undo.append((self.i, len(new), old))
        self.draw(len(new)!=1)

    def mark(self, name):
        if not self.active():
            return
        if self.session.rows[self.i]["speaker"] and self.session.default is None and self.started is None and self.slider.get() == 0:
            self.status.set("此段已有標註，請先按 R 重播再改標")
            return
        self.edit([dict(self.session.rows[self.i], speaker=name)])
        self.slider.set(0)
        self.next()

    def split(self):
        if not self.active():
            return
        r = self.session.rows[self.i]
        a,b = r["start_ms"], r["end_ms"]
        mid = a+self.slider.get()
        if min(mid-a,b-mid)<200:
            return self.status.set("切點兩側各需至少 0.2 秒")
        self.edit([dict(start_ms=x,end_ms=y,speaker=None) for x,y in [(a,mid),(mid,b)]])
        self.select(self.i)

    def restore(self):
        if self.undo:
            self.stop()
            i,n,old = self.undo.pop()
            self.session.replace(i,n,old)
            self.draw()
            self.select(i, False)
            self.status.set("已復原並儲存")

    def key(self, e):
        # Windows Tk uses Mod1 (0x08) for Num Lock and 0x20000 for Alt.
        ctrl_or_alt = 0x0004 | 0x20000
        if e.state & ctrl_or_alt or e.keycode in self.keys:
            return
        self.keys.add(e.keycode)
        k = e.keysym.lower().removeprefix("kp_")
        if k in list("12345678"):
            self.mark(LABELS[int(k)-1])
        elif k in ("space","s","x","z","r","n"):
            {"space":self.toggle,"s":self.split,"x":lambda:self.mark("Skip"),
             "z":self.restore,"r":self.play,"n":self.next}[k]()
        else:
            return
        return "break"

    def close(self):
        self.stop()
        self.win.destroy()


if __name__ == "__main__":
    window = tk.Tk()
    App(window)
    window.mainloop()
