// Remote transfer: a side panel that moves files between this computer and a
// pane's folder on another machine, with two tabs: Upload and Download.
// This computer can be Windows, macOS or Linux, and so can the other machine.
//
// The layout holds it as a hidden block with the id "transfer". The transfer
// button in a remote pane's header (leonasdev-pane) opens it for that pane, and
// pressing it again on the same pane closes it; the palette entry ("Transfer files
// with this pane") does the same for the focused pane, through an invisible overlay
// copy of this mod. Shared "remote-transfer.target" names the pane, and
// "remote-transfer.opened" changes each time the panel is opened, so the Download
// tab goes back to the pane's folder; "remote-transfer.tab" is the tab shown,
// which the commands remote-transfer.upload and remote-transfer.download set.
//
// The panel belongs to its pane's tab: "remote-transfer.open" names the pane it was
// opened for. Shown another tab, the panel hides itself; that pane's header shows
// it again when its tab comes back. Closing it (the button again, or x) clears
// "open". Transfers go on while it's hidden: "remote-transfer.busy" lists the panes
// with transfers under way, and their headers show a spinner.
//
// herdr-core takes and gives at most 8 MB a call, so files move in 7 MiB pieces,
// one call each, which also shows how far a file has got. The pieces go through
// a helper on this computer (transfer.ps1 on Windows, transfer.sh on macOS and
// Linux), which runs the command remote.js builds for the other machine's system
// (asked once with uname; no uname: Windows) in `hc exec --on`.
//
// Upload: a file dropped on the drop area (or chosen with the file picker the area
// opens when clicked) goes to the pane's live folder (as it is when dropped):
// first into ~/.cache/remote-transfer/<id>.part there, then into the folder under
// a free name: foo.txt, foo-1.txt, foo-2.txt ... (Windows there: foo (1).txt).
//
// Download: the tab lists a folder there, starting at the pane's; a click selects
// a row, a double-click opens a folder, and the Download button fetches the
// selected file into <Downloads>/remote-transfer-<id>.part here, then moves it to
// a free name: foo.txt, foo (1).txt, foo (2).txt ... A finished row shows it in
// the file manager.
//
// Neither direction overwrites a file. Folders aren't supported yet.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Scrollbar, v_virtual_list } from "gpui-base";
import {
  panes, spaces, shared, setShared, run, theme, exec, appHome, focused,
  closeOverlay, notify, layout, home, props, pickFiles, nextCommand, checking, window,
} from "herdr";
import { BLOCK as PIECE_BLOCK, PROBE, systemFrom, commands, joinPath, parentPath, isRoot, base64, utf8 } from "./remote.js";

const BLOCK = "transfer";
const TARGET = "remote-transfer.target";
const OPENED = "remote-transfer.opened";
const TAB = "remote-transfer.tab";
const OPEN = "remote-transfer.open";
const BUSY = "remote-transfer.busy";
const ROW = 26;

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

// Opens the panel for a pane, or closes it when it already shows that pane.
// False when the layout has no panel. (leonasdev-pane has the same.)
function toggleFor(pane) {
  const block = findNode(layout(), BLOCK);
  if (!block) return false;
  if (!block.hidden && shared(TARGET) === pane) {
    close();
  } else {
    setShared(TARGET, pane);
    setShared(OPEN, pane);
    setShared(OPENED, Date.now());
    if (block.hidden) run("layout.show", { id: BLOCK });
  }
  return true;
}

// Closes the panel for good (until it's opened again): unlike hiding it for
// another tab, its pane's header won't bring it back.
function close() {
  setShared(OPEN, null);
  run("layout.hide", { id: BLOCK });
}

// Hides the panel while another tab shows, and forgets a pane that's gone.
// (Its pane's header, leonasdev-pane, shows it again when its tab comes back.)
function keepToTab() {
  const open = shared(OPEN);
  if (!open) return;
  const block = findNode(layout(), BLOCK);
  const pane = panes().find((p) => p.pane === open);
  if (!pane) {
    setShared(OPEN, null);
    if (block && !block.hidden) run("layout.hide", { id: BLOCK });
  } else if (block && !block.hidden && focused()?.tab && focused().tab !== pane.tab) {
    run("layout.hide", { id: BLOCK });
  }
}

