import { View, div } from "gpui-kit";
import { checking, closeOverlay, focused, nextCommand, panes, props, run, setShared, terminals } from "herdr";

// tmux-like copy mode with vi keys, opened by tmux-prefix (Ctrl+A Enter).
// Nothing is drawn: the overlay is an invisible 1×1 popup (mod.json: frame
// "none") that holds the keyboard for as long as copy mode lasts. It publishes
// shared "copy-mode" ({terminal, pane, mode, end, from_bottom, total, history})
// for the status bar's COPY chip and the pane header's [from_bottom/history]
// position. `copy-mode.<key>` commands press keys too (herdr-app do copy-mode.j).
//
// Herdr has selection commands but no copy-mode cursor, so a one-cell
// selection is the cursor:
// - cursor (before v / V): we track the position ourselves and terminal.select
//   it, scrolling the view ourselves (select doesn't move the view);
// - char (v) and line (V): the anchor stays and motions move the selection's
//   end with terminal.adjust_selection, whose view follows the end.
// Selection reads lag one tick behind commands, so the end is read when the
// next key arrives, or on a short timer.
//
// Herdr's line mode turns into a character selection once the end moves, so
// V keeps whole lines itself: the anchor sits at the start of its line when the
// end is below it (at the end when above), and every motion is followed by
// line_end (line_start).

const MOTIONS = {
  h: "left", j: "down", k: "up", l: "right",
  left: "left", down: "down", up: "up", right: "right",
  0: "line_start", "^": "line_start", $: "line_end",
  g: "home", G: "end",
  "ctrl-b": "page_up", "ctrl-f": "page_down",
  "ctrl-u": "half_up", "ctrl-d": "half_down",
};
const EXIT = ["q", "escape", "ctrl-c"];
const TICK = 16;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
// Where adjust_selection leaves a view at `offset` once the end is on `row`:
// it scrolls only as far as it must to show the end.
const follow = (offset, row, len) => (row < offset ? row : row >= offset + len ? row - len + 1 : offset);

