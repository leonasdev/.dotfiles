import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, focused, hc, nextCommand, openOverlay, panes, props, run, shared, spaces, theme } from "herdr";

// Ctrl+A, then a key. Nothing is drawn: the overlay is an invisible 1×1 popup
// (mod.json: frame "none") that only exists to catch the next key.
// Ctrl+A ? opens another copy with props {list: true} as a dialog: the key
// bindings, like tmux's list-keys; any key closes it.
// Each binding is [key, label, command, args, repeatable]; command can also be a
// function that does the work itself. Only repeatable
// actions start a timer: the first key after Ctrl+A can take as long as you like.
const REPEAT_MS = 500;
const BINDINGS = [
  ["c", "New tab", "tab.new"],
  // args can be a function, evaluated at the key press: on the focused space's machine.
  ["ctrl-c", "New space", "space.new", () => ({ machine: currentMachine() ?? "" })],
  ["'", "Split right", "pane.split", { direction: "right" }],
  ['"', "Split down", "pane.split", { direction: "down" }],
  ["x", "Close pane", "pane.close"],
  ["n", "Next tab", "tab.next"],
  ["p", "Previous tab", "tab.prev"],
  ["h", "Focus left", () => goPane("left")],
  ["j", "Focus down", () => goPane("down")],
  ["k", "Focus up", () => goPane("up")],
  ["l", "Focus right", () => goPane("right")],
  // Down / up the sidebar's tabs, across spaces and machines.
  ["ctrl-j", "Next tab in the sidebar", "tab.select", () => ({ id: sidebarTab(1) }), true],
  ["ctrl-k", "Previous tab in the sidebar", "tab.select", () => ({ id: sidebarTab(-1) }), true],
  ["m", "Zoom pane", "pane.zoom"],
  ["enter", "Copy mode", "mod.open", { name: "copy-mode" }],
  ["?", "List key bindings", () => openList()],
  ...Array.from({ length: 10 }, (_, i) => [String(i), `Tab ${i === 0 ? 10 : i}`, "tab.select", { index: i === 0 ? 10 : i }]),
];

// The tab `step` places from the shown one in the sidebar's list, wrapping around.
// leonasdev-sidebar publishes that list (shared "sidebar.tabs": folded spaces left out);
// without it, every space's tabs in order, this computer first.
function sidebarTab(step) {
  let order = shared("sidebar.tabs");
  if (!Array.isArray(order) || !order.length) {
    const byMachine = (s) => (s.machine ? `1${s.machine}` : "0");
    order = [...spaces()].sort((a, b) => byMachine(a).localeCompare(byMachine(b)) || a.index - b.index)
      .flatMap((s) => (s.tabs ?? []).map((t) => t.id));
  }
  const at = order.indexOf(focused()?.tab);
  if (at < 0) return order[0];
  return order[(at + step + order.length) % order.length];
}

// Like tmux's select-pane: moving to another pane ends the zoom. Move first:
// right after an unzoom, pane.go still sees the zoomed layout (one pane, no
// neighbours) and goes nowhere. Moving while zoomed takes the zoom along, so
// pane.zoom on the now-focused pane then ends it.
function goPane(direction) {
  const tab = focused()?.tab;
  const zoomed = tab && panes().some((p) => p.tab === tab && p.zoomed);
  run("pane.go", { direction });
  if (zoomed) run("pane.zoom");
}

function currentMachine() {
  const id = focused()?.space;
  return spaces().find((s) => s.id === id)?.machine ?? null;
}

// A BINDINGS key as tmux writes it: C-j, Enter.
function keyLabel(key) {
  if (key.startsWith("ctrl-")) return `C-${key.slice(5)}`;
  return key.length > 1 ? key[0].toUpperCase() + key.slice(1) : key;
}

// The list's rows: the prefix itself, then BINDINGS with the digits as one row.
function listRows() {
  const rows = [["C-a", "Send C-a to the program", false]];
  for (const [key, label, , , repeatable] of BINDINGS) {
    if (/^\d$/.test(key)) continue;
    rows.push([keyLabel(key), label, repeatable]);
  }
  rows.push(["0–9", "Tab 1–10 (0 is 10)", false]);
  return rows;
}

// A dialog needs its size: 22px rows under a title, with 14px padding.
function openList() {
  openOverlay({ mod: "tmux-prefix", props: { list: true }, kind: "dialog", width: 380, height: listRows().length * 22 + 56 });
}

