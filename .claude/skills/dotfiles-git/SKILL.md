---
name: dotfiles-git
description: >-
  Leon's dotfiles: a bare git repo whose work tree is $HOME, shared by Linux, macOS and Windows. Use when running git on, adding, or restructuring a file under $HOME that belongs to it (~/.config/, ~/.claude/, install scripts, etc.): run `git dotfiles <subcommand>` instead of plain `git`, and follow its one-branch cross-OS layout. Not for projects with their own .git/ (e.g. ~/work/*, ~/personal/projects/*), which use plain git.
---

# Leon's dotfiles

A bare repo with `$HOME` as the work tree, on a single `master` branch used by Linux, macOS and Windows.

## Running git

Use `git dotfiles <subcommand>` with the same args and flags you would give `git`. Plain `git` finds no `.git/` in `$HOME`, so it errors out or walks up into an unrelated repo. To check whether a path is tracked: `git dotfiles ls-files <path>`.

The repo lives at `~/.dotfiles` or `~/personal/.dotfiles` depending on the machine; the alias is the source of truth (`git config --global alias.dotfiles`). Never hardcode the path; in scripts use `git dotfiles rev-parse --absolute-git-dir`.

## Gotchas

- **New files are invisible to status.** `status.showUntrackedFiles` is `no`. Add new files explicitly with `git dotfiles add <path>` and tell the user which ones you added.
- **Some tracked files are deliberately not on disk.** Paths listed in `~/.config/dotfiles/hidden` (README.md, install.sh, install.ps1, and other OSes' folders such as `~/Library/` on Linux) are kept out of `~` by sparse-checkout. They are still in the repo, not deleted, so never recreate them. Read one with `git dotfiles show HEAD:<path>`. To edit one: `git dotfiles-show` (all files appear), edit and commit, then `git dotfiles-hide`.
- **Stage only what you changed.** Files such as `~/.claude/settings.json` often carry unrelated local edits. Add paths explicitly; never `add -A` or `commit -a`.

## Cross-OS layout

Never create per-OS or per-machine branches; the old ones survive only as `archive/*` tags.

- **Small per-OS differences** go inside the config as conditionals: nvim `_G.IS_WINDOWS` / `_G.IS_MAC` / `_G.IS_WSL` (`lua/base/globals.lua`), fish `switch (uname)`, tmux `if-shell 'uname | grep -q Darwin'`.
- **A file only one OS uses** is committed at its real path; other OSes just ignore it. If it sits somewhere visible in `~`, add it to `~/.config/dotfiles/hidden` with the OSes it belongs to (format is in that file's header), then run `git dotfiles-hide`. Anything under a dot-directory like `.config/` needs no entry.
- **Same content, different path per OS**: keep one copy and link to it at setup time instead of duplicating.
  - Windows runs a clean nvim for now: `~/.config/nvim` is hidden there via `~/.config/dotfiles/hidden`.
  - Rime config lives in `~/Library/Rime`: Squirrel (macOS) reads it natively, Weasel (Windows) through a junction from `%APPDATA%\Rime`. Put frontend-specific settings in `squirrel.custom.yaml` / `weasel.custom.yaml`.
- **Machine setup steps** (packages, env vars, links) go in the installer, keeping them idempotent: `~/.config/dotfiles/install/` for Ubuntu (`ubuntu.sh`), macOS (`macos.sh`, `Brewfile`) and both (`common.sh`); `install.ps1` for Windows. `install.sh` itself only bootstraps the repo.
- **Files only some machines should have**: list them in `~/.config/dotfiles/hidden` with a custom tag (e.g. `work`). A machine's tags are its OS plus the machine-local `git dotfiles config dotfiles.tags` (space-separated). Hiding a skill or config this way really disables it on other machines, unlike hiding a README.
- **Machine-local settings** (secrets, one-off tweaks) go in untracked local files that the tracked config loads if present, never in a branch.
- **The repo is public.** Anything containing company-internal details (internal URLs, project keys, processes) must not be committed here, tag or not.
- **Work-related skills live elsewhere**: the private `leonasdev/work-skills` repo, cloned at `~/.agents/work-skills` (plain git, not `git dotfiles`). Its `link.sh` / `link.ps1` symlink each skill into `~/.agents/skills` (Codex, OpenCode, Pi) and `~/.claude/skills` (Claude Code); those symlinks are untracked here. Add new work skills to that repo, then rerun the link script.

## Helper aliases

Set by the install scripts; if missing, copy the `alias.dotfiles-*` lines from `install.sh`.

| Command | Effect |
|---|---|
| `git dotfiles-hide` | Runs `~/.config/dotfiles/apply-hidden.sh`, which turns `~/.config/dotfiles/hidden` into sparse-checkout patterns for this machine's tags and applies them |
| `git dotfiles-show` | `sparse-checkout disable`: every tracked file appears in `~` |
