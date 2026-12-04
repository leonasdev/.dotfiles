// Workspace spaces: stable colored avatars, worktrees under their checkout,
// grouped by machine when more than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Click to
// switch, right-click for its menu, drag to reorder.
//
// leonasdev-sidebar (clone of spaces): each space's agents are listed under it, so this
// one tree replaces the separate agents list. See agentRows().

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, agents, terminals, run, openOverlay, exec, hc, home, theme, shared, setShared, setAgentOrder, watchFolder, window, layout, layoutOptions, updates, props, checking } from "herdr";

// A split tab opens its panes once the pointer has stayed this long on its row,
// and folds them this long after the pointer leaves the row and them.
const EXPAND_MS = 375;
const FOLD_MS = 150;
// An open split tab's pane rows, and how its list slides open and shut.
const PANE_ROW = 24;
// The tree's indents, from the list's edge: a space's tabs sit TAB_INDENT in,
// an open tab's panes PANE_INDENT in. A worktree space belongs to its repo's
// space beside that space's tabs: its row starts where their cards do, and its
// own tabs and panes sit TREE_STEP further in.
const TAB_INDENT = 12;
const PANE_INDENT = 24;
const TREE_STEP = 12;
const UNFOLD = { duration: 180, easing: "ease-out" };
// Shared: the sidebar's tab ids in the order it lists them.
const TAB_ORDER = "sidebar.tabs";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
// Space rows are about as tall as their text (they're group labels); a little room above sets them apart.
const rowHeight = () => 22;
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

// Space marks (the layout's "Space marks" option): none, a color dot, or a colored
// square with the space's first letter (or its leading emoji), as the shipped
// sheet-side draws them. The color is the space's from shared "space.colors", the
// same one Herdr's own sidebar shows. Theme colors can be too pale under a letter,
// so letters use one strong color per hue.
const MARK_COLOR = "ansi6";
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
const marks = () => layoutOptions().space_marks ?? "none";
function markFill(t, id) {
  const color = shared("space.colors")?.[id] ?? MARK_COLOR;
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  return marks() === "letter" ? STRONG[color] ?? STRONG[MARK_COLOR] : t[color] ?? t[MARK_COLOR];
}
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function letterMark(name, fill, size, text) {
  // White on the strong colors; on a custom color, whichever of white or near-black reads better.
  const dark = /^#[0-9a-f]{6}$/i.test(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18;
  return h_flex().size(size).flex_none().rounded(5).bg(fill).items_center().justify_center()
    .text_size(text).font_bold().text_color(dark ? "#1b1b1b" : "#ffffff")
    .child(EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?"));
}
// A space row's mark, or null with marks off. A worktree has its branch icon instead.
function spaceMark(w, t) {
  const mode = marks();
  if (mode === "letter") return letterMark(w.name, markFill(t, w.id), 16, 10);
  if (mode !== "color") return null;
  const emoji = EMOJI.exec(w.name)?.[0];
  return h_flex().w(15).flex_none().items_center().justify_center()
    .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(markFill(t, w.id)));
}
function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

// --- Agent rows, taken from the shipped agents mod ---

// Drops what an agent puts before its title: a status glyph or spinner and the
// separator after it ("✦  Working"), and Codex's "[ ! ] " / "[ . ] " mark.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]️?(?=\s)|(?!(?:\p{Emoji}️|[#*]⃣))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

// A tab's lead pane: its first agent, else its focused terminal, else its first terminal.
function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

// The tab's name if someone named it, else the agent's own title when it says something.
function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

// Shared: each remote machine's home folder, learned by this sidebar (see learnHomes),
// so folders there read "~" too: home() is this computer's only. Read by leonasdev-pane.
const HOMES = "machine.homes";

// A folder as people say it: ~ for home (that machine's: null is this computer).
function folder(cwd, machine = null) {
  if (!cwd) return "";
  const h = machine ? shared(HOMES)?.[machine] : home();
  if (!h) return cwd;
  if (cwd === h) return "~";
  // Windows folders use backslashes; compare without caring which separator.
  const same = (a, b) => a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();
  const head = cwd.slice(0, h.length);
  return same(head, h) && /^[\\/]/.test(cwd.slice(h.length)) ? "~" + cwd.slice(h.length) : same(cwd, h) ? "~" : cwd;
}

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function programIcon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// Helpers: terminals an agent started (`hc run`), which have no pane of their own;
// they belong to their starter's tab and are listed under it, as a tree. The
// layout's "Helpers" option says whether a tab's start shown or folded; a tab's
// own fold is kept (localStorage HELPERS_FOLDED); one that needs you always shows.
const HELPERS_FOLDED = "tabs.helpers-folded";
const URGENCY = { blocked: 4, done: 3, working: 2, idle: 1 };
const mostUrgent = (list) => list.reduce((top, s) => (URGENCY[s] ?? 0) > (URGENCY[top] ?? 0) ? s : top, null);

