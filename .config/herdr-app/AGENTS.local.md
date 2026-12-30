# My Herdr setup

This folder is tracked in my dotfiles (bare repo, `git dotfiles`), shared by
every machine. Only these files are mine; everything else here is Herdr's
(shipped, rewritten on start, or state) and is not tracked:

- `AGENTS.local.md` (this file)
- `keys.json`
- `settings.json`
- `themes/my-colorscheme.json`
- `mods/tmux-prefix/`
- `layouts/leonasdev.json`
- `mods/leonasdev-statusbar/`
- `mods/leonasdev-sidebar/`
- `mods/leonasdev-titlebar/`
- `mods/leonasdev-pane/`
- `mods/copy-mode/`
- `mods/remote-transfer/`

Develop in place here, then commit with `git dotfiles`. Don't edit shipped
layouts or mods; clone them first (`mod.clone` / `layout.clone`).

## Testing: use a sandbox window, not mine

I keep working in my Herdr window while you develop, so never run commands
that change it (`pane.split` / `zoom` / `close`, `layout.switch`,
`app.theme`, opening overlays). Read-only calls (`status`, `ls`, `shot`,
`check`) are fine.

- Run a second window with its own home:
  `HERDR_APP_HOME="$HOME/.cache/hsb" nohup herdr-app &`, and prefix every
  CLI call for it with that variable. Keep the path short: the control socket
  path must fit SUN_LEN.
- Copy the files you're changing there, test and screenshot there, and copy
  them back here only after I approve.
- Both windows share herdr-core, so spaces, tabs and terminals are shared;
  layout, focus, zoom, theme, mods and keys are per window. Do pane
  experiments only in the sandbox's own `sandbox` space (folder
  `~/.cache/hsb-work`).
