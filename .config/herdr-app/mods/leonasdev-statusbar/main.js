import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, panes, focused, theme, run, shared } from "herdr";

// Agents that need you, in the order tmux-prefix's Ctrl+A Space visits them:
// blocked first, then done, each oldest first. Keep in step with attentionQueue
// in tmux-prefix.
const NEEDS = { blocked: 0, done: 1 };
function attentionQueue(list) {
  return list.filter((a) => a.status in NEEDS)
    .sort((a, b) => NEEDS[a.status] - NEEDS[b.status] || (a.since ?? Infinity) - (b.since ?? Infinity));
}

export default class WorkspaceStatus extends View {
  // Where Ctrl+A Space goes next: "next: api › fix login +2", in its status colour.
  // Nothing when no agent needs you, or the only one is the shown one.
  nextAgent(t, list) {
    const queue = attentionQueue(list);
    const at = queue.findIndex((a) => a.address === focused()?.terminal);
    const next = queue[(at + 1) % queue.length];
    if (!next || next.address === focused()?.terminal) return null;
    // Its pane's name, else its title (a bare address isn't one), else its program.
    const titled = next.title === next.address ? "" : next.title.replace(/^[^\p{L}\p{N}]+/u, "").trim();
    const label = next.pane_name || titled || next.program?.name || next.address;
    const more = queue.length - (at >= 0 ? 2 : 1);
    return h_flex().id("status-next").flex_none().min_w(0).gap(6).items_center()
      .on_click(() => run("agent.focus", { terminal: next.address }))
      .child(div().text_color(t.dim).child("next"))
      .child(div().size(6).rounded(3).flex_none().bg(t[next.status]))
      .child(div().max_w(260).truncate().text_color(t.foreground).child(`${next.space_name} › ${label}`))
      .when(more > 0, (el) => el.child(div().text_color(t.dim).child(`+${more}`)));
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

  // copy-mode's search prompt ("/text", as in tmux's status line), which match
  // the cursor is on ("/text  3/12"), or why a search failed.
  copyPrompt(t) {
    const copy = shared("copy-mode");
    if (copy?.prompt != null) return div().flex_none().text_color(t.foreground).child(`${copy.prompt}▏`);
    if (copy?.message) return div().flex_none().text_color(t.blocked).child(copy.message);
    if (copy?.found) return div().flex_none().text_color(t.foreground).child(copy.found);
    return null;
  }

  render() {
    const t = theme();
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const zoom = this.zoomChip(t);
    const copy = this.copyChip(t);
    const prompt = this.copyPrompt(t);
    const next = this.nextAgent(t, list);
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .when(Boolean(copy), el => el.child(copy))
      .when(Boolean(prompt), el => el.child(prompt))
      .when(Boolean(zoom), el => el.child(zoom))
      .when(Boolean(space?.branch), el => el.child(label("branch", space.branch)))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} ${needs === 1 ? "needs" : "need"} you`))))
      .when(Boolean(next), el => el.child(next))
      .child(div().flex_1());
  }
}
