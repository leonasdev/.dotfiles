# Steps shared by Ubuntu and macOS. Sourced by ~/install.sh, which provides
# log/info/warn/die/has, OS, ARCH and UPGRADE. Keep it bash 3.2 compatible.

LOCAL_BIN="$HOME/.local/bin"
LOCAL_OPT="$HOME/.local/opt"
mkdir -p "$LOCAL_BIN" "$LOCAL_OPT"

# True when <path> should be (re)installed: it is missing, or --upgrade was given.
needs_install() { [ "$UPGRADE" = 1 ] || [ ! -e "$1" ]; }

# Print the tag of a GitHub repo's latest release (e.g. v0.75.0) without
# using the rate-limited API: /releases/latest redirects to /releases/tag/<tag>.
latest_tag() {
  local url
  url=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$1/releases/latest")
  echo "${url##*/}"
}

# Download a .tar.gz and unpack it into a fresh temp dir; print that dir.
fetch_tarball() {
  local dir
  dir=$(mktemp -d)
  curl -fsSL "$1" | tar -xz -C "$dir"
  echo "$dir"
}

install_nvim() {
  needs_install "$LOCAL_BIN/nvim" || return 0
  info "nvim (nightly)"
  local os=linux tmp
  [ "$OS" = macos ] && os=macos
  tmp=$(fetch_tarball "https://github.com/neovim/neovim/releases/download/nightly/nvim-$os-$ARCH.tar.gz")
  rm -rf "$LOCAL_OPT/nvim"
  mv "$tmp"/nvim-* "$LOCAL_OPT/nvim"
  rm -rf "$tmp"
  ln -sf "$LOCAL_OPT/nvim/bin/nvim" "$LOCAL_BIN/nvim"
}

install_rustup() {
  if [ -x "$HOME/.cargo/bin/rustup" ]; then
    [ "$UPGRADE" = 1 ] || return 0
    info "rust (update)"
    "$HOME/.cargo/bin/rustup" update
    return 0
  fi
  info "rustup"
  curl -fsSL https://sh.rustup.rs | sh -s -- -y -q --no-modify-path
}

# Install fisher and the plugins listed in ~/.config/fish/fish_plugins, then
# node (LTS) through nvm.fish.
setup_fish() {
  log "Setting up fish plugins and node"
  if ! has fish; then
    warn "fish is not installed; skipping"
    return 0
  fi
  fish -c '
    type -q fisher
    or curl -fsSL https://raw.githubusercontent.com/jorgebucaran/fisher/main/functions/fisher.fish | source
    fisher update
    set -q nvm_default_version; or set -U nvm_default_version lts
    nvm install $nvm_default_version'
}

# Make fish the login shell. Accounts from a directory service (LDAP/SSSD,
# common on company machines) are not in /etc/passwd and chsh cannot change
# them, so for those hand interactive shells over to fish from ~/.profile.
setup_login_shell() {
  log "Making fish the login shell"
  local fish current user
  fish=$(command -v fish) || {
    warn "fish is not installed; skipping"
    return 0
  }
  user=$(id -un)

  if [ "$OS" = macos ]; then
    current=$(dscl . -read "/Users/$user" UserShell | awk '{print $2}')
  elif grep -q "^$user:" /etc/passwd; then
    current=$(getent passwd "$user" | cut -d: -f7)
  else
    if grep -q 'exec .*fish' "$HOME/.profile" 2>/dev/null; then
      info "~/.profile already starts fish"
    else
      cat >>"$HOME/.profile" <<'EOF'

# Added by ~/install.sh: this account comes from a directory service, so its
# login shell cannot be changed with chsh. Start fish for interactive shells.
case $- in
  *i*) command -v fish >/dev/null 2>&1 && exec fish ;;
esac
EOF
      info "added a fish hand-off to ~/.profile"
    fi
    return 0
  fi

  if [ "$current" = "$fish" ]; then
    info "already $fish"
    return 0
  fi
  grep -qx "$fish" /etc/shells || echo "$fish" | sudo tee -a /etc/shells >/dev/null
  sudo chsh -s "$fish" "$user"
  info "changed from $current to $fish"
}