// A tab's icon is a deck of its panes' program tiles, like cards stacked straight
// behind each other: the shown pane in front, then the others by how recently they
// had the focus. Each card further back sits PEEK px higher and INSET px narrower
// on each side, so only its top edge shows; DECK cards show at most. When the
// order changes the cards slide to their new places (natively, no timer).
// Cards are wider than tall, as Rex draws them: TAB_CARD in a tab row, PANE_CARD in
// an open split tab's pane list.
const TAB_CARD = { w: 26, h: 20, glyph: 16 };
const PANE_CARD = { w: 21, h: 16, glyph: 13 };
const PEEK = 3;
const INSET = 2;
const DECK = 4;
// The whole deck, peeks included, is centred in the tab row (as Rex does): the
// more cards show, the lower the front one sits. A full deck is 29px tall.
const TAB_ROW = 34;
const SLIDE = { duration: 220, easing: "ease-out" };

// One card: the program's tile colour with its glyph, or the terminal glyph when it has none.
// `gone`: tucked behind the front card and faded out (an open tab's back cards).
function card(id, prog, depth, t, size, gone = false) {
  const hidden = gone || depth >= DECK;
  const d = gone ? 0 : Math.min(depth, DECK - 1);
  const g = size.glyph;
  const glyph = programIcon(prog, g, prog?.color ?? t.foreground) ?? svg("mods/workspace-chrome/terminal.svg").size(g).flex_none().text_color(t.dim);
  return div()
    .id(id)
    .absolute()
    .top(-PEEK * d)
    .left(INSET * d)
    .w(size.w - 2 * INSET * d)
    .h(size.h)
    .rounded(5)
    .border_1()
    .border_color(depth === 0 ? "#ffffff1a" : "#ffffff40")
    .bg(prog?.tile ?? t.raised)
    .opacity(hidden ? 0 : 1)
    .flex()
    .items_center()
    .justify_center()
    .overflow_hidden()
    .transition("top", SLIDE)
    .transition("left", SLIDE)
    .transition("width", SLIDE)
    .transition("opacity", SLIDE)
    .child(glyph);
}

// `panes`: front first. Cards past DECK are kept, invisible, behind the last one,
// so a pane coming back into the deck slides in rather than appearing. Card ids
// carry the deck's key: a pane's card in an open pane list is another element
// from its card in the tab's deck, and the two must not share motion.
// A status dot on a deck's top-right corner: working (pulsing), blocked, done;
// nothing when idle. `ring` is the row's background, a cutout around the dot.
function statusDot(t, status, ring) {
  if (!status || status === "idle" || !t[status]) return null;
  return div()
    .absolute()
    .top(-3)
    .right(-3)
    .size(10)
    .rounded_full()
    .border_2()
    .border_color(ring)
    .bg(t[status])
    .when(status === "working", (el) => el.loop("opacity", { from: 0.35, to: 1, period: 1400 }));
}

// `status` shows as a dot on the front card's top-right corner.
// `solo`: only the front card stays (its tab's panes are open under it); the
// others fade out behind it and come back when it folds.
function deck(key, panes, t, size = TAB_CARD, status = null, ring = t.chrome, solo = false) {
  const kept = panes.slice(0, DECK + 2);
  const shown = solo ? 1 : Math.min(panes.length, DECK);
  const dot = statusDot(t, status, ring);
  return div()
    .id(`deck-${key}`)
    .relative()
    // Half the peeks' height down, so the deck as a whole sits in the middle.
    .top((PEEK * (shown - 1)) / 2)
    .transition("top", SLIDE)
    .w(size.w)
    .h(size.h)
    .flex_none()
    // Back to front: a later child is drawn on top.
    .children(kept.map((p, i) => card(`card-${key}-${p.pane}`, p.program, i, t, size, solo && i > 0)).reverse())
    // Drawn last: over every card.
    .when(Boolean(dot), (el) => el.child(dot));
}

