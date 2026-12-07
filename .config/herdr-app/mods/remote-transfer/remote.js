// What remote-transfer runs on the other machine, for each system it may be:
// "linux", "macos" (BSD tools) or "windows" (PowerShell). Each function returns
// an argv (program and arguments, run there without a shell) for `exec` or for
// the local helper's `hc exec --on`. herdr-core runs them in that machine's home,
// so the staging folder is relative to it.
//
// Pieces are 7 blocks of 1 MiB, as in transfer.ps1 and transfer.sh.

export const BLOCK = 1048576;
export const BLOCKS = 7;

// ---- POSIX (Linux, macOS) ----

// Moves $1 into folder $2 as $3, or as $3 with -1, -2 ... before its extension
// (.tar.gz and the like count as one) when that name is taken. mv -n never
// overwrites; if another file took the name in between, the next number is tried.
// Prints where the file landed.
const PLACE_SH = `
src=$1; dir=$2; name=$3
[ -d "$dir" ] || { echo "no such folder: $dir" >&2; exit 2; }
stem=$name; ext=
case $name in
  ?*.tar.gz|?*.tar.xz|?*.tar.bz2|?*.tar.zst) ext=.tar.\${name##*.tar.}; stem=\${name%.tar.*} ;;
  ?*.*) ext=.\${name##*.}; stem=\${name%.*} ;;
esac
cand=$name; i=0
while :; do
  if [ ! -e "$dir/$cand" ] && [ ! -L "$dir/$cand" ]; then
    mv -n -- "$src" "$dir/$cand" || exit 1
    [ -e "$src" ] || { printf '%s\\n' "$dir/$cand"; exit 0; }
  fi
  i=$((i+1)); [ $i -gt 999 ] && { echo "no free name for $name" >&2; exit 3; }
  cand=$stem-$i$ext
done
`;

const READ_SH = `[ -f "$1" ] && [ -r "$1" ] || { echo "can't read $1" >&2; exit 1; }
exec dd if="$1" bs=${BLOCK} skip="$2" count=${BLOCKS} 2>/dev/null`;

const SIZE_SH = `[ -f "$1" ] || { echo "not a file: $1" >&2; exit 1; }
wc -c < "$1"`;

// ---- Windows (PowerShell) ----

// A PowerShell string literal.
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Scripts start in the machine's home (where herdr-core runs them); .NET's own
// idea of the current folder is lined up with it, and errors print plainly
// (no progress records: PowerShell writes them to a redirected stderr as CLIXML).
const PS_PRELUDE = "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; " +
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; " +
  "[Environment]::CurrentDirectory = (Get-Location).ProviderPath; " +
  "trap { [Console]::Error.Write($_.Exception.Message); exit 1 }\n";

function utf16Base64(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    bytes.push(c & 255, c >> 8);
  }
  return base64(bytes);
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function base64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63] +
      (i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : "=") +
      (i + 2 < bytes.length ? ALPHABET[n & 63] : "=");
  }
  return out;
}

export function utf8(text) {
  const bytes = [];
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return bytes;
}

const ps = (script) => ["powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand", utf16Base64(PS_PRELUDE + script)];

const PLACE_PS = (src, dir, name) => `
$src = ${lit(src)}; $dir = ${lit(dir)}; $name = ${lit(name)}
if (-not (Test-Path -LiteralPath $dir -PathType Container)) { throw "no such folder: $dir" }
if ($name -match '^(.+?)(\\.tar\\.(gz|xz|bz2|zst))$' -or $name -match '^(.+)(\\.[^.]+)$') { $stem = $Matches[1]; $ext = $Matches[2] } else { $stem = $name; $ext = '' }
for ($i = 0; $i -lt 1000; $i++) {
  $candidate = if ($i -eq 0) { $name } else { "$stem ($i)$ext" }
  $target = Join-Path $dir $candidate
  if (Test-Path -LiteralPath $target) { continue }
  try { [System.IO.File]::Move($src, $target) } catch [System.IO.IOException] {
    if (Test-Path -LiteralPath $target) { continue } else { throw }
  }
  [Console]::Out.Write($target); exit 0
}
throw "no free name for $name"`;

// ---- The commands ----

// Asks a machine what it is; null means it has no uname: Windows.
export const PROBE = ["uname", "-s"];
export function systemFrom(uname) {
  const s = (uname ?? "").trim();
  if (!s || /^(MINGW|MSYS|CYGWIN)/i.test(s)) return "windows";
  return s === "Darwin" ? "macos" : "linux";
}

