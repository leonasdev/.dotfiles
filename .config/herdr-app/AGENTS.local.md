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
  status bar (`mods/sandbox-badge/`, in the sandbox's own layout only).
- More than one agent may use the sandbox at a time, and syncing this folder
  into it replaces what another agent was testing there. Before copying a
  sandbox file back, diff it against this folder: copy back only your changes.

## Clones of shipped layouts and mods

My layout is `leonasdev` (my personal one), a clone of `main`. Clones don't
get Herdr's updates: the shipped originals stay next to them, so compare the
two (for example `diff layouts/main.json layouts/leonasdev.json`) and merge
Herdr's changes by hand. Keep each clone's changes small.

Naming: the layout's own mods are `leonasdev-<region>`, named after the part
of the window they draw (sidebar, titlebar, statusbar), not after a feature,
so new features fit under the same name. The prefix keeps them clear of
Herdr's shipped mod names. A new feature goes into its region's mod, or a new
`leonasdev-<region>` mod for a new region.

- `layouts/leonasdev.json`: `main` with the sidebar as the only navigation:
  - no tab bar: its block shows `leonasdev-titlebar` instead (34px);
  - no agents list: the sidebar holds only `leonasdev-sidebar`;
  - the status bar uses `leonasdev-statusbar`;
  - pane headers use `leonasdev-pane`.
  The Files / Changes panel is still in the layout but has no buttons for now.
- `mods/leonasdev-sidebar/` (clone of `spaces`): one tree, machine → space → tab.
  - Machines: section headings in the shipped size and grey (11px, `dim`); a
    `border`-coloured line runs from the name to the status dot, with 10px
    above each but the first; only the status dot until hovered, then +
    (new space) and the fold arrow. Plain cursor; click folds.
  - Spaces: plain 12px `dim` labels with no avatar, 22px rows; click folds;
    + (new tab) and the arrow on hover (the arrow lights up on hover like the +);
    folded, the tab count and most urgent status (the old spinner / "Needs you"
    marks, at the row's end: there is no card there).
  - Tabs: one 13px, 34px-high row each, showing the tab's focused pane (else
    its lead): its deck, label, folder for a shell, time (× on hover closes the
    tab). Click shows the tab. No pointer cursor on tab or pane rows (only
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
    (`tab.status`, so another pane needing me shows too): blocked red, done
    blue, working yellow and pulsing; nothing when idle.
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
- `mods/leonasdev-titlebar/` (new): a thin bar with "space / tab" and the window
  buttons; its block is `window_drag`.
- `mods/leonasdev-statusbar/` (clone of `workspace-status`): shows a solid `ZOOM` chip
  at the start of the status bar while the shown tab is zoomed, like tmux's
  Z flag. Click it to unzoom. While copy mode runs, a yellow `COPY` chip
  (`ansi3` on `background`) comes before it.
- `mods/leonasdev-pane/` (clone of `pane`): the pane header. In copy mode it
  shows tmux's position, `[from_bottom/history]`, as a yellow chip at its right
  (shared `copy-mode`).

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
- `h` / `j` / `k` / `l` end a zoom before moving, like tmux's select-pane
  (`goPane` in `main.js`); `m` zooms.
- `Enter` opens copy mode (`mod.open` copy-mode).

### copy-mode

- My own, written 2026-12-03: tmux's vi copy mode. An invisible 1×1 popup
  holds the keyboard while it runs; it publishes shared `copy-mode`
  (`{terminal, pane, mode, end, from_bottom, total, history}`) for the
  status bar's COPY chip and the pane header's position.
- Keys: `h j k l` / arrows (with counts: `5j`), `0` `^` `$`, `g` `G`,
  `ctrl-b` `ctrl-f` `ctrl-u` `ctrl-d`, `v` / `V` (again: drop the selection),
  `y` copies and stays in copy mode (selection dropped, like my tmux),
  `Enter` copies and leaves, `q` / `Esc` / `ctrl-c` leave. Leaving clears the
  selection and scrolls back to the bottom. `herdr-app do copy-mode.<key>`
  presses a key (how it was tested).
- Herdr 0.1.18 has no copy cursor, so a one-cell selection is the cursor: in
  cursor mode the position is tracked in the mod and the view scrolled with
  `terminal.scroll`; while selecting, `terminal.adjust_selection` moves the
  end. Herdr's line mode turns into a character selection once the end moves,
  so `V` re-adds `line_end` / `line_start` after each motion.
- Not done yet (needs text): `w` `b` `e`, search `/ ? n N`, a `$` without the
  one-frame stretch. Wait for the release after 0.1.18 with herdr-app PR #1558
  (`terminalRows`, `terminal.select {to}`, `terminal.send_key`), not `hc read`
  (it starts in over a second here, and its lines don't match wrapped rows).
  Then also simplify `V` and selections with `select {to}`, and send
  tmux-prefix's literal prefix with `terminal.send_key` instead of `hc keys`.
  See herdr-app issue #1287 for the missing copy-cursor API.

## Theme

### my-colorscheme

- Source: https://github.com/leonasdev/my-colorscheme (private), a Neovim
  colorscheme. Use only its palette colors (the ones already in this file).
- Flat UI on purpose, following the Neovim design: everything on base,
  surface only for selected/raised items, overlay for borders and inputs.