// A machine's or space's fold arrow, shown on hover. It looks like the + beside it
// (a hover background, brighter); the click is its row's, which folds.
function foldButton(id, folded, t) {
  return div().id(id).flex_none().h(16).px(3).flex().items_center().rounded(4).text_color(t.dim)
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .tooltip(folded ? "Expand" : "Collapse")
    .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11));
}

// Working: a spinner; blocked: "Needs you"; done: a dot; idle: a ring.
function agentStatus(t, status) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
  if (status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
  if (status === "done") return div().size(7).mx(3).flex_none().rounded(4).bg(t.done);
  return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
}

export default class Spaces extends View {
  init(_props, cx) {
    // The sidebar's foot is this mod too (props { part: "foot" }): only the
    // Settings button, so none of the list's watching and polling starts for it.
    this.part = props()?.part ?? "list";
    if (this.part === "foot") return;
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    // Each agent's last state and when it changed (ms), for the "20m" on its row.
    try { this.changed = JSON.parse(localStorage.getItem("agents.changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    cx.timer.every(30000, (cx) => cx.notify());
    // Each tab's focused pane, kept across restarts.
    try { this.lastFocus = JSON.parse(localStorage.getItem("tabs.focus") ?? "{}"); } catch { this.lastFocus = {}; }
    if (!this.lastFocus || typeof this.lastFocus !== "object" || Array.isArray(this.lastFocus)) this.lastFocus = {};
    // tab -> its helpers folded (true) or shown (false), as I last chose.
    try { this.helpersFolded = JSON.parse(localStorage.getItem(HELPERS_FOLDED) ?? "{}"); } catch { this.helpersFolded = {}; }
    if (!this.helpersFolded || typeof this.helpersFolded !== "object" || Array.isArray(this.helpersFolded)) this.helpersFolded = {};
    // tab -> its panes, most recently focused first (the deck's order).
    try { this.focusOrder = JSON.parse(localStorage.getItem("tabs.focus-order") ?? "{}"); } catch { this.focusOrder = {}; }
    if (!this.focusOrder || typeof this.focusOrder !== "object" || Array.isArray(this.focusOrder)) this.focusOrder = {};
    // Spaces whose tabs are folded away.
    try { this.spaceFolded = new Set(JSON.parse(localStorage.getItem("spaces.folded") ?? "[]")); } catch { this.spaceFolded = new Set(); }
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      await this.learnHomes();
      cx.notify();
    });
  }

  // Each connected remote machine's home, asked once (exec there starts in its home)
  // and kept in shared HOMES; one that can't answer now is asked on the next refresh.
  async learnHomes() {
    if (checking()) return;
    const known = shared(HOMES) ?? {};
    const found = {};
    for (const m of this.machines ?? []) {
      if (!m.name || m.state !== "connected" || known[m.name]) continue;
      try {
        const r = await exec("pwd", [], { on: m.name, timeout: 10000 });
        const h = r.stdout.trim();
        if (r.code === 0 && h.startsWith("/")) found[m.name] = h;
      } catch {}
    }
    if (Object.keys(found).length) setShared(HOMES, { ...(shared(HOMES) ?? {}), ...found });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) await this.check(keys[next++], cx);
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(out[i].w.machine ?? null);
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed) {
    const rows = this.ordered();
    // A space's row, then its agents' rows (not on the rail).
    const draw = (r) => (collapsed ? [this.compact(r, t)] : [this.row(r, t), ...this.tabRows(r.w, t, r.tree ? TREE_STEP : 0)]);
    // Rows drawn, and where the active space's row lands among them.
    const flat = (rs) => {
      const items = [];
      let at = -1;
      for (const r of rs) {
        if (r.w.active) at = items.length;
        items.push(...draw(r));
      }
      return { items, at };
    };
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    this.activeAt = -1;
    let before = 0;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    if (!remote.length) {
      if (loading(null) && !rows.length) return [loadingRow(null)];
      const { items, at } = flat(rows);
      this.activeAt = at;
      return items;
    }
    const machineNames = [null, ...remote];
    return machineNames.flatMap((m, mi) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      // Machines are the top level, in the shipped size and grey; a line runs from
      // the name to the status dot, so each machine reads as a section heading. Only their status dot shows until hovered; then + and the fold arrow.
      const over = this.hoverMachine === (m ?? "local");
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_color(t.dim)
        .when(collapsed, el => el.text_size(11))
        .when(!collapsed, el => el.text_size(11).rounded(8)
          .on_hover((on, cx) => {
            if (on) this.hoverMachine = m ?? "local";
            else if (this.hoverMachine === (m ?? "local")) this.hoverMachine = null;
            cx.notify();
          }))
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_initial().min_w(0).truncate().child(m ?? "This computer"))
          // The rest of the row is a line: the machine heads a section.
          .child(div().flex_1().min_w(12).h(1).bg(t.border))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(over && connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip("New space")
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .when(over, el => el.child(foldButton(`machine-fold-${m ?? "local"}`, folded, t)))
          .child(div().size(6).mx(2).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim)));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      // Room above each machine but the first (its own row carries the line).
      const rule = !collapsed && mi > 0 ? [div().id(`machine-gap-${m ?? "local"}`).h(10).flex_none()] : [];
      if (!collapsed && rebuilt) { before += rule.length + 1; return [...rule, head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const drawn = flat(mine);
      const items = [...rule, cell(head), ...guidance, ...(folded ? [] : mine.length ? drawn.items : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = folded ? -1 : drawn.at;
      if (first >= 0) this.activeAt = before + rule.length + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  // A space is a folder: its row folds its tabs (click), and keeps the shipped
  // drag to reorder and right-click menu. Folded, it says how many tabs and its
  // most urgent agent status. Hovered, a + makes a new tab in it.
  row({ w, i, g, tree }, t) {
    const folded = this.spaceFolded.has(w.id);
    const hovered = this.hoverSpace === w.id;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const loud = w.status === "blocked" || w.status === "done" || w.status === "working";
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree }))
      .mt(4)
      .flex_none()
      .justify_center()
      .rounded(6)
      .hover((s) => s.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.hoverSpace = w.id;
        else if (this.hoverSpace === w.id) this.hoverSpace = null;
        cx.notify();
      })
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) {
          folded ? this.spaceFolded.delete(w.id) : this.spaceFolded.add(w.id);
          localStorage.setItem("spaces.folded", JSON.stringify([...this.spaceFolded]));
        }
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          // A worktree's branch icon lines up with its repo's tab cards (this row has its own 8px).
          .when(Boolean(tree), el => el.pl(TAB_INDENT - 8).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree && Boolean(spaceMark(w, t)), el => el.child(spaceMark(w, t)))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_size(12).text_color(t.dim)
            .child(!tree && marks() !== "none" && EMOJI.exec(w.name) ? w.name.slice(EMOJI.exec(w.name)[0].length).trimStart() : w.name))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1())
          .when(folded, el => el
            .child(div().flex_none().text_size(11).text_color(t.dim).child(String(w.tabs?.length ?? 0)))
            .when(loud, el => el.child(agentStatus(t, w.status))))
          .when(hovered, el => el.child(div().id(`space-tab-new-${w.id}`).flex_none().px(4).rounded(4).text_color(t.dim)
            .hover(s => s.bg(t.hover).text_color(t.foreground))
            .tooltip("New tab")
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); run("tab.new", { space: w.id }); })
            .child("+")))
          .when(hovered, el => el.child(foldButton(`space-fold-${w.id}`, folded, t))),
      );
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  // What render() reads once for every tab row: panes by tab, agents, the time.
  // Also remembers each tab's focused pane, so a tab shows the pane you were in.
  tabData() {
    const list = agents();
    const now = Date.now();
    this.track(list, now);
    const ps = panes();
    const byTab = new Map();
    let moved = false;
    for (const p of ps) {
      if (!byTab.has(p.tab)) byTab.set(p.tab, []);
      byTab.get(p.tab).push(p);
      if (p.focused && this.lastFocus[p.tab] !== p.pane) {
        this.lastFocus[p.tab] = p.pane;
        moved = true;
      }
      const order = this.focusOrder[p.tab] ?? [];
      if (p.focused && order[0] !== p.pane) {
        this.focusOrder[p.tab] = [p.pane, ...order.filter((id) => id !== p.pane)];
        moved = true;
      }
    }
    if (moved) {
      const tabs = new Set(ps.map((p) => p.tab));
      const alive = new Set(ps.map((p) => p.pane));
      for (const k of Object.keys(this.lastFocus)) if (!tabs.has(k)) delete this.lastFocus[k];
      for (const k of Object.keys(this.focusOrder)) {
        if (!tabs.has(k)) delete this.focusOrder[k];
        else this.focusOrder[k] = this.focusOrder[k].filter((id) => alive.has(id));
      }
      localStorage.setItem("tabs.focus", JSON.stringify(this.lastFocus));
      localStorage.setItem("tabs.focus-order", JSON.stringify(this.focusOrder));
    }
    const agentsByTab = new Map();
    for (const a of list) {
      if (!agentsByTab.has(a.tab)) agentsByTab.set(a.tab, []);
      agentsByTab.get(a.tab).push(a);
    }
    // Each tab's helpers, depth first, with the tree's lines ("├", "└", "│", "")
    // for each level. A helper kept as a pane in the same tab is in the deck
    // already: not listed. One kept in a tab of its own is listed with its pane
    // (a click goes there), as Herdr's own agents list has it, but its helpers are
    // left to that tab. A helper's status is its agent's report, else the core's
    // (an error needs you; a finished helper is idle, as Herdr's list has it).
    const reported = new Map(list.map((a) => [a.address, a.status]));
    const paneOf = new Map(ps.filter((p) => p.terminal).map((p) => [p.terminal, p]));
    const kids = new Map();
    for (const k of terminals()) {
      if (!k.parent || k.state !== "live") continue;
      if (!kids.has(k.parent)) kids.set(k.parent, []);
      kids.get(k.parent).push(k);
    }
    const helpersByTab = new Map();
    for (const [tab, tps] of byTab) {
      const out = [];
      const walk = (parent, lead) => (kids.get(parent) ?? []).filter((k) => paneOf.get(k.address)?.tab !== tab).forEach((k, i, all) => {
        const last = i === all.length - 1;
        const pane = paneOf.get(k.address) ?? null;
        const status = reported.get(k.address) ?? (k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status);
        out.push({ terminal: k, status, lines: [...lead, last ? "└" : "├"], pane });
        if (!pane) walk(k.address, [...lead, last ? "" : "│"]);
      });
      for (const p of tps) if (p.terminal) walk(p.terminal, []);
      if (out.length) helpersByTab.set(tab, out);
    }
    return { byTab, agentsByTab, helpersByTab, leads: leadPanes(ps), now };
  }

  // The pane a tab row stands for: the one focused in it, else its lead (first agent, else first terminal).
  shownPane(tabId) {
    const ps = this.tabInfo.byTab.get(tabId) ?? [];
    return ps.find((p) => p.pane === this.lastFocus[tabId]) ?? this.tabInfo.leads.get(tabId) ?? ps[0];
  }

  // A pane's label: its name, else its agent's title, else its program; and its folder for a shell.
  paneLabel(tab, p, many, machine = null) {
    let label = p ? title(many ? { ...tab, named: false } : tab, p) : tab.name;
    if (p?.name) label = p.name;
    if (/^\d+$/.test(label)) label = p?.program?.name || p?.mod || "shell";
    const where = p && !p.program?.agent && p.cwd ? folder(p.cwd, machine) : null;
    return { label, where };
  }

  // A split tab's panes open once the pointer rests on its row, and stay open
  // while it is on the row or the panes under it (one hover area, so moving down
  // into them keeps them open); they fold shortly after it leaves both.
  hoverGroup(tab, over, cx) {
    this.onGroup = over ? tab.id : this.onGroup === tab.id ? null : this.onGroup;
    if (over) {
      if (this.expanded === tab.id) return;
      cx.timer.after(EXPAND_MS, (cx) => {
        if (this.onGroup !== tab.id) return;
        this.expanded = tab.id;
        cx?.notify();
      });
    } else {
      cx.timer.after(FOLD_MS, (cx) => {
        if (this.expanded !== tab.id || this.onGroup === tab.id) return;
        this.expanded = null;
        cx?.notify();
      });
    }
  }

  // A pane picked from an open tab's list trades places with the front card: it
  // goes to the front, the front pane takes its place in the list, the rest stay.
  // (Focus moved any other way puts the pane in front and keeps the others in
  // order of recent focus.) Set before the focus arrives, so nothing jumps.
  swapIn(tab, p, cards) {
    const order = cards.map((c) => c.pane);
    const at = order.indexOf(p.pane);
    if (at > 0) [order[0], order[at]] = [order[at], order[0]];
    this.focusOrder[tab.id] = order;
    this.lastFocus[tab.id] = p.pane;
    localStorage.setItem("tabs.focus", JSON.stringify(this.lastFocus));
    localStorage.setItem("tabs.focus-order", JSON.stringify(this.focusOrder));
    run("pane.focus", { pane: p.pane });
  }

  // Fold or show a tab's helpers, and keep the choice (for tabs still there).
  toggleHelpers(tabId, folded) {
    const tabs = new Set(spaces().flatMap((s) => (s.tabs ?? []).map((c) => c.id)));
    this.helpersFolded = Object.fromEntries(Object.entries(this.helpersFolded).filter(([id]) => tabs.has(id)));
    this.helpersFolded[tabId] = folded;
    localStorage.setItem(HELPERS_FOLDED, JSON.stringify(this.helpersFolded));
  }

  // One helper under its tab: the tree's lines, its card with its status dot, its
  // name. Without a pane a click peeks at it (keep it from the peek for a pane);
  // kept in a tab of its own, an ↗ says so and a click goes to it.
  helperRow(t, { terminal: k, status, lines, pane }, depth) {
    const line = (kind) => div().relative().w(9).h_full().mr(4).flex_none()
      // A branch going on (├ │) runs the row's full height; ├ and └ turn toward the card.
      .when(kind === "├" || kind === "│", (el) => el.child(div().absolute().left(0).top(-4).h(PANE_ROW + 4).border_l(1.5).border_color(t.input)))
      .when(kind === "├" || kind === "└", (el) => el.child(div().absolute().left(0).top(-4).w(9).h(16).border_l(1.5).border_b(1.5).rounded_bl(6).border_color(t.input)));
    return h_flex()
      .id(`helper-${k.address}`)
      .pl(PANE_INDENT + depth)
      .pr(8)
      .h(PANE_ROW)
      .flex_none()
      .items_center()
      .rounded(8)
      .text_size(12)
      .hover((s) => s.bg(t.hover))
      .tooltip(pane ? `${k.address} · in a tab of its own` : k.address)
      .on_click(() => pane ? run("pane.focus", { pane: pane.pane }) : run("terminal.peek", { terminal: k.address }))
      .children(lines.map(line))
      .child(div().flex_none().mr(7).child(deck(`helper-${k.address}`, [{ pane: k.address, program: k.program }], t, PANE_CARD, status)))
      .child(div().min_w(0).flex_initial().truncate().text_color(t.muted).child(k.name || k.template || k.program?.name || k.address))
      .when(Boolean(pane), (el) => el.child(div().flex_none().ml(5).text_size(11).text_color(t.dim).child("↗")));
  }

  // One pane of an open split tab: its card with its status dot, label, folder for a shell.
  // The tab's focused pane is marked. Click to go to it.
  paneRow(tab, p, t, cards, depth = 0, machine = null) {
    const { label, where } = this.paneLabel(tab, p, true, machine);
    const focused = p.pane === this.lastFocus[tab.id];
    return h_flex()
      .id(`pane-${p.pane}`)
      .pl(PANE_INDENT + depth)
      .pr(8)
      .h(PANE_ROW)
      .flex_none()
      .gap(7)
      .items_center()
      .rounded(8)
      .text_size(12)
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.swapIn(tab, p, cards))
      .child(deck(`pane-${p.pane}`, [p], t, PANE_CARD, p.status))
      .child(h_flex().flex_1().min_w(0).gap(6).items_center()
        .child(div().min_w(0).flex_initial().truncate().text_color(focused ? t.foreground : t.muted).when(focused, (el) => el.font_medium()).child(label))
        .when(Boolean(where), (el) => el.child(div().min_w(0).flex_1().truncate().text_size(11).text_color(t.dim).child(where))));
  }

  // A space's tabs, one row each, showing the tab's focused pane (else its lead):
  // its deck of panes with the tab's most urgent status as a dot, label, folder
  // for a shell, time since its last change. Resting the pointer on a split tab
  // opens it: its deck folds down to the front card and its other panes are listed under it.
  // Click to show the tab; hovered, an × closes it.
  // `depth`: how much further in this space's rows sit (a worktree's: TREE_STEP).
  tabRows(w, t, depth = 0) {
    if (this.spaceFolded.has(w.id)) return [];
    const info = this.tabInfo;
    return (w.tabs ?? []).map((tab) => {
      const ps = info.byTab.get(tab.id) ?? [];
      const many = ps.length > 1;
      const shown = this.shownPane(tab.id);
      for (const a of info.agentsByTab.get(tab.id) ?? []) this.order.push(a.address);
      this.tabOrder.push(tab.id);
      const { label, where } = this.paneLabel(tab, shown, many, w.machine ?? null);
      const on = w.active && tab.active;
      const helpers = info.helpersByTab.get(tab.id) ?? [];
      const forced = helpers.some((h) => h.status === "blocked");
      const helpersFolded = !forced && (this.helpersFolded[tab.id] ?? layoutOptions().helpers === "folded");
      // The tab's status counts its helpers' (a finished helper is only idle).
      const status = mostUrgent([tab.status, ...helpers.map((h) => h.status === "done" ? "idle" : h.status)]);
      const loud = on || status === "blocked" || status === "done";
      // The deck: the shown pane, then the rest by recent focus, then in tab order.
      const rank = (p) => { const i = (this.focusOrder[tab.id] ?? []).indexOf(p.pane); return i < 0 ? Infinity : i; };
      const cards = shown ? [shown, ...ps.filter((p) => p !== shown).sort((a, b) => rank(a) - rank(b))] : ps;
      // Opened, the row stands for the front card alone and the rest are listed
      // under it, in the deck's order: as if dealt out of it.
      const rest = cards.slice(1);
      const when = (shown?.terminal && this.changed[shown.terminal]?.at) || tab.changed_at;
      const hovered = this.hoverTab === tab.id;
      const open = many && this.expanded === tab.id;
      const row = h_flex()
        .id(`tab-${tab.id}`)
        .pl(TAB_INDENT + depth)
        .pr(8)
        .h(TAB_ROW)
        .flex_none()
        .gap(7)
        .items_center()
        .rounded(8)
        .text_size(13)
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_hover((over, cx) => {
          if (over) this.hoverTab = tab.id;
          else if (this.hoverTab === tab.id) this.hoverTab = null;
          cx.notify();
        })
        .on_click(() => run("tab.select", { id: tab.id }))
        .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "tab", target: { id: tab.id } } }))
        // Its dot: the tab's most urgent status, whichever pane it comes from.
        .child(deck(tab.id, cards, t, TAB_CARD, status, on ? t.selected : t.chrome, open))
        .child(h_flex().flex_1().min_w(0).gap(6).items_center()
          .child(div().min_w(0).flex_initial().truncate().text_color(loud ? t.foreground : t.muted).when(on, (el) => el.font_medium()).child(label))
          .when(Boolean(where), (el) => el.child(div().min_w(0).flex_1().truncate().text_size(11.5).text_color(t.dim).child(where))))
        // Its helpers' fold: the arrow, and while folded their count, in the most
        // urgent helper's colour. One that needs you keeps them shown.
        .when(helpers.length > 0, (el) => el.child(h_flex().id(`tab-helpers-${tab.id}`).flex_none().h(18).px(3).gap(2).items_center().rounded(4)
          .text_size(11.5).text_color(helpersFolded ? t[mostUrgent(helpers.map((h) => h.status))] ?? t.dim : t.dim)
          .when(!forced, (b) => b.hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip(helpersFolded ? "Show helpers" : "Hide helpers")
            .on_click((_e, cx) => { cx.stop_propagation(); this.toggleHelpers(tab.id, !helpersFolded); cx.notify(); }))
          .child(svg(`mods/workspace-chrome/chevron-${helpersFolded ? "right" : "down"}.svg`).size(11))
          .when(helpersFolded, (b) => b.child(String(helpers.length)))))
        // The time and, on hover, the × share one fixed slot, so the label keeps
        // its width when the pointer comes onto the row.
        .child(h_flex().w(26).flex_none().justify_end().items_center()
          .when(hovered, (el) => el.child(div().id(`tab-close-${tab.id}`).flex_none().p(2).rounded(4).text_color(t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip("Close tab")
            .on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: tab.id }); })
            .child(svg("mods/workspace-chrome/x.svg").size(12))))
          .when(!hovered && Boolean(when) && layoutOptions().tab_time !== false, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(info.now - when)))));
      // Its helpers, under the tab and its open panes, outside their hover area;
      // they slide open and shut like the panes.
      const withHelpers = (el) => !helpers.length ? el : v_flex().id(`tab-block-${tab.id}`).flex_none()
        .child(el)
        .child(v_flex()
          .id(`tab-helper-list-${tab.id}`)
          .flex_none()
          .overflow_hidden()
          .h(helpersFolded ? 0 : helpers.length * PANE_ROW)
          .opacity(helpersFolded ? 0 : 1)
          .transition("height", UNFOLD)
          .transition("opacity", UNFOLD)
          .children(helpers.map((h) => this.helperRow(t, h, depth))));
      if (!many) return withHelpers(row);
      return withHelpers(v_flex()
        .id(`tab-group-${tab.id}`)
        .flex_none()
        .on_hover((over, cx) => this.hoverGroup(tab, over, cx))
        .child(row)
        // Always there, 0 high when folded, so opening and folding slide (natively).
        .child(v_flex()
          .id(`tab-pane-list-${tab.id}`)
          .flex_none()
          .overflow_hidden()
          .h(open ? rest.length * PANE_ROW : 0)
          .opacity(open ? 1 : 0)
          .transition("height", UNFOLD)
          .transition("opacity", UNFOLD)
          .children(rest.map((p) => this.paneRow(tab, p, t, cards, depth, w.machine ?? null)))));
    });
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("space.select", { id: w.id }))
      .child(marks() === "letter" ? letterMark(w.name, markFill(t, w.id), 18, 10.5)
        : marks() === "color" ? (EMOJI.exec(w.name) ? div().text_size(14).child(EMOJI.exec(w.name)[0])
          : div().size(12).rounded(4).bg(markFill(t, w.id)).opacity(w.active ? 1 : 0.75))
        : div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(tone(t, w.status)).child(glyph(w.status))));
  }

  // The sidebar's foot: the Settings button at its right, with Herdr's dot while an
  // app update waits (as the shipped sheet-side's foot has it); centred on the rail.
  foot(t) {
    const settings = h_flex().id("sidebar-settings").size(26).flex_none().items_center().justify_center().rounded(7).relative()
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip("Settings")
      .on_click(() => run("app.settings"))
      .child(svg("mods/workspace-chrome/settings.svg").size(15))
      .when(Boolean(updates()?.app?.ready), el => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent)));
    return h_flex().size_full().px(8).items_center().justify_end().when(narrow(), el => el.px(0).justify_center()).child(settings);
  }

  render() {
    if (this.part === "foot") return this.foot(theme());
    const t = theme();
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    this.tabInfo = this.tabData();
    this.order = [];
    this.tabOrder = [];
    const list = this.grouped(t, collapsed);
    // agent.next / agent.prev / agent.select follow the tree, top to bottom.
    if (!collapsed) setAgentOrder(this.order);
    // The tabs as listed, top to bottom (folded ones left out), for keys that walk
    // the sidebar (tmux-prefix's ctrl-j / ctrl-k). Written only when it changes.
    if (!collapsed && JSON.stringify(this.tabOrder) !== JSON.stringify(shared(TAB_ORDER) ?? [])) setShared(TAB_ORDER, this.tabOrder);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      // No "Spaces" title: the machines head the list, and each one's + makes a space there.
      // The rail keeps its + (it has no room for the machines' hover +).
      .when(collapsed, el => el.child(h_flex().h(31).items_center().justify_center().text_color(t.dim)
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14)))))
      .when(!collapsed, el => el.pt(6))
      // An id keeps the scroll area's own state (its scrollbar's drag) from frame to
      // frame; without one the bar can't be dragged (as Herdr's own lists have it).
      .child(v_flex().id("sidebar-list").flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        // Herdr also reports the size when it hasn't changed: only a real change counts,
        // or a list scrolled away from the active space would be pulled back to it.
        .on_size_change((size, cx) => {
          const same = this.listSize && this.listSize.width === size.width && this.listSize.height === size.height;
          if (same) return;
          this.listSize = { width: size.width, height: size.height };
          if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); }
        })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .children(list));
  }
}