export function commands(system) {
  if (system === "windows") {
    return {
      sep: "\\",
      staging: ".cache\\remote-transfer",
      makeStaging: () => ps("New-Item -ItemType Directory -Force -Path '.cache\\remote-transfer' | Out-Null"),
      write: (path, first) => ps(`$o = [System.IO.File]::Open(${lit(path)}, [System.IO.FileMode]::${first ? "Create" : "Append"}, [System.IO.FileAccess]::Write)
try { [Console]::OpenStandardInput().CopyTo($o) } finally { $o.Close() }`),
      read: (path, block) => ps(`$f = [System.IO.File]::OpenRead(${lit(path)})
try {
  $f.Position = ${block}L * ${BLOCK}
  $b = New-Object byte[] ${BLOCK * BLOCKS}; $n = 0
  while ($n -lt $b.Length) { $r = $f.Read($b, $n, $b.Length - $n); if ($r -le 0) { break }; $n += $r }
} finally { $f.Close() }
$o = [Console]::OpenStandardOutput(); $o.Write($b, 0, $n); $o.Flush()`),
      size: (path) => ps(`$i = Get-Item -LiteralPath ${lit(path)} -Force
if ($i.PSIsContainer) { throw "not a file: $($i.FullName)" }
[Console]::Out.Write($i.Length)`),
      list: (dir) => ps(`Get-ChildItem -LiteralPath ${lit(dir)} -Force | ForEach-Object {
  $t = if ($_.PSIsContainer) { 'd' } else { 'f' }; $l = if ($_.PSIsContainer) { 0 } else { $_.Length }
  [Console]::Out.Write("$t\`t$l\`t$($_.Name)\`n")
}`),
      parse: parseTabbed,
      place: (src, dir, name) => ps(PLACE_PS(src, dir, name)),
      remove: (path) => ps(`Remove-Item -LiteralPath ${lit(path)} -Force -ErrorAction SilentlyContinue`),
    };
  }
  const posix = {
    sep: "/",
    staging: ".cache/remote-transfer",
    makeStaging: () => ["mkdir", "-p", ".cache/remote-transfer"],
    write: (path, first) => ["sh", "-c", first ? 'cat > "$1"' : 'cat >> "$1"', "sh", path],
    read: (path, block) => ["sh", "-c", READ_SH, "sh", path, String(block)],
    size: (path) => ["sh", "-c", SIZE_SH, "sh", path],
    place: (src, dir, name) => ["sh", "-c", PLACE_SH, "sh", src, dir, name],
    remove: (path) => ["rm", "-f", "--", path],
  };
  if (system === "macos") {
    // BSD find has no -printf: stat each entry (following links) instead.
    return {
      ...posix,
      list: (dir) => ["find", dir, "-mindepth", "1", "-maxdepth", "1", "-exec", "stat", "-L", "-f", "%HT%t%z%t%N", "{}", "+"],
      parse: (out) => out.split("\n").flatMap((line) => {
        const [type, size, ...rest] = line.split("\t");
        const path = rest.join("\t");
        const name = path.slice(path.lastIndexOf("/") + 1);
        return name ? [{ name, folder: type === "Directory", file: type === "Regular File", size: Number(size) }] : [];
      }),
    };
  }
  return {
    ...posix,
    list: (dir) => ["find", dir, "-mindepth", "1", "-maxdepth", "1", "-printf", "%Y\\t%s\\t%f\\n"],
    parse: parseTabbed,
  };
}

// Lines of "<type d|f|...>\t<size>\t<name>".
function parseTabbed(out) {
  return out.split("\n").flatMap((line) => {
    const [type, size, ...rest] = line.replace(/\r$/, "").split("\t");
    const name = rest.join("\t");
    return name ? [{ name, folder: type === "d", file: type === "f", size: Number(size) }] : [];
  });
}

// Paths there, by that machine's separator.
export function joinPath(system, dir, name) {
  const sep = system === "windows" ? "\\" : "/";
  return dir.endsWith(sep) || (system === "windows" && dir.endsWith("/")) ? dir + name : dir + sep + name;
}

export function parentPath(system, dir) {
  if (system === "windows") {
    const trimmed = dir.replace(/[\\/]+$/, "");
    const cut = trimmed.search(/[\\/][^\\/]*$/);
    if (cut < 0) return dir;                        // a drive: C:
    const up = trimmed.slice(0, cut);
    return /^[A-Za-z]:$/.test(up) ? up + "\\" : up || dir;
  }
  return dir.replace(/\/[^/]*\/?$/, "") || "/";
}

export function isRoot(system, dir) {
  return system === "windows" ? /^[A-Za-z]:[\\/]?$/.test(dir) || /^\\\\[^\\]+\\[^\\]+\\?$/.test(dir) : dir === "/";
}
