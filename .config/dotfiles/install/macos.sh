# macOS packages. Sourced by ~/install.sh after common.sh.
#
# Everything comes from Homebrew (see Brewfile) except nvim, which tracks the
# nightly build, and rust, which is managed by rustup.

install_packages() {
  install_homebrew
  info "Brewfile"
  if [ "$UPGRADE" = 1 ]; then
    brew bundle --file="$HOME/.config/dotfiles/install/Brewfile"
  else
    brew bundle --file="$HOME/.config/dotfiles/install/Brewfile" --no-upgrade
  fi
  install_nvim
  install_rustup
}

# Apple Silicon Macs use /opt/homebrew, Intel Macs /usr/local.
find_brew() {
  if [ -x /opt/homebrew/bin/brew ]; then
    echo /opt/homebrew/bin/brew
  elif [ -x /usr/local/bin/brew ]; then
    echo /usr/local/bin/brew
  fi
}

install_homebrew() {
  local brew
  brew=$(find_brew)
  if [ -z "$brew" ]; then
    info "Homebrew"
    # NONINTERACTIVE makes the Homebrew installer abort instead of asking for
    # a password, so get sudo credentials cached first.
    sudo -v
    NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
    brew=$(find_brew)
    [ -n "$brew" ] || die "Homebrew installation failed"
  fi
  eval "$("$brew" shellenv)"
}
