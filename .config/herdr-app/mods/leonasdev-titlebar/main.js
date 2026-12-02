// A thin top bar for layouts without a tab bar: where you are (space / tab),
// and the window buttons where the system draws none (Windows, Linux).
// The layout block is window_drag, so the bar also moves the window.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, run, theme, window } from "herdr";

// What the tab shows: its focused pane's agent title, else that pane's program.
// A tab with one pane that someone named keeps its name.
function tabLabel(tab) {
  const ps = panes().filter((p) => p.tab === tab.id);
  if (tab.named && ps.length < 2) return tab.name;
  const lead = ps.find((p) => p.focused) ?? ps.find((p) => p.program?.agent) ?? ps[0];
  if (lead?.name) return lead.name;
  const live = (lead?.title ?? "").replace(/^[^\p{L}\p{N}~/\\]+/u, "").trim();
  return (lead?.program?.agent && live) || lead?.program?.name || tab.name;
}

export default class TitleBar extends View {
  render() {
    const t = theme();
    const w = window();
    const space = spaces().find((s) => s.active);
    const tab = space?.tabs?.find((c) => c.active);
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const win = w?.platform === "windows";
    return h_flex().size_full().px(12).gap(6).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
      .child(div().flex_none().text_color(t.muted).child(space?.name ?? ""))
      .when(Boolean(tab), (el) => el.child(div().flex_none().text_color(t.dim).child("/")).child(div().min_w(0).truncate().text_color(t.foreground).child(tabLabel(tab))))
      .child(div().flex_1())
      .when(Boolean(w?.buttons), (el) => el
        .child(button("minimize", win ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", win ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", win ? svg("mods/tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
