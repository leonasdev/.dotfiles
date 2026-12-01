#!/bin/sh
# Turn ~/.config/dotfiles/hidden into this machine's sparse-checkout patterns
# and apply them. Runs under Git's sh on Windows too (via `git dotfiles-hide`).
#
# A machine's tags are its OS plus the space-separated, machine-local
# `dotfiles.tags` setting, e.g. `git dotfiles config dotfiles.tags work`.
set -e

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=macos ;;
  MINGW* | MSYS* | CYGWIN*) os=windows ;;
  *) echo "apply-hidden: unknown OS $(uname -s)" >&2; exit 1 ;;
esac

# Ask the `git dotfiles` alias where the repo lives, so this works wherever it was cloned.
git_dir="$(git dotfiles rev-parse --absolute-git-dir)"
tags="$os $(git dotfiles config --get dotfiles.tags || true)"
mkdir -p "$git_dir/info"
{
  echo '/*'
  while read -r path wanted; do
    case "$path" in '' | '#'*) continue ;; esac
    keep=
    for tag in $tags; do
      case " $wanted " in *" $tag "*) keep=1 ;; esac
    done
    [ -n "$keep" ] || echo "!$path"   # no matching tag: hide it
  done < "$HOME/.config/dotfiles/hidden"
} > "$git_dir/info/sparse-checkout"

git dotfiles sparse-checkout init --no-cone
echo "apply-hidden (tags: $tags):"; grep '^!' "$git_dir/info/sparse-checkout" | sed 's/^!/  hidden: /'
