import { View, div } from "gpui-kit";
import { checking, closeOverlay, focused, nextCommand, panes, props, run, setShared, terminalRows, terminals } from "herdr";

// tmux-like copy mode with vi keys, opened by tmux-prefix (Ctrl+A Enter).
// Only q leaves; Escape (or Ctrl+C) cancels what's going on: a search being
// typed, or a selection (back to the plain cursor).
// Nothing is drawn: the overlay is an invisible 1×1 window (mod.json: frame
// "none") that holds the keyboard for as long as copy mode lasts. A window,
// not a popup: Herdr closes a popup on Escape before the mod sees it, but
// gives a window its Escape. A window doesn't close on a click beside it, so
// copy mode leaves by itself once it loses the keyboard. It publishes
// shared "copy-mode" ({terminal, pane, mode, cursor, from_bottom, total,
// history, prompt, message, found, results}) for the status bar (COPY chip,
// search prompt) and the pane header ([from_bottom/history] (12 results)). `copy-mode.<key>` commands press
// keys too (herdr-app do copy-mode.w).
//
// Herdr has no copy cursor, so a one-cell selection is the cursor. The mod
// keeps the cursor and the selection's anchor itself and shows them with one
// terminal.select {at, to}: the view follows `to`, and line mode with `to`
// covers whole rows. Word motions, line ends and search read the text with
// terminalRows (cells with their widths, and which rows wrap onto the next).

const MOTIONS = {
  h: "left", j: "down", k: "up", l: "right",
  left: "left", down: "down", up: "up", right: "right",
  0: "line_start", "^": "first_char", $: "line_end",
  w: "word_next", b: "word_prev", e: "word_end",
  W: "WORD_next", B: "WORD_prev", E: "WORD_end",
  g: "top", G: "bottom",
  H: "screen_top", M: "screen_middle", L: "screen_bottom",
  "ctrl-b": "page_up", "ctrl-f": "page_down",
  "ctrl-u": "half_up", "ctrl-d": "half_down",
};
const CANCEL = ["escape", "ctrl-c"];
const TICK = 16;
// How often to check that copy mode still has the keyboard.
const FOCUS_CHECK_MS = 250;
// Word motions give up after this many cells.
const SCAN_LIMIT = 200000;
// A search reads the history this many rows at a time, letting keys in between.
const SEARCH_STEP = 256;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
// Whether cell a comes after cell b.
const after = (a, b) => a.row > b.row || (a.row === b.row && a.col > b.col);
const sleep = (cx, ms) => new Promise((done) => cx.timer.after(ms, () => done()));

// The terminal's text, read in blocks of 128 rows and kept for one key press.
// A position is {row, i}: the i-th character of the row (a wide character is
// one character over two columns).
class Grid {
  constructor(terminal) {
    this.terminal = terminal;
    this.rows = new Map();
    this.total = terminalRows(terminal, 0, 1)?.total ?? 0;
  }

  row(r) {
    if (r < 0 || r >= this.total) return null;
    if (!this.rows.has(r)) {
      const from = r - (r % 128);
      const got = terminalRows(this.terminal, from, 128);
      if (!got) return null;
      got.rows.forEach((row, n) => {
        let col = 0;
        const chars = row.cells.map((c) => {
          const ch = { col, text: c.text, wide: c.wide };
          col += c.wide ? 2 : 1;
          return ch;
        });
        this.rows.set(from + n, { chars, wrapped: row.wrapped });
      });
    }
    return this.rows.get(r) ?? null;
  }

  // The character covering a column (the last one when the column is past them).
  at(cell) {
    const chars = this.row(cell.row)?.chars ?? [];
    let i = chars.findIndex((c) => cell.col < c.col + (c.wide ? 2 : 1));
    if (i < 0) i = Math.max(0, chars.length - 1);
    return { row: cell.row, i };
  }

  cell(pos) {
    return { row: pos.row, col: this.row(pos.row)?.chars[pos.i]?.col ?? 0 };
  }

  text(pos) {
    return this.row(pos.row)?.chars[pos.i]?.text ?? "";
  }