- The sandbox shows a small yellow SANDBOX label at the right end of its
  status bar (`mods/sandbox-badge/`). It's in the sandbox's own layout only,
  `layouts/sandbox.json` there: `leonasdev.json` with the status block in a
  row beside a 76px `sandbox-badge` block. Keep the sandbox on that layout
  (don't `layout.switch` it to `leonasdev`), and when `leonasdev.json`
  changes, make the same change in `sandbox.json`.
- More than one agent may use the sandbox at a time, and syncing this folder
  into it replaces what another agent was testing there. Before copying a
  sandbox file back, diff it against this folder: copy back only your changes.

## Clones of shipped layouts and mods

My layout is `leonasdev` (my personal one), a clone of `main`. Clones don't
get Herdr's updates: the shipped originals stay next to them, so compare the
two (for example `diff layouts/main.json layouts/leonasdev.json`) and merge
Herdr's changes by hand. Keep each clone's changes small.

Last synced with `main` 0.1.20 on 2026-12-04 (`cloned_from` says so): from it
come the sheet (panes joined by 1px lines, veil, square focus line), the
sidebar's top (`sheet-side`), the window background (`chrome`), the
`pane_gaps` / `sidebar_button` options and the pane header's branch and
program background. Left out on purpose: its tab bar, agents list, the
Files / Changes panel and no status bar. Its 0.1.18 version is in this
repo's history (first commit of `layouts/my-main.json`, `6cb9d67`).

Naming: the layout's own mods are `leonasdev-<region>`, named after the part
of the window they draw (sidebar, titlebar, statusbar), not after a feature,
so new features fit under the same name. The prefix keeps them clear of
Herdr's shipped mod names. A new feature goes into its region's mod, or a new
`leonasdev-<region>` mod for a new region.

- `layouts/leonasdev.json`: `main` with the sidebar as the only navigation:
  - sidebar (268px): top 46px is the shipped `sheet-side` (`part: top`: the
    search field that opens the palette, the fold button); the list is
    `leonasdev-sidebar`; the foot (32px) is `leonasdev-sidebar` with
    `part: foot` (only Settings, at the right, no line above);
  - a 1px `border` divider between the sidebar and the rest (root `divider`);
  - no tab bar: its block shows `leonasdev-titlebar` instead (34px);
  - the sheet, as `main` 0.1.20 draws it but square (no `corners`, so the
    focus line is square too) and with no margins: the tab block's panes are
    joined by 1px lines (block background `border`, `gap: 1`), `veil: 0.15`,
    `focus_lone: false`; headers are `leonasdev-pane` (30px,
    `program_background`). `sheet-left-margin` stays at 0px: sheet-side's
    hide shows it by id;
  - `transfer` (280px, hidden), the last child of `work-body`, right of the
    sheet: the `remote-transfer` panel, shown and hidden by that mod and the
    pane header (the sandbox's `sandbox.json` has it too);
  - the status bar (28px) uses `leonasdev-statusbar`, right under the sheet;
  - `terminal_padding` [6, 6] (horizontal, vertical).
  Settings > Look options: Pane gaps (main's, without its panel part; 4 / 8 /
  12 make square cards), Sidebar button (rail or hide; read by sheet-side and
  leonasdev-titlebar), Space marks (none / color / letter; leonasdev-sidebar),
  Status bar (hides the `status` block), Tab time (leonasdev-sidebar),
  Helpers (show / folded: how a tab's helpers start; leonasdev-sidebar).
- `mods/leonasdev-sidebar/` (clone of `spaces`): one tree, machine → space → tab.
  - With props `{ part: "foot" }` it draws only the sidebar's foot: the
    Settings button (with Herdr's dot while an app update waits), and starts
    none of the list's polling.
  - Space marks (layout option, default none): a color dot or a letter square
    before a space's name (not a worktree's), as sheet-side draws them, in the
    space's color from shared `space.colors`; the rail shows them a size up.
  - Folders read `~` on remote machines too: each connected machine's home is
    asked once (`exec pwd` there) into shared `machine.homes`, which
    leonasdev-pane reads as well (`home()` is this computer's only).
  - Machines: section headings in the shipped size and grey (11px, `dim`); a
    `border`-coloured line runs from the name to the status dot, with 10px
    above each but the first; only the status dot until hovered, then +
    (new space) and the fold arrow. Plain cursor; click folds.
  - Spaces: plain 12px `dim` labels with no avatar, 22px rows; click folds;
    + (new tab) and the arrow on hover (the arrow lights up on hover like the +);
    folded, the tab count and most urgent status (the old spinner / "Needs you"
    marks, at the row's end: there is no card there).
  - Tabs: one 13px, 34px-high row each, showing the tab's focused pane (else
    its lead): its deck, label, folder for a shell, time (the Tab time option;
    × on hover closes the tab). Click shows the tab. No pointer cursor on tab or pane rows (only
    buttons such as a machine's login Copy have one).
  - The deck, modelled on Rex: the tab's panes as program cards (26×20, glyph
    16px; Herdr's program table gives the tile colour and glyph colour, like the
    Terminals layout's tab bar) stacked straight behind each other, each card
    further back 3px higher and 2px narrower a side, 4 at most. Order: the shown
    pane, then by recent focus (`localStorage` `tabs.focus-order`). The whole
    deck, peeks included, is centred in the row. Changes slide natively
    (`transition`, 220 ms); cards past the fourth stay, invisible, so they slide
    back in. Card ids carry their deck's key, or the open list's cards would
    share motion with the deck's.
  - Status: a dot on the deck's top-right corner, the tab's most urgent status
    (`tab.status` and its helpers', so another pane or a helper needing me
    shows too): blocked red, done blue, working yellow and pulsing; nothing
    when idle.
  - Helpers (terminals an agent started with `hc run`) are listed under their
    starter's tab as a tree (`├ └ │` lines, nested ones further in), each with
    a small card, status dot and name; they slide open and shut like the pane
    list. A click peeks at one; one kept in a tab of its own is listed too,
    with a grey ↗, and a click goes to that tab (its own helpers are listed
    there, not here); one kept as a pane in the same tab is in the deck, not
    listed. The tab row has the fold arrow (with the count while folded, in the
    most urgent helper's colour): the Helpers option sets how they start, a
    tab's own choice is kept (`localStorage` `tabs.helpers-folded`), and one
    that needs me keeps them shown.
  - A split tab opens after the pointer rests on it 375 ms (the row and its
    list are one hover area; it folds 150 ms after leaving both): the deck folds
    to its front card and the other panes slide open under it, in the deck's
    order, each with its own card and status dot. Picking one swaps it with the
    front card; focus moved any other way keeps recent-focus order.
  - Indents (from the list's edge, constants at the top of `main.js`): tabs
    12px, an open tab's panes 24px. A worktree space sits beside its repo
    space's tabs (its branch icon lines up with their cards); its own tabs and
    panes are 12px further in.
  - Publishes the listed tab ids as shared `sidebar.tabs` and the agent order
    (`setAgentOrder`) in tree order.
  - Drag to reorder: a tab among its space's tabs, a space (with its tabs and
    worktrees; a worktree space itself doesn't drag) among its machine's
    spaces. A press becomes a drag after 4px. The dragged rows become a
    lifted card (border, `shadow_lg`) that follows the pointer, clamped to its
    group; their place opens as a gap where they would land and the rows in
    between slide out of the way (150 ms). A unit lands past each other one
    whose middle its edge has crossed (bottom edge going down, top edge going
    up). On release the card slides into the gap (180 ms), then
    `tab.move` / `space.move` is run, and the gap stays until the new order
    arrives. A lifted space folds its tabs away (180 ms) so only its row is
    carried, and unfolds them where it lands. Positions are in the list's
    content (pointer px divided by `settings().zoom`, plus how far the list has
    scrolled since the press), so scrolling mid-drag keeps the card and its
    landing place right; no event reports a scroll (the list takes the wheel),
    so a drag looks at the scroll offset every 32 ms while it lasts. Heights come from the row
    constants and `tabHeight()` (a tab plus its shown helpers), not from
    measuring. Hover, the + / × buttons and split tabs' hover-open pause while
    a drag runs.
  - The card is a nested view (`DragCardView`, `cx.new`) so a pointer move
    redraws only it (`cx.notify(this.card)`); the list (~10 ms a draw) is
    drawn again only when the gap moves. A transition only runs on a change
    after the draw that first gives it, hence the card's 1 ms `FOLLOW`
    transition while dragging, the space fold starting 20 ms after the lift,
    and the card's static wrapper layer.
  - Commands `leonasdev-sidebar.tab-up` / `tab-down` (from tmux-prefix's
    `C-a C-Up` / `C-Down`) move the shown tab one place in its space, no
    wrapping, using the same machinery without a card: the row itself slides
    and its neighbour goes the other way. Presses during the slide add up;
    one `tab.move` is run when they stop. Where its rows aren't drawn (rail,
    folded space or machine) the move is just made.
  - Jump labels for tmux-prefix's `C-a f`: every tab, and every folded space,
    gets a key that stays with it while it lives (`localStorage`
    `jump.labels`): easiest first (`a s d f g h j k l`, then `q w e r ...`,
    `z x c ...`, then the same in capitals); a closed tab's key goes to the
    next new tab, and a folded space loses its key when unfolded. A machine
    that isn't ready keeps its tabs' keys. Published as shared
    `sidebar.labels` (`{ key: { kind: "tab" | "space", id } }`), tabs in
    folded spaces included, so a remembered key works unseen. While shared
    `jump` is set, each key shows as a keycap (`raised`, `input` border, 2px
    at the bottom) at the row's end, in place of the tab's time (a folded
    space's after its count): it never covers the cards. Nothing else changes
    (I tried fading the rest, as easymotion does, and didn't keep it). Not on
    the rail.
  - Commands `leonasdev-sidebar.scroll-down` / `scroll-up` (tmux-prefix's
    `C-a C-d` / `C-u`) scroll the list about half a page. The scroll handle can
    only bring a child into view (least movement), so `scrollPage` picks the
    child whose bottom (top) is about half a page past the list's bottom (top)
    from the children's heights, recorded as `grouped()` makes them
    (`this.heights`: rows from the constants and `listedHeight()`, a login note
    guessed at 41px). If the list didn't move 50 ms later (a height off), the
    next child along is tried, up to 3 times. It jumps, on purpose: I tried
    gliding it (rows moved back by `top`, then a native transition to 0) and
    didn't keep it. A scroll request lands a frame or two after the draw that
    makes it, and that frame doesn't wait for the script, so in captured frames
    the list flashed (moved back without the scroll, or scrolled without being
    moved back) whatever the timing trick, and the three list draws it needs
    (25-50 ms each) held the start back by about 0.1 s. It would need a smooth
    or pixel scroll from Herdr.
  - Keeps the pane focused before the current one, anywhere, as shared
    `focus.previous` (`{ pane, tab }`), for tmux-prefix's `C-a ;`. It starts
    empty after a restart.
  - The list's scroll area has an id (`sidebar-list`): without one its
    scrollbar can't be dragged. The shown tab's row is kept in view (its
    space's row when the space is folded, or on the rail): scrolled to when the
    shown tab or its place in the list changes, so `C-a C-j` / `C-k` wrapping
    round a long list lands on a visible row. Going up (wrapping from the
    bottom to the top included), its heading comes along when both fit: the
    machine's heading for a machine's first space, else the space's row
    (`reveal()`: that row is scrolled to first, then the tab 50 ms later, as
    one scroll request runs per frame). Going down, the tab lands at the
    bottom with its heading above it anyway. Herdr reports its size now and
    then without a change: only a real change brings that row back into view,
    or a list scrolled away from it bounces back.
- `mods/leonasdev-titlebar/` (new): a thin bar with "machine / space / tab"
  (the machine with its server / monitor icon) and the window buttons; its
  block is `window_drag`. It stands in for main's tab bar on the sidebar:
  while the sidebar is hidden it shows the Show sidebar button, and it moves
  the sidebar between rail and hidden when the Sidebar button option changes.
  `sidebar.js` is a copy of Herdr 0.1.20's `sheet-tabs/sidebar.js` (the same
  file sheet-side uses): keep it in step when Herdr changes that file.
- `mods/leonasdev-statusbar/` (clone of `workspace-status`): shows a solid `ZOOM` chip
  at the start of the status bar while the shown tab is zoomed, like tmux's
  Z flag. Click it to unzoom. While copy mode runs, a yellow `COPY` chip
  (`ansi3` on `background`) comes before it. Then the branch and the agent
  count; no machine (the titlebar has it) and no palette hint. After the
  count, where tmux-prefix's `C-a Space` goes next: `next ● space › name`
  with `+N` for the rest of the queue, in the agent's status colour (click to
  go). Hidden when no agent needs me or the only one is the shown one. Its
  `attentionQueue` must stay the same as tmux-prefix's.
- `mods/leonasdev-pane/` (clone of `pane`): the pane header: icon, name, folder
  and its git branch (`~` for home, remote machines included), status. No line
  under it. With the layout's `program_background`, a full-screen program's
  background shows under it, with black or white text (as sheet-pane does).
  In copy mode it shows tmux's position, `[from_bottom/history]`, as a yellow
  chip at its right (shared `copy-mode`), with `(12 results)` after a search.
  On another machine's terminals, hovering also shows a transfer button (⇅,
  before split) that opens `remote-transfer` for that pane, or closes it when
  it already shows that pane; while open for it the button stays in the accent,
  and while the pane has transfers under way it is a spinner. It also shows the
  panel again when the pane's tab comes back (see remote-transfer). Its
  `toggleTransfer` and shared keys must stay the same as remote-transfer's.

## Mods

### tmux-prefix

- From `herdrdev/herdr-layout-examples` (folder `tmux-prefix/`), installed
  2026-11-30.
- Heavily modified; it's my own version now. Don't sync it with upstream or
  "fix" it back to the original.
- `ctrl-a` prefix, no visible popup. Bindings are `BINDINGS` in `main.js`;
  the openers are the `ctrl-a` entries in `keys.json`.
- `?` lists the bindings in a dialog, like tmux's list-keys (the same mod with
  props `{list: true}`; rows come from `BINDINGS`); any key closes it.
- `ctrl-j` / `ctrl-k` walk the sidebar's tabs top to bottom across spaces and
  machines (shared `sidebar.tabs` from `leonasdev-sidebar`), wrapping around.
- `C-d` / `C-u` (repeatable) scroll the sidebar half a page down / up, like
  vi's, through `leonasdev-sidebar.scroll-down` / `scroll-up` (nothing without
  that sidebar). They work inside `f` too (labels are letters, so not j / k):
  scroll to a label further down, then press it.
- `h` / `j` / `k` / `l` end a zoom before moving, like tmux's select-pane
  (`goPane` in `main.js`); `m` zooms. `H` / `J` / `K` / `L` (repeatable)
  resize, like tmux's resize-pane: `pane.resize` moves the nearest border
  40px that way. The arrow keys (repeatable) swap the focused pane with its
  neighbour that way (`pane.swap`; focus goes with it). They replaced
  keys.json's `alt-shift-h/j/k/l`.
- `&` closes the tab, like tmux's kill-window (Herdr asks only for a space's
  last tab). It replaced keys.json's `ctrl-shift-w`, too easy to hit.
- `Enter` opens copy mode (`mod.open` copy-mode).
- `c` makes the new tab last in its space, like tmux's new-window (`newTab`:
  `tab.new`, then `tab.move` with no id, which moves the new, shown tab).
  `ctrl-shift-t` (keys.json's plain `tab.new`) still puts it after the shown one.
- `C-Up` / `C-Down` (repeatable) move the shown tab up / down in its space:
  through `leonasdev-sidebar.tab-up` / `tab-down` when that sidebar shows (it
  animates the move), else a plain `tab.move`.
- Jumps that don't walk past other agents (walking with `C-j` / `C-k` turns
  every finished agent on the way idle):
  - `Space` (repeatable) goes to the next agent that needs me: blocked first,
    then done, each oldest first (`since`); from one in the queue, to the one
    after it (wrapping). A done agent leaves the queue once looked at, so
    pressing on works through it. `agent.focus` does the going.
  - `f` shows `leonasdev-sidebar`'s jump labels (sets shared `jump`; `close()`
    clears it however the popup goes) and the next key picks one
    (`tab.select`, or `space.select` for a folded space).
  - `;` goes back to the pane focused before (shared `focus.previous` from
    `leonasdev-sidebar`), across tabs and spaces, like tmux's last-pane.
- `herdr-app do tmux-prefix.<key>` presses a key in an open prefix
  (`mod.open:tmux-prefix` first; `tmux-prefix.f` then `tmux-prefix.a`), as
  copy-mode's commands do: how it is tested. `send-prefix` is the `ctrl-a`
  binding in `mod:tmux-prefix`.
- `C-a C-a`, and keys typed in a repeat window, go to the program with
  `terminal.send_key` (keys.json syntax: `ctrl-a`, `shift-x`, `\`), not
  `hc keys`, which takes over a second to start here.

### copy-mode

- My own, written 2026-12-03 (phase 2 on Herdr 0.1.20): tmux's vi copy mode.
  An invisible 1×1 overlay holds the keyboard while it runs; it publishes
  shared `copy-mode` (`{terminal, pane, mode, cursor, from_bottom, total,
  history, prompt, message, found, results}`) for the status bar (COPY chip,
  search prompt and result) and the pane header's `[from_bottom/history]`,
  followed after a search by tmux's `(12 results)`.
- Keys: `h j k l` / arrows, `w b e` / `W B E`, `0` `^` `$` (whole lines,
  following wraps), `g` `G`, `H` `M` `L`, `ctrl-b` `ctrl-f` `ctrl-u` `ctrl-d`,
  counts (`5j`, `3w`); `v` / `V` (again: drop it; the other: switch), `o` swaps
  the selection's ends; `/` `?` search, `n` `N` repeat; `y` copies and stays
  (selection dropped, like my tmux), `Enter` copies and leaves.
- Only `q` leaves. `Esc` (or `ctrl-c`) cancels: a search being typed, a
  selection, a match's highlight; it never leaves. Copy mode also leaves once
  it loses the keyboard (a click on the terminal): checked every 250 ms.
  Leaving clears the selection and scrolls back to the bottom.
- The overlay is a `window`, not a popup: Herdr closes a popup on Escape before
  the mod sees it, but gives a window its Escape. A window doesn't close on a
  click beside it, hence the keyboard check.
- Herdr has no copy cursor (herdr-app #1287 asks for one), so a one-cell
  selection is the cursor, in the theme's `selection` colour (I tried yellow
  and went back). The mod keeps the cursor and the anchor itself and shows
  them with one `terminal.select {at, to}`; the view follows `to`, and line
  mode with `to` covers whole rows.
- Text comes from `terminalRows` (128 rows a call; cells with widths, and
  which rows wrap). vi word classes: blank, punctuation, word, wide (CJK), so
  中文 and ascii are separate words; a wrapped line is one line.
- Search: smartcase, wraps around, a wrapped line is one line. Reading a long
  history is slow (about 1 s for 8,000 rows), so it scans 256 rows a step
  from the cursor the search's way: it jumps as soon as the next match is
  known, then the status bar shows `/text  3/12` once the scan ends. A
  finished scan is kept for `n` / `N` until the text grows. The match is
  selected whole, and centred if it was off screen. Don't make one object per
  cell: that took over 30 s on 8,000 rows.
- `herdr-app do copy-mode.<key>` presses a key (how it is tested; it doesn't
  go through Herdr's key handling, so try Escape by hand).

### remote-transfer

- My own, written 2026-12-04..07: a side panel (the layout's `transfer` block)
  that moves files between this computer and a pane's folder on another
  machine, through herdr-core (so over the same connection as the machine's
  terminals, no scp). Named after its feature, not `leonasdev-<region>`: it is
  a standalone mod that any layout with a `transfer` block can use.
- Opened for a pane by the pane header's ⇅ (again on the same pane: closed) or
  the palette's "Transfer files with this pane" (the focused pane; an
  invisible 1×1 overlay copy toggles it and closes itself). Shared keys:
  `remote-transfer.target` (the pane), `.open` (the pane it is open for; only
  ⇅ and × clear it), `.opened` (changes on each open: Download goes back to the
  pane's folder), `.tab` (upload / download), `.busy` (panes with transfers
  waiting or under way). On another tab the panel hides itself; the pane's
  header shows it again when its tab comes back. Transfers go on while hidden.
- Two tabs. Upload: drop files on the dashed area or click it (system file
  picker); they go into the pane's live folder at drop time. Download: a
  folder view starting at the pane's folder (↑, ↻, filter, `.*` for dotfiles);
  a click selects a row, a double-click opens a folder (the virtual list's
  `on_item_click` has no click count, so the box's own mouse-down keeps it);
  Download fetches the selected file into this computer's Downloads; a done
  row's folder icon shows it in the file manager. Files only, no folders yet.
- Never overwrites: on the other machine `foo-1.txt` (Linux, macOS) or
  `foo (1).txt` (Windows); in Downloads `foo (1).txt` everywhere, as browsers.
- herdr-core takes and gives at most 8 MB a call (`hc put`, `hc exec -i` and
  `hc exec`'s output alike), so files move in 7 MiB pieces, one call each,
  which also drives the progress bar. About 2 MB/s to a Linux machine over an
  ssh tunnel; a Windows machine is slower (a PowerShell start per piece).
- Three parts: `transfer.ps1` (this computer on Windows) and `transfer.sh`
  (macOS, Linux) do the same actions (send, recv, discard, reveal);
  `remote.js` builds what runs on the other machine for its system,
  asked once with `uname -s` (none, MINGW or MSYS: Windows): GNU tools on
  Linux, BSD-safe ones on macOS (`find -exec stat -f`), PowerShell
  `-EncodedCommand` on Windows. Uploads stage in `~/.cache/remote-transfer/`
  there; downloads in `Downloads/remote-transfer-<id>.part` here.
- Starting a program is the slow part on this Windows computer: about 0.3 s for
  any (even `cmd /c exit`, with no CPU used; probably the antivirus's checks),
  0.7 s for Windows PowerShell, 1.3 s for `pwsh`; and each `exec` from a mod
  takes about 0.6 s, `{ on }` included. So keep the number of calls down.
  `recv` does a whole small download in one: it finds Downloads (from the
  registry; the shell's COM object takes 0.5 s), fetches the piece, and after
  the last one (not full, or reaching `-Size`) moves the file into place. Only
  a file that fills the first piece has its size asked, for the progress bar
  and to notice it changing. A small download went from 3-4.5 s to 1.6 s
  (2026-12-30). Uploads still take a call each to make the staging folder,
  send and place.
- Tested: Windows here with Linux and Windows machines (a Windows machine was
  this computer, added with `hc machine add --temp` on a second core session,
  `HC_SESSION`); `transfer.sh` under Git Bash. The one-call download
  (2026-12-30) only with a Linux machine. Not tried yet: macOS and Linux
  here, and a macOS machine (its listing is untested).
- Gotchas found: Windows PowerShell's `ConvertFrom-Json` writes an array as
  one object (don't wrap it in `@()`); PowerShell writes progress to a
  redirected stderr as CLIXML (set `$ProgressPreference = 'SilentlyContinue'`);
  a virtual list's rows can't have `on_click`; rows only draw in a box with a
  definite height (an absolutely placed one).
- `herdr-app do remote-transfer.upload` / `.download` switch the tab (a shown
  panel only).

## Theme

### my-colorscheme

- Source: https://github.com/leonasdev/my-colorscheme (private), a Neovim
  colorscheme. Use only its palette colors (the ones already in this file).
- Flat UI on purpose, following the Neovim design: everything on base,
  surface only for selected/raised items, overlay for borders and inputs.
