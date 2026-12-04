// A thin top bar for layouts without a tab bar: where you are (machine / space / tab),
// and the window buttons where the system draws none (Windows, Linux).
// The layout block is window_drag, so the bar also moves the window.
// It stands in for Herdr's sheet-tabs on the sidebar too: while the sidebar is
// hidden (the layout's "Sidebar button" option set to Hide) it shows the button
// that brings it back, and it moves the sidebar between rail and hidden when
// that option changes.

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, run, theme, window, layout, shared, setShared } from "herdr";
import { DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";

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
  // As sheet-tabs does: on a switch of the "Sidebar button" option, a folded rail
  // becomes a hidden sidebar and back.
  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    // Only on a switch from rail, or while hidden: a visible sidebar being dragged narrow is the user's.
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  render() {
    const t = theme();
    const sidebar = findNode(layout(), "sidebar");
    this.syncSidebar(sidebar);
    const w = window();
    const space = spaces().find((s) => s.active);
    const tab = space?.tabs?.find((c) => c.active);
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const win = w?.platform === "windows";
    return h_flex().size_full().px(12).gap(6).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
      // The sidebar hidden: the button that shows it again, where the sidebar's own was.
      .when(Boolean(sidebar?.hidden), (el) => el.child(button("restore-sidebar", svg("mods/workspace-chrome/sidebar.svg").size(15), toggleSidebar)
        .tooltip("Show sidebar").ml(-4).mr(4)))
      // The space's machine first (the status bar no longer shows it), with its icon.
      .when(Boolean(space), (el) => el
        .child(h_flex().flex_none().gap(5).items_center().text_color(t.dim)
          .child(svg(`mods/workspace-chrome/${space.machine ? "server" : "monitor"}.svg`).size(13))
          .child(space.machine ?? "This computer"))
        .child(div().flex_none().text_color(t.dim).child("/")))
      .child(div().flex_none().text_color(t.muted).child(space?.name ?? ""))
      .when(Boolean(tab), (el) => el.child(div().flex_none().text_color(t.dim).child("/")).child(div().min_w(0).truncate().text_color(t.foreground).child(tabLabel(tab))))
      .child(div().flex_1())
      .when(Boolean(w?.buttons), (el) => el
        .child(button("minimize", win ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", win ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", win ? svg("mods/tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
