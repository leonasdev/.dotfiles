#!/usr/bin/env bash
# Set up leonasdev's dotfiles on Ubuntu or macOS. Safe to run again.
#
#   curl -fsSL https://raw.githubusercontent.com/leonasdev/.dotfiles/master/install.sh | bash
#
# The same command works from bash, zsh and fish. Pass options after `bash -s --`.
# Running from a pipe is safe because everything happens inside main(), which
# is only called on the last line: a partial download runs nothing, and by the
# time main() starts bash has read the whole script, so nothing left on stdin
# can be swallowed by the commands it runs.
#
# This script only bootstraps the repo. The package lists and the per-OS steps
# live in ~/.config/dotfiles/install/ and are sourced from here.
#
# Must stay compatible with bash 3.2: it is the default bash on a fresh Mac.
set -euo pipefail

REPO_URL="${DOTFILES_REPO:-https://github.com/leonasdev/.dotfiles.git}"
BRANCH="${DOTFILES_BRANCH:-master}"
UPGRADE=0
PACKAGES=1

log() { printf '\n\033[1;34m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33mwarning:\033[0m %s\n' "$*" >&2; }
die() {
  printf '\033[1;31merror:\033[0m %s\n' "$*" >&2
  exit 1
}
has() { command -v "$1" >/dev/null 2>&1; }

usage() {
  cat <<'EOF'
Usage: install.sh [--upgrade] [--no-packages]

  --upgrade      also update tools that are already installed
  --no-packages  only set up the dotfiles repo and the shell

Environment:
  DOTFILES_REPO     repo to clone (default: https://github.com/leonasdev/.dotfiles.git)
  DOTFILES_BRANCH   branch to check out (default: master)
  DOTFILES_GIT_DIR  where to clone the bare repo on first run (default: ~/.dotfiles)
EOF
}

parse_args() {
  for arg in "$@"; do
    case "$arg" in
      --upgrade) UPGRADE=1 ;;
      --no-packages) PACKAGES=0 ;;
      -h | --help) usage && exit 0 ;;
      *) usage >&2 && die "unknown option: $arg" ;;
    esac
  done
}

detect_os() {
  case "$(uname -s)" in
    Darwin) OS=macos ;;
    Linux)
      local id
      id=$(. /etc/os-release && echo "${ID:-}")
      [ "$id" = ubuntu ] || die "unsupported Linux distribution '$id': only Ubuntu is supported"
      OS=ubuntu
      ;;
    *) die "unsupported OS: $(uname -s)" ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) ARCH=x86_64 ;;
    arm64 | aarch64) ARCH=arm64 ;;
    *) die "unsupported CPU architecture: $(uname -m)" ;;
  esac
}

ensure_prerequisites() {
  case "$OS" in
    ubuntu)
      if ! has git || ! has curl; then
        log "Installing git and curl"
        sudo apt-get update -qq
        sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git curl ca-certificates
      fi
      ;;
    macos)
      if ! xcode-select -p >/dev/null 2>&1; then
        xcode-select --install || true
        die "Install the Xcode Command Line Tools from the dialog that just opened, then run this script again."
      fi
      ;;
  esac
}

dotfiles() { git --git-dir="$REPO_DIR" --work-tree="$HOME" "$@"; }

setup_repo() {
  log "Setting up the dotfiles repo"
  if REPO_DIR=$(git dotfiles rev-parse --absolute-git-dir 2>/dev/null); then
    info "using the existing repo at $REPO_DIR"
  else
    REPO_DIR="${DOTFILES_GIT_DIR:-$HOME/.dotfiles}"
    [ -e "$REPO_DIR" ] && die "$REPO_DIR already exists but the 'git dotfiles' alias does not point to it; move it away or set DOTFILES_GIT_DIR"
    git clone --bare --branch "$BRANCH" "$REPO_URL" "$REPO_DIR"
    # Store the path with a literal $HOME so the alias reads like a hand-written one.
    git config --global alias.dotfiles "!git --git-dir=${REPO_DIR/#$HOME/\$HOME} --work-tree=\$HOME"
  fi

  git config --global alias.dotfiles-show '!git dotfiles sparse-checkout disable'
  git config --global alias.dotfiles-hide '!sh "$HOME/.config/dotfiles/apply-hidden.sh"'
  dotfiles config status.showUntrackedFiles no
  dotfiles config merge.autoStash true
  # Commit as the personal identity in this repo only: on company machines the
  # global identity is the work one.
  dotfiles config user.name "Leon"
  dotfiles config user.email "s8952889@gmail.com"
  setup_signing

  # A bare clone has no remote-tracking branches; add them so plain
  # `git dotfiles pull` and `git dotfiles status` know about origin.
  dotfiles config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'
  dotfiles fetch -q origin
  dotfiles rev-parse -q --verify "@{upstream}" >/dev/null 2>&1 ||
    dotfiles branch -q --set-upstream-to="origin/$BRANCH" "$BRANCH"

  # The index only exists after the first checkout.
  [ -f "$REPO_DIR/index" ] || checkout_with_backup
  git dotfiles-hide
}

# Sign commits in the dotfiles repo with this machine's SSH key, unless the
# repo already names a signing key. The key must also be added to GitHub as a
# signing key for the commits to show as Verified.
setup_signing() {
  local key
  dotfiles config --local --get user.signingkey >/dev/null && return 0
  for key in "$HOME/.ssh/id_ed25519.pub" "$HOME/.ssh/id_ecdsa.pub" "$HOME/.ssh/id_rsa.pub"; do
    [ -f "$key" ] && break
  done
  if [ ! -f "$key" ]; then
    warn "no SSH public key in ~/.ssh: commits in the dotfiles repo will not be signed"
    return 0
  fi
  dotfiles config gpg.format ssh
  dotfiles config user.signingkey "$key"
  dotfiles config commit.gpgsign true
  info "signing commits with $key; add it to GitHub as a signing key to see them as Verified"
}

# Check out the repo into $HOME, first moving aside any existing file that
# differs from the repo's version.
checkout_with_backup() {
  local backup path moved=0
  backup="$HOME/.dotfiles-backup/$(date +%Y%m%d-%H%M%S)"
  while IFS= read -r path; do
    if [ -e "$HOME/$path" ] || [ -L "$HOME/$path" ]; then
      if ! cmp -s "$HOME/$path" <(dotfiles show "HEAD:$path"); then
        mkdir -p "$backup/$(dirname "$path")"
        mv "$HOME/$path" "$backup/$path"
        moved=$((moved + 1))
      fi
    fi
  done < <(dotfiles ls-tree -r --name-only HEAD)
  [ "$moved" -eq 0 ] || info "moved $moved existing file(s) that differ from the repo to $backup"
  dotfiles checkout -f
}

main() {
  parse_args "$@"
  detect_os
  ensure_prerequisites
  setup_repo

  export PATH="$HOME/.local/bin:$HOME/.local/go/bin:$HOME/.cargo/bin:$PATH"
  # shellcheck source=/dev/null
  . "$HOME/.config/dotfiles/install/common.sh"
  # shellcheck source=/dev/null
  . "$HOME/.config/dotfiles/install/$OS.sh"

  if [ "$PACKAGES" = 1 ]; then
    log "Installing packages"
    install_packages
  fi
  setup_fish
  setup_login_shell

  log "Done"
  info "Log in again (or open a new terminal) to start using fish."
}

main "$@"
