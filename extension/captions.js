// Each slot represents one utterance. Only revisions of that utterance can
// change its text. This class uses an injected clock to make timing testable.
class CaptionWindow {
  constructor() { this.reset(); }
  reset() {
    this.visible = [];
    this.waiting = [];
    this.last = 0;
    this.closed = 0;
  }

  push(message, now) {
    const {seq, text, final} = message;
    if (message.colorOnly) {
      const item = [...this.visible, ...this.waiting].find(x => x.seq === seq);
      if (item && item.speaker == null && (item.expire == null || item.expire > now))
        item.speaker = message.speaker;
      return;
    }
    if (!text || !Number.isInteger(seq) || seq < this.last || seq <= this.closed) return;
    let item = [...this.visible, ...this.waiting].find(x => x.seq === seq);
    if (!item) {
      this.last = seq;
      // The scheduled cue has already waited in the audio buffer.
      if(message.scheduled && this.visible.length>=2)this.visible.shift();
      // Only a new cue gets a deadline. Revisions must not restart the wait.
      item = {seq, shown: null, deadline: now + 500};
      this.waiting.push(item);
      // Bound accumulated delay if people speak faster than two slots allow.
      if (this.waiting.length > 3) this.waiting.shift();
    }
    if (item.final) return;
    if (message.speaker != null) item.speaker ??= message.speaker;
    item.final = final;
    if (final) this.closed = seq;
    item.next = {text};
    this.tick(now);
  }

  tick(now) {
    let wake = Infinity;
    const paint = item => {
      const msg = item.next;
      if (!msg) return;
      if (item.shown && !item.final && now < item.changed + 950) {
        wake = Math.min(wake, item.changed + 950);
        return;
      }
      item.next = null;
      item.shown = msg;
      item.changed = now;
      // Start the reading time when the final actually becomes visible.
      const hold = Math.min(4400, Math.max(2200, 850 + [...msg.text].length * 115));
      item.release = now + (item.final ? hold : 0);
      item.expire = now + (item.final ? Math.max(3200, hold) : 5200);
    };
    this.visible.forEach(paint);
    this.visible = this.visible.filter(item => item.expire > now);
    while (this.waiting.length) {
      if (this.visible.length >= 2) {
        // Preserve reading time unless a queued cue would become stale.
        const due = Math.min(this.visible[0].release, this.waiting[0].deadline);
        if (due > now) {
          wake = Math.min(wake, due);
          break;
        }
        this.visible.shift();
      }
      const item = this.waiting.shift();
      paint(item);
      this.visible.push(item);
    }
    return Math.min(wake, ...this.visible.map(item => item.expire));
  }
}