function forwardKey(e, key) {
  if (["enter", "tab", "backspace", "left", "right", "up", "down", "space"].includes(e.key)) return e.key;
  if (key === " ") return "space";
  if (/^[A-Z]$/.test(key)) return `shift+${key.toLowerCase()}`;
  if (key.length === 1 && "abcdefghijklmnopqrstuvwxyz0123456789`\\[],=-.';/".includes(key)) return key === "\\" ? "backslash" : key;
  return null;
}

export default class TmuxPrefix extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.list = Boolean(props()?.list);
    if (this.list) return;
    this.repeat = false;
    this.generation = 0;
    // The mod-specific key binding beats the global opener while we're open.
    cx.spawn(async (cx) => {
      for (;;) {
        await nextCommand();
        this.prefix(cx);
      }
    });
  }

  dismiss() {
    closeOverlay(props().overlay);
  }

  send(key, cx) {
    this.generation++;
    const terminal = focused()?.terminal;
    if (!terminal) return this.dismiss();
    // hc starts its subprocess at the call, before closing cancels this view's tasks.
    const pending = hc(["keys", terminal, key]);
    cx.spawn(async () => {
      const result = await pending;
      if (result.code !== 0) console.log(`tmux-prefix: ${result.stderr}`);
    });
    this.dismiss();
  }

  sendPrefix(cx) {
    this.send("ctrl+a", cx);
  }

  // Ctrl+A while open. Like tmux: during a repeat window it starts a fresh
  // prefix (no timeout); right after the first prefix it sends a literal Ctrl+A.
  // One press can arrive both as a key event and as the mod:tmux-prefix
  // binding's command, so a second report within 50 ms is ignored.
  prefix(cx) {
    const now = Date.now();
    if (now - (this.lastPrefix ?? 0) < 50) return;
    this.lastPrefix = now;
    if (this.repeat) {
      this.repeat = false;
      this.generation++; // cancels the pending repeat timeout
      return;
    }
    this.sendPrefix(cx);
  }

  key(e, cx) {
    cx.stop_propagation();
    if (this.list) return this.dismiss();
    const m = e.modifiers;
    if (e.key === "escape") return this.dismiss();
    if (m.control && e.key === "a") return this.prefix(cx);
    const plain = !m.control && !m.alt && !m.platform;
    // Ctrl+letter bindings are written "ctrl-j" in BINDINGS.
    const ctrl = m.control && !m.alt && !m.platform && !m.shift;
    // Printable keys match by the character they type ("%", "J"); others (enter,
    // tab, arrows) by their name, even if they report a control character.
    const printable = typeof e.key_char === "string" && e.key_char >= " ";
    const key = plain ? (printable ? e.key_char : (m.shift && e.key.length === 1 ? e.key.toUpperCase() : e.key)) : ctrl ? `ctrl-${e.key.toLowerCase()}` : e.key;
    const binding = (plain || ctrl) && BINDINGS.find((b) => b[0] === key);
    if (!binding) {
      const forwarded = this.repeat && plain && forwardKey(e, key);
      if (forwarded) return this.send(forwarded, cx);
      return this.dismiss();
    }
    const [, , command, args = {}, repeatable = false] = binding;
    if (!repeatable) this.dismiss();
    if (typeof command === "function") command();
    else run(command, typeof args === "function" ? args() : args);
    if (repeatable) {
      this.repeat = true;
      const generation = ++this.generation;
      cx.timer.after(REPEAT_MS, () => {
        if (this.generation === generation) this.dismiss();
      });
    }
  }

  render() {
    if (this.list) return this.renderList();
    return div().id("tmux-prefix").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w(1).h(1);
  }

  renderList() {
    const t = theme();
    return v_flex().id("tmux-prefix-list").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .size_full().p(14).gap(10).bg(t.popover).text_color(t.foreground).text_size(12)
      .child(h_flex().justify_between()
        .child(div().font_semibold().child("Ctrl+A key bindings"))
        .child(div().text_color(t.dim).child("any key closes")))
      .child(v_flex().children(listRows().map(([key, label, repeatable]) =>
        h_flex().h(22).items_center().gap(12)
          .child(div().w(44).flex_none().font_semibold().text_color(t.accent).child(key))
          .child(div().flex_1().truncate().child(label))
          .when(repeatable, (el) => el.child(div().flex_none().text_color(t.dim).child("repeat"))))));
  }
}
