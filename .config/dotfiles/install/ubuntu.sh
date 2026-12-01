# Ubuntu packages. Sourced by ~/install.sh after common.sh.
#
# apt is used where its version is good enough; tools whose apt version is too
# old come from their official releases and go into ~/.local, without sudo.

APT_PPAS=(
  ppa:fish-shell/release-4
)

APT_PACKAGES=(
  build-essential # C compiler: nvim-treesitter parsers, building tmux
  git
  curl
  unzip
  ripgrep
  fd-find
  fish
  python3-venv # Mason's Python tools (ruff, debugpy)
  # Needed to build tmux
  libevent-dev
  libncurses-dev
  bison
  pkg-config
)

install_packages() {
  install_apt_packages
  install_nvim
  install_rustup # before tree-sitter, which may need cargo
  install_tree_sitter
  install_fzf
  install_eza
  install_go
  install_tmux
  install_uv
  install_oh_my_posh
}

apt_install() { sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@"; }

install_apt_packages() {
  local ppa missing=() pkg added_ppa=0
  for ppa in "${APT_PPAS[@]}"; do
    if ! grep -rqs "${ppa#ppa:}" /etc/apt/sources.list /etc/apt/sources.list.d/; then
      info "adding $ppa"
      has add-apt-repository || { sudo apt-get update -qq && apt_install software-properties-common; }
      sudo add-apt-repository -y "$ppa" >/dev/null
      added_ppa=1
    fi
  done

  for pkg in "${APT_PACKAGES[@]}"; do
    dpkg -s "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
  done
  # A newly added PPA only matters if its packages get upgraded: fish may
  # already be installed from Ubuntu's own, older repo.
  if [ "$UPGRADE" = 1 ] || [ "$added_ppa" = 1 ]; then
    info "apt packages (install and upgrade)"
    sudo apt-get update -qq
    apt_install "${APT_PACKAGES[@]}"
  elif [ "${#missing[@]}" -gt 0 ]; then
    info "apt packages: ${missing[*]}"
    sudo apt-get update -qq
    apt_install "${missing[@]}"
  fi

  # Ubuntu names the fd binary fdfind.
  [ -e "$LOCAL_BIN/fd" ] || ln -sf "$(command -v fdfind)" "$LOCAL_BIN/fd"
}

install_tree_sitter() {
  needs_install "$LOCAL_BIN/tree-sitter" || return 0
  info "tree-sitter"
  local arch=x64 tmp
  [ "$ARCH" = arm64 ] && arch=arm64
  tmp=$(mktemp)
  curl -fsSL "https://github.com/tree-sitter/tree-sitter/releases/latest/download/tree-sitter-linux-$arch.gz" | gunzip >"$tmp"
  chmod +x "$tmp"
  # On older Ubuntu (e.g. 22.04) the prebuilt binary still runs but warns on
  # every call about missing glibc symbols, so build it from source there.
  if "$tmp" --version >/dev/null 2>&1 && [ -z "$("$tmp" --version 2>&1 >/dev/null)" ]; then
    mv "$tmp" "$LOCAL_BIN/tree-sitter"
    return 0
  fi
  rm -f "$tmp"
  info "tree-sitter: the prebuilt binary does not run here; building it with cargo"
  "$HOME/.cargo/bin/cargo" install --locked --quiet --root "$HOME/.local" tree-sitter-cli
}

install_fzf() {
  needs_install "$LOCAL_BIN/fzf" || return 0
  local tag arch=amd64 tmp
  [ "$ARCH" = arm64 ] && arch=arm64
  tag=$(latest_tag junegunn/fzf)
  info "fzf $tag"
  tmp=$(fetch_tarball "https://github.com/junegunn/fzf/releases/download/$tag/fzf-${tag#v}-linux_$arch.tar.gz")
  mv "$tmp/fzf" "$LOCAL_BIN/fzf"
  rm -rf "$tmp"
}

install_eza() {
  needs_install "$LOCAL_BIN/eza" || return 0
  info "eza"
  local arch=x86_64 tmp
  [ "$ARCH" = arm64 ] && arch=aarch64
  tmp=$(fetch_tarball "https://github.com/eza-community/eza/releases/latest/download/eza_$arch-unknown-linux-gnu.tar.gz")
  mv "$tmp/eza" "$LOCAL_BIN/eza"
  rm -rf "$tmp"
}

install_go() {
  local go="$HOME/.local/go/bin/go" version arch=amd64 tmp
  needs_install "$go" || return 0
  version=$(curl -fsSL 'https://go.dev/VERSION?m=text' | head -n1)
  if [ -x "$go" ] && [ "$("$go" env GOVERSION)" = "$version" ]; then
    return 0
  fi
  info "$version"
  [ "$ARCH" = arm64 ] && arch=arm64
  tmp=$(fetch_tarball "https://go.dev/dl/$version.linux-$arch.tar.gz")
  rm -rf "$HOME/.local/go"
  mv "$tmp/go" "$HOME/.local/go"
  rm -rf "$tmp"
}

# tmux has no official binaries, and apt's is too old: build the latest
# release from its source tarball. Rebuilds only when that version changes.
install_tmux() {
  local tmux="$LOCAL_BIN/tmux" tag tmp log
  needs_install "$tmux" || return 0
  tag=$(latest_tag tmux/tmux)
  if [ -x "$tmux" ] && [ "$("$tmux" -V)" = "tmux $tag" ]; then
    return 0
  fi
  info "tmux $tag (building from source)"
  tmp=$(fetch_tarball "https://github.com/tmux/tmux/releases/download/$tag/tmux-$tag.tar.gz")
  log="$tmp/build.log"
  if ! (cd "$tmp/tmux-$tag" &&
    ./configure --prefix="$HOME/.local" &&
    make -j"$(nproc)" &&
    make install) >"$log" 2>&1; then
    tail -n 30 "$log" >&2
    die "building tmux $tag failed"
  fi
  rm -rf "$tmp"
}

install_uv() {
  if [ -x "$LOCAL_BIN/uv" ]; then
    [ "$UPGRADE" = 1 ] || return 0
    info "uv (update)"
    "$LOCAL_BIN/uv" self update
    return 0
  fi
  info "uv"
  curl -fsSL https://astral.sh/uv/install.sh | env UV_INSTALL_DIR="$LOCAL_BIN" UV_NO_MODIFY_PATH=1 sh
}

install_oh_my_posh() {
  needs_install "$LOCAL_BIN/oh-my-posh" || return 0
  info "oh-my-posh"
  curl -fsSL https://ohmyposh.dev/install.sh | bash -s -- -d "$LOCAL_BIN"
}
