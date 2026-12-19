from inspect_run import spans


def cues(events, rows):
    """First-pass timing only. Caller passes exclusively observations already received."""
    starts = [a for a, b in spans(rows)]
    inputs = [t for t, k, s, f in events if k == "inp" and s.strip()]
    groups = []
    pending = None
    for t, k, s, finished in events:
        if k != "out":
            continue
        for c in s:
            if pending and t - pending["last"] > 1800:
                pending = None
            if not pending:
                if c.isspace():
                    continue
                # Empirical timing prior from the calibration clip. Monotonic, no FIFO
                # consumption of VAD events that Gemini may have skipped.
                anchor = min(inputs, key=lambda x: abs(x - (t - 500)), default=t - 350)
                estimate = anchor - 1550 if t - 1300 <= anchor <= t else t - 1900
                floor = groups[-1]["start"] + 350 if groups else 0
                near = [a for a in starts if a >= floor and abs(a - estimate) <= 600]
                start = (
                    min(near, key=lambda a: abs(a - estimate))
                    if near
                    else max(floor, estimate)
                )
                pending = dict(
                    start=start,
                    first=t,
                    last=t,
                    text="",
                    vad=bool(near),
                    complete=False,
                )
                groups.append(pending)
            pending["text"] += c
            pending["last"] = t
            if c in "。！？!?\n" or len(pending["text"]) >= 38:
                pending["complete"] = True
                pending = None
        if pending and finished:
            pending["complete"] = True
            pending = None
    return groups
