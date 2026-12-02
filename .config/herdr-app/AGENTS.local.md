# My Herdr setup

This folder is tracked in my dotfiles (bare repo, `git dotfiles`), shared by
every machine. Only these files are mine; everything else here is Herdr's
(shipped, rewritten on start, or state) and is not tracked:

- `AGENTS.local.md` (this file)
- `keys.json`
- `settings.json`
- `themes/my-colorscheme.json`
- `mods/tmux-prefix/`

Develop in place here, then commit with `git dotfiles`. Don't edit shipped
layouts or mods; clone them first (`mod.clone` / `layout.clone`).

## Mods

### tmux-prefix

- From `herdrdev/herdr-layout-examples` (folder `tmux-prefix/`), installed
  2026-11-30.
- Heavily modified; it's my own version now. Don't sync it with upstream or
  "fix" it back to the original.
- `ctrl-a` prefix, no visible popup. Bindings are `BINDINGS` in `main.js`;
  the openers are the `ctrl-a` entries in `keys.json`.

## Theme

### my-colorscheme

- Source: https://github.com/leonasdev/my-colorscheme (private), a Neovim
  colorscheme. Use only its palette colors (the ones already in this file).
- Flat UI on purpose, following the Neovim design: everything on base,
  surface only for selected/raised items, overlay for borders and inputs.
