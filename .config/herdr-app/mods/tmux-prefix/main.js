import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, closeOverlay, focused, layout, nextCommand, openOverlay, panes, props, run, setShared, shared, spaces, theme } from "herdr";

// Ctrl+A, then a key. Nothing is drawn: the overlay is an invisible 1×1 popup
// (mod.json: frame "none") that only exists to catch the next key.
// Ctrl+A ? opens another copy with props {list: true} as a dialog: the key
// bindings, like tmux's list-keys; any key closes it.
// Each binding is [key, label, command, args, repeatable]; command can also be a
// function that does the work itself. Only repeatable
// actions start a timer: the first key after Ctrl+A can take as long as you like.
// Like tmux, only repeatable bindings act inside that window: any other key ends
// it and goes to the program, so typing right after Ctrl+A C-j isn't a binding.
const REPEAT_MS = 500;
// Set while Ctrl+A f waits for a label (read by leonasdev-sidebar).
const JUMP = "jump";
const BINDINGS = [
  ["c", "New tab", () => newTab()],
  // args can be a function, evaluated at the key press: on the focused space's machine.
  ["ctrl-c", "New space", "space.new", () => ({ machine: currentMachine() ?? "" })],
  ["'", "Split right", "pane.split", { direction: "right" }],
  ['"', "Split down", "pane.split", { direction: "down" }],
  ["x", "Close pane", "pane.close"],
  // tmux's kill-window. Herdr asks first only when it is the space's last tab.
  ["&", "Close tab", "tab.close"],
  ["n", "Next tab", "tab.next"],
  ["p", "Previous tab", "tab.prev"],
  ["h", "Focus left", () => goPane("left")],
  ["j", "Focus down", () => goPane("down")],
  ["k", "Focus up", () => goPane("up")],
  ["l", "Focus right", () => goPane("right")],
  // Like tmux's resize-pane -L/-D/-U/-R: the nearest border moves 40px that way.
  ["H", "Resize left", "pane.resize", { direction: "left" }, true],
  ["J", "Resize down", "pane.resize", { direction: "down" }, true],
  ["K", "Resize up", "pane.resize", { direction: "up" }, true],
  ["L", "Resize right", "pane.resize", { direction: "right" }, true],
  // The focused pane trades places with its neighbour that way (focus goes with it).
  ["left", "Swap pane left", "pane.swap", { direction: "left" }, true],
  ["down", "Swap pane down", "pane.swap", { direction: "down" }, true],
  ["up", "Swap pane up", "pane.swap", { direction: "up" }, true],
  ["right", "Swap pane right", "pane.swap", { direction: "right" }, true],
  // Down / up the sidebar's tabs, across spaces and machines.
  ["ctrl-j", "Next tab in the sidebar", "tab.select", () => ({ id: sidebarTab(1) }), true],
  ["ctrl-k", "Previous tab in the sidebar", "tab.select", () => ({ id: sidebarTab(-1) }), true],
  // The shown tab one place up / down in its space (no wrapping).
  ["ctrl-up", "Move tab up", () => moveTab(-1), {}, true],
  ["ctrl-down", "Move tab down", () => moveTab(1), {}, true],
  // Half a page down / up the sidebar's list, like vi's C-d / C-u: to look
  // further down it, or to bring jump labels (C-a f) into view (they work there too).
  ["ctrl-d", "Scroll sidebar down", () => scrollSidebar(1), {}, true],
  ["ctrl-u", "Scroll sidebar up", () => scrollSidebar(-1), {}, true],
  // Jumps that don't walk past other agents (so a finished one keeps its dot).
  ["space", "Next agent that needs you", () => nextAttention(), {}, true],
  ["f", "Jump to a sidebar label", "jump"],
  [";", "Last pane", () => lastPane()],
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

// Agents that need you, in the order Ctrl+A Space visits them: blocked first
// (it waits on you), then done, each oldest first. Keep in step with
// attentionQueue in leonasdev-statusbar, which previews the next one.
const NEEDS = { blocked: 0, done: 1 };
function attentionQueue() {
  return agents().filter((a) => a.status in NEEDS)
    .sort((a, b) => NEEDS[a.status] - NEEDS[b.status] || (a.since ?? Infinity) - (b.since ?? Infinity));
}

// The one after the shown agent in the queue (wrapping), else the first. Looking
// at a done agent makes it idle, so it leaves the queue: pressing again moves on.
function nextAttention() {
  const queue = attentionQueue();
  if (!queue.length) return;
  const at = queue.findIndex((a) => a.address === focused()?.terminal);
  run("agent.focus", { terminal: queue[(at + 1) % queue.length].address });
}

// Like tmux's last-pane, across tabs and spaces: leonasdev-sidebar keeps the pane
// focused before this one (shared "focus.previous").
function lastPane() {
  const prev = shared("focus.previous");
  if (!prev || !panes().some((p) => p.pane === prev.pane)) return;
  run("tab.select", { id: prev.tab });
  run("pane.focus", { pane: prev.pane });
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

// Like tmux's new-window: the new tab goes last in its space, not after the shown
// one (where tab.new puts it). tab.new shows the new tab at once, so tab.move with
// no id moves it.
function newTab() {
  const space = spaces().find((s) => s.id === focused()?.space);
  run("tab.new");
  if (space) run("tab.move", { index: (space.tabs?.length ?? 0) + 1 });
}

// leonasdev-sidebar, when it shows, makes the move itself so the rows slide there
// (as a mouse drag does); otherwise the move is just made.
function moveTab(step) {
  if (shows(layout(), "leonasdev-sidebar")) {
    run(`leonasdev-sidebar.tab-${step < 0 ? "up" : "down"}`);
    return;
  }
  const id = focused()?.tab;
  const tabs = spaces().find((s) => (s.tabs ?? []).some((c) => c.id === id))?.tabs ?? [];
  const from = tabs.findIndex((c) => c.id === id);
  const to = Math.max(0, Math.min(tabs.length - 1, from + step));
  if (from >= 0 && to !== from) run("tab.move", { id, index: to + 1 });
}

// leonasdev-sidebar scrolls its own list; other layouts have none to scroll.
function scrollSidebar(dir) {
  if (shows(layout(), "leonasdev-sidebar")) run(`leonasdev-sidebar.scroll-${dir < 0 ? "up" : "down"}`);
}

// Keys that scroll the sidebar while a jump waits for its label.
const JUMP_SCROLL = { "ctrl-d": 1, "ctrl-u": -1 };

// Whether a block in the layout shows `mod` (no hidden node on the way).
function shows(node, mod) {
  if (!node || node.hidden) return false;
  if (node.content?.mod === mod) return true;
  return (node.children ?? []).some((child) => shows(child, mod));
}

function currentMachine() {
  const id = focused()?.space;
  return spaces().find((s) => s.id === id)?.machine ?? null;
}

// A BINDINGS key as tmux writes it: C-j, Enter.
function keyLabel(key) {
  if (key.startsWith("ctrl-")) return `C-${keyLabel(key.slice(5))}`;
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

// A key typed in a repeat window (as BINDINGS writes it), in keys.json syntax
// for terminal.send_key; null for one it can't send.
function forwardKey(key) {
  if (["enter", "tab", "backspace", "left", "right", "up", "down", "space"].includes(key)) return key;
  if (/^ctrl-[a-z]$/.test(key)) return key;
  if (/^[A-Z]$/.test(key)) return `shift-${key.toLowerCase()}`;
  if (key.length === 1 && "abcdefghijklmnopqrstuvwxyz0123456789`\\[],=-.';/".includes(key)) return key;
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
    this.jumping = false;
    // Labels left over from a copy that went without closing.
    if (shared(JUMP)) setShared(JUMP, null);
    // The mod-specific key binding beats the global opener while we're open.
    // Any other tmux-prefix.<key> presses that key, as typing it would
    // (`herdr-app do tmux-prefix.f`, then `tmux-prefix.a`): how it is tested.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = String(await nextCommand()).replace(/^tmux-prefix\./, "");
        if (command === "send-prefix") this.prefix(cx);
        else this.press(command, cx);
      }
    });
  }

  dismiss() {
    closeOverlay(props().overlay);
  }

  // Closed any way (a key, Escape, a click elsewhere): the sidebar's labels go.
  close() {
    if (this.jumping) setShared(JUMP, null);
  }

  // Ctrl+A f: leonasdev-sidebar shows a label on every tab (and folded space)
  // while shared "jump" is set; the next key picks one. Labels stay with their
  // tab, so the ones you use often become muscle memory. C-d / C-u scroll the
  // sidebar meanwhile, to bring labels further down into view.
  startJump() {
    this.jumping = true;
    setShared(JUMP, true);
  }

  jump(key) {
    const target = (shared("sidebar.labels") ?? {})[key];
    this.dismiss();
    if (!target) return;
    if (target.kind === "tab") run("tab.select", { id: target.id });
    else if (target.kind === "space") run("space.select", { id: target.id });
  }

  // Types a key into the focused terminal (keys.json syntax), as typing it
  // would, in the terminal's current keyboard mode.
  send(key) {
    this.generation++;
    const terminal = focused()?.terminal;
    if (terminal) run("terminal.send_key", { terminal, keys: key });
    this.dismiss();
  }

  sendPrefix() {
    this.send("ctrl-a");
  }

  // Ctrl+A while open. Like tmux: during a repeat window it starts a fresh
  // prefix (no timeout); right after the first prefix it sends a literal Ctrl+A.
  // One press can arrive both as a key event and as the mod:tmux-prefix
  // binding's command, so a second report within 50 ms is ignored.
  prefix(cx) {
    const now = Date.now();
    if (now - (this.lastPrefix ?? 0) < 50) return;
    this.lastPrefix = now;
    if (this.jumping) return this.dismiss();
    if (this.repeat) {
      this.repeat = false;
      this.generation++; // cancels the pending repeat timeout
      return;
    }
    this.sendPrefix();
  }

  key(e, cx) {
    cx.stop_propagation();
    if (this.list) return this.dismiss();
    const m = e.modifiers;
    if (e.key === "escape") return this.dismiss();
    if (m.control && e.key === "a") return this.prefix(cx);
    if (this.jumping) {
      const scroll = m.control && !m.alt && !m.platform && !m.shift && JUMP_SCROLL[`ctrl-${e.key.toLowerCase()}`];
      if (scroll) return scrollSidebar(scroll);
      return this.jump(typeof e.key_char === "string" ? e.key_char : "");
    }
    const plain = !m.control && !m.alt && !m.platform;
    // Ctrl+letter bindings are written "ctrl-j" in BINDINGS.
    const ctrl = m.control && !m.alt && !m.platform && !m.shift;
    // Printable keys match by the character they type ("%", "J"); others (enter,
    // tab, arrows) by their name, even if they report a control character.
    const printable = typeof e.key_char === "string" && e.key_char >= " ";
    let key = plain ? (printable ? e.key_char : (m.shift && e.key.length === 1 ? e.key.toUpperCase() : e.key)) : ctrl ? `ctrl-${e.key.toLowerCase()}` : e.key;
    if (key === " ") key = "space";
    if (!(plain || ctrl)) return this.dismiss();
    this.press(key, cx);
  }

  // A key (as BINDINGS writes it) pressed after the prefix.
  press(key, cx) {
    if (this.jumping) return JUMP_SCROLL[key] ? scrollSidebar(JUMP_SCROLL[key]) : this.jump(key);
    const binding = BINDINGS.find((b) => b[0] === key);
    const [, , command, args = {}, repeatable = false] = binding ?? [];
    // In a repeat window a key that isn't a repeatable binding ends it and is
    // typed into the program (Ctrl+A C-j, then "nvim": the n is not Next tab).
    if (this.repeat && !repeatable) {
      const forwarded = forwardKey(key);
      return forwarded ? this.send(forwarded) : this.dismiss();
    }
    if (!binding) return this.dismiss();
    if (command === "jump") return this.startJump();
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