export default class CopyMode extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.mode = "cursor";
    this.count = "";
    this.ready = false;
    if (checking()) return;
    const f = focused();
    this.terminal = f?.terminal ?? null;
    this.pane = f?.pane ?? null;
    if (!this.terminal) return this.exit();
    // Start at the program's cursor, like tmux; if the view is scrolled away
    // from it (the wheel), at the start of the view's last line instead.
    run("terminal.select", { terminal: this.terminal, at: "cursor" });
    cx.timer.after(TICK, (cx) => {
      const { total, offset, len } = this.info();
      this.cur = this.end() ?? { row: total - 1, col: 0 };
      if (this.cur.row < offset || this.cur.row >= offset + len) {
        this.cur = { row: Math.min(total - 1, offset + len - 1), col: 0 };
        this.select(this.cur);
      }
      this.ready = true;
      this.publish(cx);
    });
    // `copy-mode.<key>` commands press that key ("copy-mode.j", "copy-mode.ctrl-b"),
    // from keys.json's mod:copy-mode section or `herdr-app do`.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        this.press(String(command).replace(/^copy-mode\./, ""), cx);
      }
    });
  }

  // Called once when the overlay goes (q, Esc, a click elsewhere): like tmux,
  // drop the selection and go back to the bottom.
  async close() {
    if (!this.terminal) return;
    run("terminal.clear_selection", { terminal: this.terminal });
    run("terminal.scroll", { terminal: this.terminal, to: "bottom" });
    setShared("copy-mode", null);
  }

  exit() {
    if (this.leaving) return;
    this.leaving = true;
    closeOverlay(props().overlay);
  }

  info() {
    const term = terminals().find((t) => t.address === this.terminal);
    const scroll = panes().find((p) => p.pane === this.pane)?.scroll;
    const rows = term?.rows ?? 24;
    return {
      cols: term?.cols ?? 80,
      total: scroll?.total ?? rows,
      offset: scroll?.offset ?? 0,
      len: scroll?.len ?? rows,
      from_bottom: scroll?.from_bottom ?? 0,
    };
  }

  end() {
    return terminals().find((t) => t.address === this.terminal)?.selection?.end ?? null;
  }

  select(at, mode = "cell") {
    run("terminal.select", { terminal: this.terminal, at, mode });
  }

  adjust(direction, times = 1) {
    for (let i = 0; i < times; i++) run("terminal.adjust_selection", { terminal: this.terminal, direction });
  }

  // The position shown in the pane header, once the last commands have applied
  // (fixLines runs a tick after a key and sends more).
  publish(cx) {
    cx.timer.after(TICK * 3, () => {
      const { total, len, from_bottom } = this.info();
      setShared("copy-mode", { terminal: this.terminal, pane: this.pane, mode: this.mode, end: this.end(), from_bottom, total, history: Math.max(0, total - len) });
    });
  }

  // Back to a one-cell cursor where the selection ends now.
  collapse() {
    this.cur = this.end() ?? this.cur;
    this.mode = "cursor";
    this.select(this.cur);
  }

  moveCursor(motion, n, cx) {
    const { cols, total, offset, len } = this.info();
    let { row, col } = this.cur;
    let scroll = 0;
    const half = Math.max(1, Math.floor(len / 2));
    switch (motion) {
      case "left": col -= n; break;
      case "right": col += n; break;
      case "up": row -= n; break;
      case "down": row += n; break;
      case "line_start": col = 0; break;
      case "home": row = 0; col = 0; break;
      case "end": row = total - 1; col = 0; break;
      case "page_up": row -= len * n; scroll = -len * n; break;
      case "page_down": row += len * n; scroll = len * n; break;
      case "half_up": row -= half * n; scroll = -half * n; break;
      case "half_down": row += half * n; scroll = half * n; break;
      case "line_end":
        // The line's length isn't known here: let Herdr find its end, then
        // collapse back to one cell there.
        this.select(this.cur);
        this.adjust("line_end");
        this.syncing = true;
        cx.timer.after(TICK, () => this.sync());
        return;
    }
    row = clamp(row, 0, total - 1);
    col = clamp(col, 0, cols - 1);
    const maxOffset = Math.max(0, total - len);
    let target = clamp(offset + scroll, 0, maxOffset);
    if (row < target) target = row;
    else if (row >= target + len) target = row - len + 1;
    target = clamp(target, 0, maxOffset);
    if (target !== offset) run("terminal.scroll", { terminal: this.terminal, lines: target - offset });
    this.cur = { row, col };
    this.select(this.cur);
  }

  sync() {
    if (!this.syncing) return;
    this.syncing = false;
    this.collapse();
  }

  moveSelection(motion, n, cx) {
    const { len, total, offset } = this.info();
    const half = Math.max(1, Math.floor(len / 2));
    const pages = { half_up: -half, half_down: half, page_up: -len, page_down: len };
    if (motion in pages) {
      // Like tmux, (half) pages move the view with the end, which keeps its
      // place on screen. adjust_selection only scrolls as far as it must to
      // show the end, so work out where that leaves the view and scroll the rest.
      const k = pages[motion] * n;
      const from = (this.end() ?? this.cur).row;
      const to = clamp(from + k, 0, total - 1);
      if (motion === "half_up" || motion === "half_down") this.adjust(k < 0 ? "up" : "down", Math.abs(k));
      else this.adjust(motion, n);
      const followed = follow(offset, to, len);
      const target = clamp(offset + k, 0, Math.max(0, total - len));
      if (target !== followed) run("terminal.scroll", { terminal: this.terminal, lines: target - followed });
    } else if (this.mode === "line" && (motion === "line_start" || motion === "line_end")) return;
    else this.adjust(motion, n);
    // adjust's "end" stops at the last line with text and shows it at the
    // bottom of the view only if needed; tmux's G shows the bottom.
    if (motion === "end") run("terminal.scroll", { terminal: this.terminal, to: "bottom" });
    if (this.mode !== "line") return;
    this.adjust(this.side === "down" ? "line_end" : "line_start");
    // Moving past the anchor's line flips which end of it the anchor sits on.
    cx.timer.after(TICK, () => this.fixLines());
  }

  fixLines() {
    if (this.mode !== "line") return;
    const end = this.end();
    if (!end) return;
    const side = end.row >= this.anchor ? "down" : "up";
    if (side === this.side) return;
    this.side = side;
    const { cols, total, offset, len } = this.info();
    // Rebuild the selection from the anchor; the walk back to the end drags
    // the view along (the anchor may be off screen), so put the view back after.
    this.select({ row: this.anchor, col: side === "down" ? 0 : cols - 1 });
    let view = offset;
    if (end.row === 0 || end.row === total - 1) {
      this.adjust(end.row === 0 ? "home" : "end");
      view = follow(view, end.row, len);
    } else {
      const step = side === "down" ? 1 : -1;
      for (let row = this.anchor + step; row !== end.row + step; row += step) view = follow(view, row, len);
      this.adjust(side, Math.abs(end.row - this.anchor));
    }
    this.adjust(side === "down" ? "line_end" : "line_start");
    if (view !== offset) run("terminal.scroll", { terminal: this.terminal, lines: offset - view });
  }

  startChar() {
    if (this.mode !== "cursor") this.cur = this.end() ?? this.cur;
    this.mode = "char";
    this.select(this.cur);
  }

  startLine() {
    if (this.mode !== "cursor") this.cur = this.end() ?? this.cur;
    this.mode = "line";
    this.anchor = this.cur.row;
    this.side = "down";
    this.select({ row: this.cur.row, col: 0 });
    this.adjust("line_end");
  }

  copy() {
    if (this.mode === "cursor") return false;
    run("terminal.copy");
    return true;
  }

  keyName(e) {
    const m = e.modifiers;
    const plain = !m.control && !m.alt && !m.platform;
    const ctrl = m.control && !m.alt && !m.platform && !m.shift;
    const printable = typeof e.key_char === "string" && e.key_char >= " ";
    if (plain) return printable ? e.key_char : (m.shift && e.key.length === 1 ? e.key.toUpperCase() : e.key);
    if (ctrl) return `ctrl-${e.key.toLowerCase()}`;
    return null;
  }

  key(e, cx) {
    cx.stop_propagation();
    this.press(this.keyName(e), cx);
  }

  press(key, cx) {
    if (EXIT.includes(key)) return this.exit();
    if (!this.ready || !key) return;
    if (this.syncing) this.sync();
    // A count before a motion, as in tmux: 5j.
    if (/^[1-9]$/.test(key) || (key === "0" && this.count)) {
      this.count += key;
      return;
    }
    const n = Math.min(Number(this.count) || 1, 10000);
    this.count = "";
    const motion = MOTIONS[key];
    if (motion) {
      if (this.mode === "cursor") this.moveCursor(motion, n, cx);
      else this.moveSelection(motion, n, cx);
    } else if (key === "v") {
      if (this.mode === "char") this.collapse();
      else this.startChar();
    } else if (key === "V") {
      if (this.mode === "line") this.collapse();
      else this.startLine();
    } else if (key === "y") {
      // Like this person's tmux: copy, drop the selection, stay in copy mode.
      if (this.copy()) this.collapse();
    } else if (key === "enter") {
      this.copy();
      return this.exit();
    } else {
      return;
    }
    this.publish(cx);
  }

  render() {
    // Leave when the keyboard's terminal changes under us (another pane, tab or space).
    if (this.ready && !this.leaving && focused()?.terminal !== this.terminal) this.exit();
    return div().id("copy-mode").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w(1).h(1);
  }
}
