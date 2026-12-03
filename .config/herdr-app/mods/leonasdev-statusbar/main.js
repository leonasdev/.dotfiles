import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, panes, focused, theme, run, window, keys, shared } from "herdr";

export default class WorkspaceStatus extends View {
  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  // Like tmux's Z flag: a solid chip at the start of the bar while the shown
  // tab is zoomed. Click to unzoom.
  zoomChip(t) {
    const tab = focused()?.tab;
    const zoomed = tab && panes().find((p) => p.tab === tab && p.zoomed);
    if (!zoomed) return null;
    return div()
      .id("status-zoom")
      .flex_none()
      .px(6)
      .h(16)
      .flex()
      .items_center()
      .rounded(3)
      .bg(t.accent)
      .text_color(t.accent_foreground)
      .text_size(10.5)
      .font_semibold()
      .on_click(() => run("pane.zoom", { pane: zoomed.pane }))
      .child("ZOOM");
  }

  // While copy-mode runs (Ctrl+A Enter), a yellow COPY chip before the ZOOM one
  // (yellow is copy mode's colour, as in tmux).
  copyChip(t) {
    if (!shared("copy-mode")) return null;
    return div()
      .flex_none()
      .px(6)
      .h(16)
      .flex()
      .items_center()
      .rounded(3)
      .bg(t.ansi3)
      .text_color(t.background)
      .text_size(10.5)
      .font_semibold()
      .child("COPY");
  }

  render() {
    const t = theme();
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const zoom = this.zoomChip(t);
    const copy = this.copyChip(t);
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .when(Boolean(copy), el => el.child(copy))
      .when(Boolean(zoom), el => el.child(zoom))
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), el => el.child(label("branch", space.branch)))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .child(div().flex_1())
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t)));
  }
}
