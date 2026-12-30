#!/bin/sh
# remote-transfer's hands on macOS and Linux (transfer.ps1 is the same for Windows).
# herdr-core takes and gives at most 8 MB a call, so files move in 7 MiB pieces:
# the mod calls this once a piece, which also lets it show how far a file has got.
# The command to run on the other machine comes from the mod (it knows that
# machine's system), after `--`.
#
#   send <file> <machine> <offset> -- <command...>
#        pipes the 7 MiB of <file> from <offset> into `hc exec --on <machine> -i -- <command>`;
#        prints "<bytes sent so far> <size of file>". Exit 3: <file> is a folder.
#   recv <machine> <id> <name> <offset> <size or ''> -- <command...>
#        appends what `hc exec --on <machine> -- <command>` prints to
#        remote-transfer-<id>.part in Downloads (offset 0 starts it); prints its size
#        after it. After the last piece (one that isn't full, or that reaches <size>)
#        it also moves the file to <name>, or "<name> (1)", "<name> (2)" ... before
#        the extension when taken (as browsers do), and prints where it landed on a
#        second line. A file that ends anywhere but at <size> changed on the way: an
#        error.
#   discard <id>          removes that .part
#   reveal <file> <uri>   shows <file> in the file manager (<uri>: its file:// URI)

BLOCK=1048576
BLOCKS=7
PIECE=$((BLOCK * BLOCKS))

fail() { printf '%s' "$*" >&2; exit 1; }

# Runs hc with stderr kept aside, so a failure reports hc's own message.
hc_exec() {
  err=$(mktemp) || fail "couldn't make a temporary file"
  "$@" 2>"$err"
  status=$?
  if [ "$status" -ne 0 ]; then cat "$err" >&2; rm -f "$err"; exit "$status"; fi
  rm -f "$err"
}

# The Downloads folder.
downloads() {
  dir=
  if [ "$(uname -s)" != Darwin ] && command -v xdg-user-dir >/dev/null 2>&1; then
    dir=$(xdg-user-dir DOWNLOAD 2>/dev/null)
    [ "$dir" = "$HOME" ] && dir=
  fi
  [ -n "$dir" ] || dir=$HOME/Downloads
  mkdir -p "$dir" || fail "couldn't make $dir"
  printf '%s' "$dir"
}

# Moves $1 to a free name in its folder, from $2; sets $target to where it landed.
place() {
  part=$1 name=$2
  folder=$(dirname "$part")
  # Remote names can hold anything but /; keep control characters out of them.
  safe=$(printf '%s' "$name" | tr '\000-\037/' '_')
  [ -n "$safe" ] || safe=download
  stem=$safe ext=
  case $safe in
    ?*.tar.gz|?*.tar.xz|?*.tar.bz2|?*.tar.zst) ext=.tar.${safe##*.tar.}; stem=${safe%.tar.*} ;;
    ?*.*) ext=.${safe##*.}; stem=${safe%.*} ;;
  esac
  candidate=$safe i=0
  while :; do
    target=$folder/$candidate
    if [ ! -e "$target" ] && [ ! -L "$target" ]; then
      # mv -n never overwrites: if another file took the name in between, try the next.
      mv -n -- "$part" "$target" || exit 1
      [ -e "$part" ] || return 0
    fi
    i=$((i + 1))
    [ "$i" -gt 999 ] && fail "no free name for $safe"
    candidate="$stem ($i)$ext"
  done
}

action=$1
shift
case $action in
  send)
    file=$1 machine=$2 offset=$3
    shift 4
    [ -d "$file" ] && { printf folder >&2; exit 3; }
    [ -r "$file" ] || fail "can't read $file"
    size=$(wc -c < "$file" | tr -d ' ')
    err=$(mktemp) || fail "couldn't make a temporary file"
    # A pipeline's status is its last command's: hc's.
    dd if="$file" bs=$BLOCK skip=$((offset / BLOCK)) count=$BLOCKS 2>/dev/null |
      hc exec --on "$machine" --timeout 600 -i -- "$@" >/dev/null 2>"$err"
    status=$?
    if [ "$status" -ne 0 ]; then cat "$err" >&2; rm -f "$err"; exit "$status"; fi
    rm -f "$err"
    end=$((offset + PIECE))
    [ "$end" -gt "$size" ] && end=$size
    printf '%s %s' "$end" "$size"
    ;;

  recv)
    machine=$1 id=$2 name=$3 offset=$4 size=$5
    shift 6
    folder=$(downloads) || exit 1
    part=$folder/remote-transfer-$id.part
    if [ "$offset" -eq 0 ]; then
      hc_exec hc exec --on "$machine" --timeout 600 -- "$@" > "$part"
    else
      hc_exec hc exec --on "$machine" --timeout 600 -- "$@" >> "$part"
    fi
    total=$(wc -c < "$part" | tr -d ' ')
    if [ $((total - offset)) -lt "$PIECE" ] || { [ -n "$size" ] && [ "$total" -ge "$size" ]; }; then
      [ -z "$size" ] || [ "$total" -eq "$size" ] || fail "the file changed while it was downloading"
      place "$part" "$name"
      printf '%s\n%s' "$total" "$target"
    else
      printf '%s' "$total"
    fi
    ;;

  discard)
    folder=$(downloads) || exit 1
    rm -f -- "$folder/remote-transfer-$1.part"
    ;;

  reveal)
    file=$1 uri=$2
    if [ "$(uname -s)" = Darwin ]; then
      open -R "$file"
    elif command -v dbus-send >/dev/null 2>&1 && dbus-send --session --print-reply \
        --dest=org.freedesktop.FileManager1 --type=method_call /org/freedesktop/FileManager1 \
        org.freedesktop.FileManager1.ShowItems "array:string:$uri" string: >/dev/null 2>&1; then
      :
    else
      xdg-open "$(dirname "$file")" >/dev/null 2>&1 &
    fi
    ;;

  *)
    fail "unknown action: $action"
    ;;
esac
