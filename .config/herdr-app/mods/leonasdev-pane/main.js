// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "leonasdev-pane" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder and its git branch, and the agent's status;
// buttons split, zoom and close this pane. Props from the app: { pane, terminal }.
// Click: focus the pane. With the header's "program_background" on, a full-screen
// program's own background shows under it (as Herdr 0.1.20's sheet-pane does),
// with black or white text, whichever reads better on it.
// A pane on another machine also gets a transfer button: it opens the layout's
// "transfer" block (the remote-transfer mod) for this pane, or closes it when it
// already shows this pane; while it does, the button stays shown, in the accent.
// The panel belongs to the pane's tab: it hides itself on another tab, and this
// header shows it again when its tab comes back (shared "remote-transfer.open").
// While the pane has transfers under way ("remote-transfer.busy"), the button
// stays shown as a spinner.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home, shared, setShared, spaces, layout, focused } from "herdr";

// remote-transfer's panel, as that mod opens it (keep the two in step).
const TRANSFER = "transfer";
const TRANSFER_TARGET = "remote-transfer.target";
const TRANSFER_OPENED = "remote-transfer.opened";
const TRANSFER_OPEN = "remote-transfer.open";
const TRANSFER_BUSY = "remote-transfer.busy";

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

function toggleTransfer(pane) {
  const block = findNode(layout(), TRANSFER);
  if (!block) return;
  if (!block.hidden && shared(TRANSFER_TARGET) === pane) {
    setShared(TRANSFER_OPEN, null);
    run("layout.hide", { id: TRANSFER });
  } else {
    setShared(TRANSFER_TARGET, pane);
    setShared(TRANSFER_OPEN, pane);
    setShared(TRANSFER_OPENED, Date.now());
    if (block.hidden) run("layout.show", { id: TRANSFER });
  }
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// A folder as people say it: ~ for home. On another machine, that machine's home,
// which leonasdev-sidebar learns into shared "machine.homes" (home() is this
// computer's only). Windows folders use backslashes and ignore case.
function folder(cwd, machine) {
  if (!cwd) return "";
  const h = machine ? shared("machine.homes")?.[machine] : home();
  if (!h) return cwd;
  const same = (a, b) => machine ? a === b : a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();
  if (same(cwd, h)) return "~";
  const rest = cwd.slice(h.length);
  return same(cwd.slice(0, h.length), h) && /^[\\/]/.test(rest) ? "~" + rest : cwd;
}

// The theme's colors recast for text on a program's background: black or white ink,
// whichever contrasts more, with the softer colors mixed toward it.
function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const ink = (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel =>
    Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")
  ).join("");
  const foreground = mix(1);
  return {
    ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12),
    accent: foreground, working: foreground, blocked: foreground, done: foreground,
  };
}

export default class Pane extends View {
  init() { this.hovered = false; }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/leonasdev-pane/${icon}.svg`).size(14));
  }

  render(cx) {
    const p = this.me();
    if (!p) return div();
    const background = p.program_background;
    const machine = spaces().find((s) => s.tabs?.some((c) => c.id === p.tab))?.machine ?? null;
    const t = background ? programInk(theme(), background) : theme();
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const pic = icon(p.program, 14, t.dim);
    const st = p.status;
    const pane = p.pane;
    // copy-mode's position, like tmux's [from_bottom/history] at the pane's top right,
    // in copy mode's yellow; after a search, also its count: (12 results).
    const copy = shared("copy-mode");
    const results = copy?.results == null ? "" : `  (${copy.results} ${copy.results === 1 ? "result" : "results"})`;
    const position = copy?.pane === pane ? `[${copy.from_bottom}/${copy.history}]${results}` : null;
    // The transfer button: on another machine's terminals, where the layout has the panel.
    const transfer = machine && p.terminal ? findNode(layout(), TRANSFER) : null;
    const transferring = Boolean(transfer && !transfer.hidden && shared(TRANSFER_TARGET) === pane);
    const busy = Boolean(transfer) && (shared(TRANSFER_BUSY) ?? []).includes(pane);
    // Back on this pane's tab with its panel open: show the panel again.
    if (transfer?.hidden && shared(TRANSFER_OPEN) === pane && focused()?.tab === p.tab) {
      run("layout.show", { id: TRANSFER });
    }
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .when(!background, el => el.bg(t.background))
      .text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().truncate().text_color(t.dim).child(p.branch ? `${folder(p.cwd, machine)} · ${p.branch}` : folder(p.cwd, machine)))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(Boolean(position), el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(3)
        .bg(t.ansi3).text_color(t.background).text_size(11).font_semibold().child(position)))
      .when(Boolean(transfer) && (this.hovered || transferring || busy), el => el.child(div()
        .id(`ph-t-${pane}`)
        .p(3)
        .rounded(4)
        .text_color(transferring ? t.accent : t.dim)
        .hover((s) => s.bg(t.hover).text_color(transferring ? t.accent : t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          toggleTransfer(pane);
        })
        .child(busy
          ? svg("mods/workspace-chrome/spinner.svg").size(14).spin(900)
          : svg("mods/leonasdev-pane/transfer.svg").size(14))))
      .when(this.hovered, el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })));
  }
}