// The pane, its machine (null: this computer) and its live folder.
function destination(paneId) {
  const pane = panes().find((p) => p.pane === paneId);
  if (!pane?.terminal) return null;
  const space = spaces().find((s) => s.tabs?.some((c) => c.id === pane.tab));
  return { pane, machine: space?.machine ?? null, folder: pane.cwd };
}

// A remote folder as people say it: ~ for that machine's home, which
// leonasdev-sidebar learns into shared "machine.homes".
function tilde(path, machine) {
  if (!path) return "";
  const h = machine ? shared("machine.homes")?.[machine] : home();
  if (!h) return path;
  if (path === h) return "~";
  const rest = path.slice(h.length);
  return path.startsWith(h) && /^[\\/]/.test(rest) ? "~" + rest : path;
}

function basename(path) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function bytes(n) {
  if (n == null) return "";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024, u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}

// herdr-core reports errors as JSON; show its message.
function reason(text, fallback) {
  const s = (text ?? "").trim();
  try { return JSON.parse(s)?.error?.message ?? s; } catch { return s || fallback; }
}

const windows = () => (window()?.platform ?? "windows") === "windows";

// The helper on this computer. `o`: { path, machine, offset, part, name, argv, uri }.
function helper(action, o = {}) {
  const dir = `${appHome()}/mods/remote-transfer`;
  if (windows()) {
    const named = [];
    const add = (flag, value) => { if (value != null) named.push(flag, String(value)); };
    add("-Path", o.path);
    add("-Machine", o.machine);
    add("-Offset", o.offset);
    add("-Part", o.part);
    add("-Name", o.name);
    if (o.argv) add("-Argv", base64(utf8(JSON.stringify(o.argv))));
    return exec("powershell", [
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
      "-File", `${dir}/transfer.ps1`.replace(/\//g, "\\"), "-Action", action, ...named,
    ], { timeout: 600000 });
  }
  const args = {
    send: () => [o.path, o.machine, String(o.offset), "--", ...o.argv],
    recv: () => [o.machine, o.part, String(o.offset), "--", ...o.argv],
    folder: () => [],
    finish: () => [o.part, o.name],
    discard: () => [o.part],
    reveal: () => [o.path, o.uri ?? ""],
  }[action]();
  return exec("sh", [`${dir}/transfer.sh`, action, ...args], { timeout: 600000 });
}

// A command on the other machine, as remote.js builds it.
const there = (machine, argv) => exec(argv[0], argv.slice(1), { on: machine });

function fileUri(path) {
  return "file://" + path.split("/").map(encodeURIComponent).join("/");
}

let nextId = 0;
const newId = () => `${Date.now().toString(36)}-${(nextId++).toString(36)}`;

export default class RemoteTransfer extends View {
  init(_props, cx) {
    this.uploads = [];
    this.downloads = [];
    this.running = { upload: false, download: false };
    // The Download tab's folder view.
    this.browse = { pane: null, opened: null, machine: null, system: null, dir: null, entries: null, loading: false, error: null, selected: null };
    this.loads = 0;
    this.filter = "";
    this.hidden = false;
    this.downloadsFolder = null;
    this.systems = new Map();

    // The palette's copy: act for the focused pane, then go.
    const overlay = props()?.overlay;
    if (overlay) {
      const paneId = focused()?.pane;
      const dest = paneId ? destination(paneId) : null;
      if (!dest?.machine) {
        notify({ title: "Transfer", body: "Focus a pane on another machine first.", level: "info" });
      } else if (!toggleFor(paneId)) {
        notify({ title: "Transfer", body: "This layout has no transfer panel.", level: "warning" });
      }
      closeOverlay(overlay);
      return;
    }

    this.input = InputState.new({ placeholder: "Filter" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); cx.notify(); });
    this.publishBusy();   // a reload starts with nothing under way

    // remote-transfer.upload / .download (keys.json, herdr-app do) show that tab.
    if (!checking()) cx.spawn(async (cx) => {
      for (;;) {
        const command = String(await nextCommand()).replace(/^remote-transfer\./, "");
        if (command === "upload" || command === "download") setShared(TAB, command);
        cx.notify();
      }
    });
  }

  // The other machine's system ("linux", "macos", "windows"), asked once.
  system(machine) {
    if (!this.systems.has(machine)) {
      const asked = there(machine, PROBE)
        .then((r) => systemFrom(r.code ? "" : r.stdout))
        .catch((e) => {
          // No uname there is Windows; an unreachable machine is asked again next time.
          if (/unreachable|unknown machine|not connected/i.test(String(e?.message ?? e))) {
            this.systems.delete(machine);
            throw e;
          }
          return "windows";
        });
      this.systems.set(machine, asked);
    }
    return this.systems.get(machine);
  }

  // ---- Upload ----

  drop(paths, dest, cx) {
    if (!dest?.machine || !dest.folder) return;
    for (const path of paths) {
      this.uploads.unshift({
        id: newId(), pane: dest.pane.pane, path, name: basename(path), machine: dest.machine, dir: dest.folder,
        status: "waiting", done: 0, size: null, landed: null, error: null,
      });
    }
    cx.notify();
    this.pump("upload", cx);
  }

  // The system's file picker, as another way to drop. The folder is the pane's
  // as it is once the files are chosen, as for a drop.
  choose(cx) {
    if (this.picking) return;
    this.picking = true;
    cx.spawn(async (cx) => {
      try {
        const paths = await pickFiles({ prompt: "Upload", multiple: true });
        if (paths?.length) this.drop(paths, destination(shared(TARGET)), cx);
      } catch (e) {
        notify({ title: "Upload", body: `The file picker failed: ${e?.message ?? e}`, level: "error" });
      } finally {
        this.picking = false;
      }
    });
  }

  async upload(item, cx) {
    const on = item.machine;
    let part = null, cmd = null;
    item.status = "moving";
    cx.notify();
    try {
      cmd = commands(await this.system(on));
      part = `${cmd.staging}${cmd.sep}${item.id}.part`;
      const made = await there(on, cmd.makeStaging());
      if (made.code) throw new Error(reason(made.stderr, "couldn't make the staging folder"));
      let sent = 0;
      for (;;) {
        const r = await helper("send", { path: item.path, machine: on, offset: sent, argv: cmd.write(part, sent === 0) });
        if (r.code === 3) throw new Error("Folders aren't supported yet.");
        if (r.code) throw new Error(reason(r.stderr || r.stdout, `upload failed (${r.code})`));
        const [now, size] = r.stdout.trim().split(" ").map(Number);
        if (!(now >= sent) || !(size >= 0)) throw new Error(`unexpected answer: ${r.stdout.trim()}`);
        item.size = size;
        item.done = now;
        cx.notify();
        if (now >= size) break;
        if (now === sent) throw new Error("the upload stopped moving");
        sent = now;
      }
      item.status = "placing";
      cx.notify();
      const placed = await there(on, cmd.place(part, item.dir, item.name));
      if (placed.code) throw new Error(reason(placed.stderr, "couldn't move it into the folder"));
      item.landed = placed.stdout.trim();
      item.status = "done";
    } catch (e) {
      item.status = "failed";
      item.error = String(e?.message ?? e);
      if (part) there(on, cmd.remove(part)).catch(() => {});
    }
  }

  // ---- Download ----

  // Lists the folder being looked at: folders first, then files, by name.
  load(cx) {
    const b = this.browse;
    if (!b.machine || !b.dir) return;
    const ticket = ++this.loads;
    const { machine, dir } = b;
    b.loading = true;
    b.error = null;
    cx.spawn(async (cx) => {
      let entries = [], error = null, system = null;
      try {
        system = await this.system(machine);
        const cmd = commands(system);
        const r = await there(machine, cmd.list(dir));
        if (r.code && !r.stdout) throw new Error(reason(r.stderr, "couldn't list this folder"));
        entries = cmd.parse(r.stdout);
        entries.sort((a, b) => (b.folder - a.folder) || a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
      } catch (e) {
        error = String(e?.message ?? e);
      }
      if (ticket !== this.loads) return;
      if (!entries.some((e) => e.name === b.selected)) b.selected = null;
      b.system = system ?? b.system;
      b.entries = entries;
      b.error = error;
      b.loading = false;
      cx.notify();
    });
  }

  // Reads the folder again, from an empty list, so it shows "Loading…".
  reload(cx) {
    this.browse.entries = null;
    this.load(cx);
    cx.notify();
  }

  go(dir, cx) {
    const b = this.browse;
    b.dir = dir;
    b.entries = null;
    b.selected = null;
    this.filter = "";
    this.input.set_value("");
    this.load(cx);
    cx.notify();
  }

  // Follows the panel's pane: a new pane, or the panel opened again, starts the
  // view at the pane's folder.
  follow(dest, cx) {
    const b = this.browse;
    const pane = dest?.pane.pane ?? null;
    const opened = shared(OPENED) ?? null;
    if (b.pane === pane && b.opened === opened && (b.dir || !dest?.folder)) return;
    b.pane = pane;
    b.opened = opened;
    if (b.machine !== (dest?.machine ?? null)) b.system = null;
    b.machine = dest?.machine ?? null;
    b.dir = dest?.folder ?? null;
    b.entries = null;
    b.selected = null;
    this.load(cx);
  }

  fetch(cx) {
    const b = this.browse;
    const entry = b.entries?.find((e) => e.name === b.selected && e.file);
    if (!entry || !b.system) return;
    this.downloads.unshift({
      id: newId(), pane: b.pane, machine: b.machine, remote: joinPath(b.system, b.dir, entry.name), name: entry.name,
      status: "waiting", done: 0, size: entry.size, landed: null, error: null,
    });
    cx.notify();
    this.pump("download", cx);
  }

  async download(item, cx) {
    const on = item.machine;
    item.status = "moving";
    cx.notify();
    let part = null;
    try {
      const cmd = commands(await this.system(on));
      if (!this.downloadsFolder) {
        const r = await helper("folder");
        if (r.code || !r.stdout.trim()) throw new Error(reason(r.stderr, "couldn't find the Downloads folder"));
        this.downloadsFolder = r.stdout.trim();
      }
      const stat = await there(on, cmd.size(item.remote));
      if (stat.code) throw new Error(reason(stat.stderr, "couldn't read the file"));
      const size = Number(stat.stdout.trim());
      if (!(size >= 0)) throw new Error(`unexpected size: ${stat.stdout.trim()}`);
      item.size = size;
      part = `${this.downloadsFolder}${windows() ? "\\" : "/"}remote-transfer-${item.id}.part`;
      let got = 0;
      do {
        const r = await helper("recv", { machine: on, part, offset: got, argv: cmd.read(item.remote, got / PIECE_BLOCK) });
        if (r.code) throw new Error(reason(r.stderr || r.stdout, `download failed (${r.code})`));
        const now = Number(r.stdout.trim());
        if (!(now >= got)) throw new Error(`unexpected answer: ${r.stdout.trim()}`);
        if (now === got && now < size) throw new Error("the file changed while it was downloading");
        got = now;
        item.done = got;
        cx.notify();
      } while (got < size);
      if (got !== size) throw new Error("the file changed while it was downloading");
      item.status = "placing";
      cx.notify();
      const r = await helper("finish", { part, name: item.name });
      if (r.code) throw new Error(reason(r.stderr, "couldn't save it in Downloads"));
      item.landed = r.stdout.trim();
      item.status = "done";
    } catch (e) {
      item.status = "failed";
      item.error = String(e?.message ?? e);
      if (part) helper("discard", { part }).catch(() => {});
    }
  }

  reveal(path) {
    helper("reveal", { path, uri: windows() ? null : fileUri(path) }).catch(() => {});
  }

  // ---- Both ----

  // One file at a time each way, oldest first.
  pump(kind, cx) {
    this.publishBusy();
    if (this.running[kind]) return;
    this.running[kind] = true;
    const list = () => (kind === "upload" ? this.uploads : this.downloads);
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          const item = [...list()].reverse().find((i) => i.status === "waiting");
          if (!item) break;
          await (kind === "upload" ? this.upload(item, cx) : this.download(item, cx));
          this.publishBusy();
          cx.notify();
        }
      } finally {
        this.running[kind] = false;
        this.publishBusy();
      }
    });
  }

  // Shared "remote-transfer.busy": the panes with transfers waiting or under way,
  // for their headers' spinner (set only when the list changes).
  publishBusy() {
    const ended = (i) => i.status === "done" || i.status === "failed";
    const busy = [...new Set([...this.uploads, ...this.downloads].filter((i) => !ended(i)).map((i) => i.pane))].sort();
    const key = JSON.stringify(busy);
    if (key === this.busyKey) return;
    this.busyKey = key;
    setShared(BUSY, busy);
  }

  label(t, text) {
    return div().text_size(10.5).font_semibold().text_color(t.dim).child(text);
  }

  iconButton(t, id, icon, action, spin = false) {
    return div().id(id).size(22).flex_none().flex().items_center().justify_center().rounded(4)
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => action(cx))
      .child(svg(icon).size(13).when(spin, (el) => el.spin(900)));
  }

  item(t, kind, item) {
    const landedName = item.landed ? basename(item.landed) : null;
    const renamed = landedName && landedName !== item.name;
    const busy = item.status === "moving" || item.status === "placing";
    const percent = item.size ? Math.min(100, Math.round((item.done / item.size) * 100)) : 0;
    const right = item.status === "moving" ? (item.size == null ? "" : `${percent}%`)
      : item.status === "placing" ? "saving"
      : item.status === "waiting" ? "waiting"
      : item.status === "done" ? bytes(item.size)
      : "";
    const mark = busy
      ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
      : item.status === "done"
        ? svg("mods/workspace-chrome/check.svg").size(12).flex_none().text_color(t.done)
        : item.status === "failed"
          ? div().size(12).flex_none().flex().items_center().justify_center().child(div().size(7).rounded(4).bg(t.blocked))
          : div().size(12).flex_none().flex().items_center().justify_center().child(div().size(5).rounded(3).bg(t.dim));
    const reveal = kind === "download" && item.status === "done";
    return v_flex()
      .id(`rt-${kind}-${item.id}`)
      .py(5)
      .gap(4)
      .child(h_flex().gap(8).items_center()
        .child(mark)
        .child(div().flex_1().min_w_0().truncate().text_color(item.status === "failed" ? t.muted : t.foreground).child(item.name))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(right))
        .when(reveal, (el) => el.child(this.iconButton(t, `rt-reveal-${item.id}`, "mods/workspace-chrome/folder.svg",
          () => this.reveal(item.landed)))))
      .when(item.status === "moving" && item.size > 0, (el) => el.child(
        div().ml(20).h(2).rounded(1).bg(t.border).child(div().h_full().rounded(1).bg(t.accent).w(`${percent}%`))))
      .when(Boolean(renamed), (el) => el.child(
        div().ml(20).text_size(11).text_color(t.dim).truncate().child(`saved as ${landedName}`)))
      .when(item.status === "failed", (el) => el.child(
        div().ml(20).text_size(11).text_color(t.blocked).whitespace_normal().child(item.error)));
  }

  // The list of uploads or downloads under a tab, with Clear once any has ended.
  transfers(t, kind, heading, items, grow) {
    const ended = (i) => i.status === "done" || i.status === "failed";
    return v_flex().gap(2).when(grow, (el) => el.flex_1().min_h(0)).when(!grow, (el) => el.flex_none().max_h(180))
      .child(h_flex().items_center().justify_between()
        .child(this.label(t, heading))
        .when(items.some(ended), (el) => el.child(div().id(`rt-clear-${kind}`).text_size(11).text_color(t.dim)
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => {
            if (kind === "upload") this.uploads = this.uploads.filter((i) => !ended(i));
            else this.downloads = this.downloads.filter((i) => !ended(i));
            cx.notify();
          })
          .child("Clear"))))
      .child(v_flex().id(`rt-${kind}-list`).flex_1().min_h(0).overflow_y_scrollbar()
        .children(items.map((item) => this.item(t, kind, item))));
  }

  uploadTab(t, dest, problem) {
    const ready = !problem;
    const where = ready
      ? v_flex().gap(4)
        .child(h_flex().gap(6).items_center().text_color(t.dim)
          .child(svg("mods/workspace-chrome/server.svg").size(12).flex_none())
          .child(div().flex_1().min_w_0().truncate().child(dest.machine)))
        .child(div().text_size(13).text_color(t.foreground).whitespace_normal().child(tilde(dest.folder, dest.machine)))
      : div().text_color(t.muted).whitespace_normal().child(problem);

    const zone = v_flex()
      .id("rt-drop")
      .flex_none()
      .h(150)
      .rounded(8)
      .border_1()
      .border_dashed()
      .border_color(ready ? t.input : t.border)
      .items_center()
      .justify_center()
      .gap(8)
      .text_color(ready ? t.muted : t.dim)
      .on_drop((e, cx) => this.drop(e.paths, destination(shared(TARGET)), cx))
      .when(ready, (el) => el
        .cursor_pointer()
        .on_click((_e, cx) => this.choose(cx)))
      .child(svg("mods/remote-transfer/upload.svg").size(22))
      .child(div().text_size(13).text_color(ready ? t.foreground : t.dim).child("Drop files here, or click to choose"))
      .child(div().text_size(11).text_color(t.dim).child(ready ? "Files go to the folder above" : "No folder to send to"));

    return v_flex().flex_1().min_h(0).p(12).gap(14)
      .child(v_flex().gap(6).child(this.label(t, "DESTINATION")).child(where))
      .child(zone)
      .when(this.uploads.length > 0, (el) => el.child(this.transfers(t, "upload", "UPLOADS", this.uploads, true)));
  }

  downloadTab(t, dest, problem) {
    if (problem) {
      return v_flex().flex_1().min_h(0).p(12)
        .child(div().text_color(t.muted).whitespace_normal().child(problem));
    }
    const b = this.browse;
    const query = this.filter.trim().toLowerCase();
    const shown = (b.entries ?? []).filter((e) =>
      (this.hidden || !e.name.startsWith(".")) && (!query || e.name.toLowerCase().includes(query)));
    const selected = b.entries?.find((e) => e.name === b.selected);
    const file = selected?.file ? selected : null;
    const away = b.dir && dest.folder && b.dir !== dest.folder;

    // Rows can't have handlers of their own in a virtual list: the list's
    // on_item_click gets the row's key (its name) instead. A click selects a row
    // (again: drops it); a double-click opens a folder. on_item_click has no
    // click count, so the list's own mouse-down, which comes first, keeps it.
    const row = (e) => h_flex()
      .id(`rt-entry-${e.name}`)
      .h(ROW)
      .px(8)
      .gap(8)
      .items_center()
      .rounded(4)
      .when(e.name === b.selected, (el) => el.bg(t.selected))
      .when(e.name !== b.selected, (el) => el.hover((s) => s.bg(t.hover)))
      .child(svg(e.folder ? "mods/workspace-chrome/folder.svg" : "mods/workspace-chrome/file-text.svg")
        .size(13).flex_none().text_color(e.folder ? t.muted : t.dim))
      .child(div().flex_1().min_w_0().truncate().text_color(e.folder || e.file ? t.foreground : t.dim).child(e.name))
      .when(e.file, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(bytes(e.size))));

    const status = b.error ? b.error
      : b.entries == null ? "Loading…"
      : !shown.length ? (query ? "No matches" : "Empty folder")
      : null;

    return v_flex().flex_1().min_h(0).p(12).gap(10)
      // Where: the machine, then the folder with up and reload.
      .child(v_flex().gap(6)
        .child(h_flex().items_center().justify_between()
          .child(this.label(t, "SOURCE"))
          .when(Boolean(away), (el) => el.child(div().id("rt-pane-folder").text_size(11).text_color(t.dim)
            .hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => this.go(dest.folder, cx))
            .child("Pane folder"))))
        .child(h_flex().gap(6).items_center().text_color(t.dim)
          .child(svg("mods/workspace-chrome/server.svg").size(12).flex_none())
          .child(div().flex_1().min_w_0().truncate().child(b.machine ?? dest.machine)))
        .child(h_flex().gap(4).items_center()
          .child(this.iconButton(t, "rt-up", "mods/remote-transfer/up.svg", (cx) => { if (b.dir && b.system && !isRoot(b.system, b.dir)) this.go(parentPath(b.system, b.dir), cx); }))
          .child(div().flex_1().min_w_0().text_size(13).text_color(t.foreground).truncate().text_ellipsis_start().child(tilde(b.dir, b.machine)))
          .child(this.iconButton(t, "rt-reload", "mods/remote-transfer/refresh.svg", (cx) => this.reload(cx), b.loading))))
      // Filter, and whether dotfiles show.
      .child(h_flex().gap(6).items_center()
        .child(div().id("rt-filter").flex_1().min_w(0).h(26).px(8).flex().items_center().rounded(6)
          .border_1().border_color(t.input).bg(t.background)
          .child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("rt-hidden").h(26).px(8).flex().items_center().rounded(6).text_size(11)
          .border_1().border_color(this.hidden ? t.accent : t.input)
          .text_color(this.hidden ? t.foreground : t.dim)
          .on_click((_e, cx) => { this.hidden = !this.hidden; cx.notify(); })
          .child(".*")))
      // The folder.
      // (The list fills an absolutely placed box: it needs a definite height.)
      .child(div().id("rt-folder-box").flex_1().min_h(0).relative().rounded(6).border_1().border_color(t.border)
        .on_mouse_down("left", (e) => { this.clicks = e.click_count; })
        .when(Boolean(status), (el) => el.child(div().p(8).text_color(b.error ? t.blocked : t.dim).whitespace_normal().child(status)))
        .when(!status, (el) => el
          .child(div().absolute().inset_0().p(2)
            .child(v_virtual_list("rt-folder", shown.length, ROW, (i) => shown[i].name,
              (range) => shown.slice(range.start, range.end).map(row))
              .on_item_click((name, cx) => {
                const e = b.entries?.find((x) => x.name === name);
                if (!e) return;
                if (this.clicks >= 2) {
                  if (e.folder) this.go(joinPath(b.system, b.dir, e.name), cx);
                  else { b.selected = e.name; cx.notify(); }
                } else {
                  b.selected = b.selected === e.name ? null : e.name;
                  cx.notify();
                }
              })
              .size_full()))
          .child(Scrollbar.vertical("rt-folder").viewport_from_layout().absolute().inset_0())))
      // The selection and the button that fetches it.
      .child(h_flex().flex_none().gap(8).items_center()
        .child(v_flex().flex_1().min_w_0()
          .child(div().truncate().text_color(selected ? t.foreground : t.dim).child(selected ? selected.name : "Select a file"))
          .child(div().text_size(11).text_color(t.dim).child(selected?.folder ? "Double-click to open" : "Saves to Downloads")))
        .child(div().id("rt-download").flex_none().h(26).px(12).flex().items_center().rounded(6).text_size(12).font_medium()
          .bg(file ? t.solid : t.border).text_color(file ? t.solid_foreground : t.dim)
          .when(Boolean(file), (el) => el.on_click((_e, cx) => this.fetch(cx)))
          .child("Download")))
      .when(this.downloads.length > 0, (el) => el.child(this.transfers(t, "download", "DOWNLOADS", this.downloads, false)));
  }

  render(cx) {
    if (props()?.overlay) return div();
    const t = theme();
    const dest = destination(shared(TARGET));
    const problem = !dest ? "Open this from the transfer button in a remote pane's header."
      : !dest.machine ? "This pane is on this computer."
      : !dest.folder ? "This pane's folder isn't known yet."
      : null;
    const tab = shared(TAB) === "download" ? "download" : "upload";
    keepToTab();
    this.follow(problem ? null : dest, cx);

    const tabButton = (id, text) => div().id(`rt-tab-${id}`).h_full().flex().items_center()
      .border_b(2).border_color(tab === id ? t.accent : "#00000000")
      .text_color(tab === id ? t.foreground : t.dim)
      .when(tab !== id, (el) => el.hover((s) => s.text_color(t.muted)))
      .on_click(() => setShared(TAB, id))
      .child(text);

    return v_flex()
      .id("rt-root")
      .size_full()
      .bg(t.chrome)
      .border_l_1()
      .border_color(t.border)
      .text_size(12)
      .text_color(t.foreground)
      .child(h_flex().flex_none().h(30).pl(12).pr(6).gap(14).items_center().border_b_1().border_color(t.border).font_medium()
        .child(tabButton("upload", "Upload"))
        .child(tabButton("download", "Download"))
        .child(div().flex_1())
        .child(this.iconButton(t, "rt-close", "mods/pane/close.svg", () => close())))
      .child(tab === "upload" ? this.uploadTab(t, dest, problem) : this.downloadTab(t, dest, problem));
  }
}
