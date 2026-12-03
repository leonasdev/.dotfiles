import { View, div } from "gpui-kit";
import { closeOverlay, focused, hc, nextCommand, panes, props, run, shared, spaces } from "herdr";

// Ctrl+A, then a key. Nothing is drawn: the overlay is an invisible 1×1 popup
// (mod.json: frame "none") that only exists to catch the next key.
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
    return div().id("tmux-prefix").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w(1).h(1);
  }
}