  // The next / previous character; `brk` when a real line break lies between
  // (not a row that wraps onto the next).
  next(pos) {
    const row = this.row(pos.row);
    if (row && pos.i + 1 < row.chars.length) return { row: pos.row, i: pos.i + 1, brk: false };
    if (!this.row(pos.row + 1)) return null;
    return { row: pos.row + 1, i: 0, brk: !row?.wrapped };
  }

  prev(pos) {
    if (pos.i > 0) return { row: pos.row, i: pos.i - 1, brk: false };
    const before = this.row(pos.row - 1);
    if (!before) return null;
    return { row: pos.row - 1, i: Math.max(0, before.chars.length - 1), brk: !before.wrapped };
  }

  blankRow(r) {
    return (this.row(r)?.chars ?? []).every((c) => !c.text.trim());
  }

  // The rows of the line `r` is on: back while the row above wraps onto it,
  // on while the row wraps onto the next.
  lineStart(r) {
    while (this.row(r - 1)?.wrapped) r--;
    return r;
  }

  lineEnd(r) {
    while (this.row(r)?.wrapped && this.row(r + 1)) r++;
    return r;
  }
}

// vi's character classes: 0 blank, 1 punctuation, 2 word characters, 3 wide
// (CJK) word characters, so 中文 and ascii words are separate words.
// For WORDs (W B E) everything not blank is one class.
function charClass(text, wide, big) {
  if (!text || !text.trim()) return 0;
  if (big) return 1;
  if (/^[\p{L}\p{N}_]/u.test(text)) return wide ? 3 : 2;
  return 1;
}

