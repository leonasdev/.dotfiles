#!/bin/sh
# Turn ~/.config/dotfiles/hidden into this machine's sparse-checkout patterns
# and apply them. Runs under Git's sh on Windows too (via `git dotfiles-hide`).
set -e

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=macos ;;
  MINGW* | MSYS* | CYGWIN*) os=windows ;;
  *) echo "apply-hidden: unknown OS $(uname -s)" >&2; exit 1 ;;
esac

# Ask the `git dotfiles` alias where the repo lives, so this works wherever it was cloned.
git_dir="$(git dotfiles rev-parse --absolute-git-dir)"
mkdir -p "$git_dir/info"
{
  echo '/*'
  while read -r path oses; do
    case "$path" in '' | '#'*) continue ;; esac
    case " $oses " in
      *" $os "*) ;;           # belongs to this OS: keep it in ~
      *) echo "!$path" ;;     # everything else: hide it
    esac
  done < "$HOME/.config/dotfiles/hidden"
} > "$git_dir/info/sparse-checkout"

git dotfiles sparse-checkout init --no-cone
echo "apply-hidden ($os):"; grep '^!' "$git_dir/info/sparse-checkout" | sed 's/^!/  hidden: /'