export default class CopyMode extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.mode = "cursor";
    this.count = "";
    this.ready = false;
    this.prompt = null;
    this.message = null;
    this.found = null;
    this.search = null;
    this.matches = null;
    this.hit = null;
    this.keySeq = 0;
    this.searchGen = 0;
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
      const end = terminals().find((t) => t.address === this.terminal)?.selection?.end;
      this.cur = end ?? { row: total - 1, col: 0 };
      if (this.cur.row < offset || this.cur.row >= offset + len) {
        this.cur = { row: Math.min(total - 1, offset + len - 1), col: 0 };
        this.apply();
      }
      this.ready = true;
      this.publish(cx);
    });
    // Leave once the keyboard goes elsewhere (a click on the terminal, another popup).
    cx.timer.every(FOCUS_CHECK_MS, () => {
      if (this.ready && !this.handle.is_focused()) this.exit();
    });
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

  // Show the cursor, or the selection from the anchor to it; the view follows the cursor.
  // Right after a search the cursor shows the whole match, like tmux; the next key
  // makes it one cell again.
  apply() {
    if (this.mode === "cursor" && this.hit) {
      run("terminal.select", { terminal: this.terminal, at: this.cur, to: this.hit.end });
      return;
    }
    const at = this.mode === "cursor" ? this.cur : this.anchor;
    run("terminal.select", { terminal: this.terminal, at, to: this.cur, mode: this.mode === "line" ? "line" : "cell" });
  }

  // Go to a match: show it whole, and if it was off screen, in the middle of the view.
  goToMatch(m) {
    const { total, offset, len } = this.info();
    const seen = m.row >= offset && m.row < offset + len;
    this.cur = { row: m.row, col: m.col };
    this.hit = this.mode === "cursor" ? m : null;
    this.apply();
    if (seen) return;
    // select's view follows the match's last cell as little as it must; scroll the rest.
    const to = this.hit ? m.end.row : m.row;
    const followed = to < offset ? to : to >= offset + len ? to - len + 1 : offset;
    const middle = clamp(m.row - Math.floor(len / 2), 0, Math.max(0, total - len));
    if (middle !== followed) run("terminal.scroll", { terminal: this.terminal, lines: middle - followed });
  }

  // What the status bar and the pane header show, once the view has moved.
  publish(cx) {
    cx.timer.after(TICK * 2, () => {
      const { total, len, from_bottom } = this.info();
      setShared("copy-mode", {
        terminal: this.terminal, pane: this.pane, mode: this.mode, cursor: this.cur,
        from_bottom, total, history: Math.max(0, total - len),
        prompt: this.prompt ? `${this.prompt.dir > 0 ? "/" : "?"}${this.prompt.text}` : null,
        message: this.message,
        found: this.found,
        // How many matches the last finished search has, like tmux's "(12 results)".
        results: this.search && this.matches?.text === this.search.text ? this.matches.list.length : null,
      });
    });
  }

  move(motion, n) {
    const { cols, total, offset, len } = this.info();
    const half = Math.max(1, Math.floor(len / 2));
    const pages = { page_up: -len, page_down: len, half_up: -half, half_down: half };
    let { row, col } = this.cur;
    if (motion in pages) {
      // Like tmux, (half) pages move the view with the cursor, which keeps its place on screen.
      const k = pages[motion] * n;
      run("terminal.scroll", { terminal: this.terminal, lines: k });
      this.cur = { row: clamp(row + k, 0, total - 1), col };
      return;
    }
    switch (motion) {
      case "left": col -= n; break;
      case "right": col += n; break;
      case "up": row -= n; break;
      case "down": row += n; break;
      case "top": row = 0; col = 0; break;
      case "bottom": row = total - 1; col = 0; break;
      case "screen_top": row = offset; col = 0; break;
      case "screen_middle": row = offset + Math.floor((Math.min(len, total) - 1) / 2); col = 0; break;
      case "screen_bottom": row = Math.min(total, offset + len) - 1; col = 0; break;
      default: {
        const cell = this.textMove(motion, n);
        if (!cell) return;
        ({ row, col } = cell);
      }
    }
    this.cur = { row: clamp(row, 0, total - 1), col: clamp(col, 0, cols - 1) };
  }

  // Motions that read the text.
  textMove(motion, n) {
    const grid = new Grid(this.terminal);
    let pos = grid.at(this.cur);
    switch (motion) {
      case "line_start":
        return { row: grid.lineStart(this.cur.row), col: 0 };
      case "first_char": {
        // The line's first character that isn't blank (its start if it's all blank).
        const start = { row: grid.lineStart(this.cur.row), i: 0 };
        for (let q = start; q; q = grid.next(q)) {
          if (q !== start && q.brk) break;
          if (grid.text(q).trim()) return grid.cell(q);
        }
        return grid.cell(start);
      }
      case "line_end": {
        const r = grid.lineEnd(this.cur.row);
        const chars = grid.row(r)?.chars ?? [];
        let i = chars.length - 1;
        while (i > 0 && !chars[i].text.trim()) i--;
        return { row: r, col: chars[i]?.col ?? 0 };
      }
    }
    const big = motion.startsWith("WORD");
    const step = { word_next: "next", WORD_next: "next", word_prev: "prev", WORD_prev: "prev", word_end: "end", WORD_end: "end" }[motion];
    for (let k = 0; k < n; k++) {
      const moved = this.wordMove(grid, pos, step, big);
      if (!moved) break;
      pos = moved;
    }
    return grid.cell(pos);
  }

  wordMove(grid, pos, step, big) {
    const cls = (p) => {
      const ch = grid.row(p.row)?.chars[p.i];
      return charClass(ch?.text, ch?.wide, big);
    };
    let budget = SCAN_LIMIT;
    if (step === "next") {
      // To the start of the next word; an empty line counts as a word, as in vi.
      const c = cls(pos);
      let q = grid.next(pos);
      if (c !== 0) while (q && !q.brk && cls(q) === c && budget--) q = grid.next(q);
      while (q && cls(q) === 0 && budget--) {
        if (q.brk && q.i === 0 && grid.blankRow(q.row)) return q;
        q = grid.next(q);
      }
      return q;
    }
    if (step === "end") {
      let q = grid.next(pos);
      while (q && cls(q) === 0 && budget--) q = grid.next(q);
      if (!q) return null;
      const c = cls(q);
      for (let n = grid.next(q); n && !n.brk && cls(n) === c && budget--; n = grid.next(q)) q = n;
      return q;
    }
    // prev: to the start of this word, or of the one before.
    let q = grid.prev(pos);
    while (q && cls(q) === 0 && budget--) q = grid.prev(q);
    if (!q) return null;
    const c = cls(q);
    for (let p = grid.prev(q); p && !p.brk && cls(p) === c && budget--; p = grid.prev(q)) q = p;
    return q;
  }

  // The matches in the lines that start in block b (SEARCH_STEP rows), in order.
  // Only a line with a match gets its characters mapped back to cells.
  scanBlock(b, needle, fold, total) {
    const from = b * SEARCH_STEP;
    const pre = from > 0 ? 1 : 0;
    let rows = this.readRows(from - pre, SEARCH_STEP + pre);
    // A line that starts in the block may wrap past its end.
    while (rows.length && rows[rows.length - 1].wrapped && from - pre + rows.length < total) {
      const more = this.readRows(from - pre + rows.length, 128);
      if (!more.length) break;
      rows = rows.concat(more);
    }
    const base = from - pre;
    let i = pre;
    // The block's first rows may finish a line that started above it.
    if (pre && rows[0]?.wrapped) {
      while (i < rows.length && rows[i].wrapped) i++;
      i++;
    }
    const out = [];
    while (i < rows.length && base + i < from + SEARCH_STEP) {
      let j = i;
      while (j < rows.length - 1 && rows[j].wrapped) j++;
      let text = "";
      for (let r = i; r <= j; r++) for (const c of rows[r].cells) text += c.text || " ";
      const hay = fold ? text.toLowerCase() : text;
      let at = hay.indexOf(needle);
      if (at >= 0) {
        const rowOf = [];
        const colOf = [];
        for (let r = i; r <= j; r++) {
          let col = 0;
          for (const c of rows[r].cells) {
            const s = c.text || " ";
            for (let k = 0; k < s.length; k++) {
              rowOf.push(base + r);
              colOf.push(col);
            }
            col += c.wide ? 2 : 1;
          }
        }
        for (; at >= 0; at = hay.indexOf(needle, at + 1)) {
          const last = at + needle.length - 1;
          out.push({ row: rowOf[at], col: colOf[at], end: { row: rowOf[last], col: colOf[last] } });
        }
      }
      i = j + 1;
    }
    return out;
  }

  // terminalRows reads at most 128 rows at a time.
  readRows(from, count) {
    const rows = [];
    for (let r = from; r < from + count; r += 128) {
      const got = terminalRows(this.terminal, r, Math.min(128, from + count - r));
      if (!got?.rows.length) break;
      rows.push(...got.rows);
    }
    return rows;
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

  // Typing a search: printable keys add, Backspace removes, Enter searches,
  // Escape (or Ctrl+C) drops the search.
  typePrompt(key, cx) {
    if (key === "enter") {
      const { dir, text } = this.prompt;
      this.prompt = null;
      if (text) {
        this.search = { text, dir };
        this.runSearch(dir, cx);
      }
    } else if (CANCEL.includes(key)) {
      this.prompt = null;
    } else if (key === "backspace") {
      this.prompt.text = this.prompt.text.slice(0, -1);
    } else if (key === "space") {
      this.prompt.text += " ";
    } else if (key && [...key].length === 1) {
      this.prompt.text += key;
    }
    this.publish(cx);
  }

  // Search like tmux: from the cursor, wrapping around; lower-case queries
  // ignore case (smartcase); a line that wraps is searched as one line.
  // Reading a long history takes a while (about a second for 8,000 rows), so
  // the scan runs in steps of SEARCH_STEP rows, starting at the cursor and
  // going the search's way: the cursor jumps as soon as the next match is
  // known, and the count (3/12) follows once the scan is done. A finished scan
  // is kept for n / N until the terminal's text grows.
  runSearch(dir, cx) {
    const { text } = this.search;
    const seq = this.keySeq;
    const gen = ++this.searchGen;
    const total = terminalRows(this.terminal, 0, 1)?.total ?? 0;
    const tag = `${dir > 0 ? "/" : "?"}${text}`;
    const here = { ...this.cur };
    if (this.matches?.text === text && this.matches.total === total) return this.jumpTo(this.matches.list, here, dir, tag);
    this.matches = null;
    const fold = text === text.toLowerCase();
    const needle = fold ? text.toLowerCase() : text;
    const blocks = Math.max(1, Math.ceil(total / SEARCH_STEP));
    const start = Math.min(blocks - 1, Math.floor(here.row / SEARCH_STEP));
    const found = new Map();
    let jumped = false;
    this.found = `${tag}  …`;
    cx.spawn(async (cx) => {
      for (let k = 0; k < blocks; k++) {
        if (this.leaving || gen !== this.searchGen) return;
        const b = dir > 0 ? (start + k) % blocks : (start - k + blocks) % blocks;
        const list = this.scanBlock(b, needle, fold, total);
        found.set(b, list);
        if (!jumped && this.keySeq === seq) {
          // In scan order, the first match past the cursor, or once wrapped
          // around, any match at all, is the next one.
          const wrapped = dir > 0 ? b < start : b > start;
          let pick = null;
          if (dir > 0) pick = list.find((m) => wrapped || after(m, here)) ?? null;
          else for (let i = list.length - 1; i >= 0 && !pick; i--) if (wrapped || after(here, list[i])) pick = list[i];
          if (pick) {
            jumped = true;
            this.goToMatch(pick);
            this.publish(cx);
          }
        }
        await sleep(cx, 1);
      }
      const list = [...found.keys()].sort((x, y) => x - y).flatMap((b) => found.get(b));
      this.matches = { text, total, list };
      if (this.keySeq !== seq) return; // moved on meanwhile
      if (!list.length) {
        this.found = null;
        this.message = `Search failed: ${text}`;
      } else {
        // Not jumped: the only matches were before the cursor in its own rows; wrap to them.
        if (!jumped) this.goToMatch(dir > 0 ? list[0] : list[list.length - 1]);
        const i = list.findIndex((m) => m.row === this.cur.row && m.col === this.cur.col);
        this.found = `${tag}  ${i + 1}/${list.length}`;
      }
      this.publish(cx);
    });
  }

  // n / N over a finished scan.
  jumpTo(list, here, dir, tag) {
    if (!list.length) {
      this.message = `Search failed: ${this.search.text}`;
      return;
    }
    let i = -1;
    if (dir > 0) i = list.findIndex((m) => after(m, here));
    else for (let k = list.length - 1; k >= 0 && i < 0; k--) if (after(here, list[k])) i = k;
    if (i < 0) i = dir > 0 ? 0 : list.length - 1;
    this.goToMatch(list[i]);
    this.found = `${tag}  ${i + 1}/${list.length}`;
  }

  press(key, cx) {
    this.keySeq++;
    if (this.prompt) return this.typePrompt(key, cx);
    // Any key but a search's own drops the whole-match highlight (n / N set it again).
    this.hit = null;
    if (key === "q") return this.exit();
    if (!this.ready || !key) return;
    // A search's result (3/12, or why it failed) stays until the next key.
    const hadMessage = this.message !== null || this.found !== null;
    this.message = null;
    this.found = null;
    if (CANCEL.includes(key)) {
      // Drop a count, a selection or a match's highlight; never leave.
      this.count = "";
      this.mode = "cursor";
      this.apply();
      this.publish(cx);
      return;
    }
    // A count before a motion, as in tmux: 5j, 3w.
    if (/^[1-9]$/.test(key) || (key === "0" && this.count)) {
      this.count += key;
      if (hadMessage) this.publish(cx);
      return;
    }
    const n = Math.min(Number(this.count) || 1, 10000);
    this.count = "";
    const motion = MOTIONS[key];
    if (motion) {
      this.move(motion, n);
      this.apply();
    } else if (key === "/" || key === "?") {
      this.prompt = { dir: key === "/" ? 1 : -1, text: "" };
    } else if (key === "n" || key === "N") {
      if (!this.search) return;
      this.runSearch(key === "n" ? this.search.dir : -this.search.dir, cx);
    } else if (key === "v" || key === "V") {
      const mode = key === "v" ? "char" : "line";
      // Again: drop the selection. From the other kind: switch, keeping the anchor.
      if (this.mode === mode) this.mode = "cursor";
      else {
        if (this.mode === "cursor") this.anchor = { ...this.cur };
        this.mode = mode;
      }
      this.apply();
    } else if (key === "o") {
      if (this.mode === "cursor") return;
      [this.anchor, this.cur] = [this.cur, this.anchor];
      this.apply();
    } else if (key === "y") {
      // Like this person's tmux: copy, drop the selection, stay in copy mode.
      if (!this.copy()) return;
      this.mode = "cursor";
      this.apply();
    } else if (key === "enter") {
      this.copy();
      return this.exit();
    } else {
      if (hadMessage) this.publish(cx);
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
