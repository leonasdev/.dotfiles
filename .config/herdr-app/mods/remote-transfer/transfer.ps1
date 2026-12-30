# remote-transfer's hands on Windows (transfer.sh is the same for macOS and Linux).
# herdr-core takes and gives at most 8 MB a call, so files move in 7 MiB pieces:
# the mod calls this once a piece, which also lets it show how far a file has got.
# The command to run on the other machine comes from the mod (it knows that
# machine's system), as -Argv: a JSON array of strings, base64 (UTF-8).
#
#   send    -Path f -Machine m -Offset n -Argv a
#           pipes the 7 MiB of local file f from n into `hc exec --on m -i -- a`;
#           prints "<bytes sent so far> <size of f>". Exit 3: f is a folder.
#   recv    -Machine m -Id i -Name n -Offset n -Argv a [-Size s]
#           appends what `hc exec --on m -- a` prints to remote-transfer-<i>.part in
#           Downloads (Offset 0 starts it); prints its size after it. After the last
#           piece (one that isn't full, or that reaches s) it also moves the file to n,
#           or "n (1)", "n (2)" ... before the extension when taken (as browsers do),
#           and prints where it landed on a second line. A file that ends anywhere
#           but at s changed on the way: an error.
#   discard -Id i         removes that .part
#   reveal  -Path f       shows f in Explorer
param(
  [Parameter(Mandatory)] [ValidateSet('send', 'recv', 'discard', 'reveal')] [string] $Action,
  [string] $Path,
  [string] $Machine,
  [string] $Id,
  [long] $Offset = 0,
  [string] $Name,
  [long] $Size = -1,
  [string] $Argv
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
trap { [Console]::Error.Write($_.Exception.Message); exit 1 }

$piece = 7MB

# One argument for a program that splits its command line as Windows programs do.
function Quote([string] $arg) {
  '"' + (($arg -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
}

# Starts `hc exec --on <Machine> [-i] -- <the command from -Argv>`.
function Start-Hc([bool] $stdin) {
  $json = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($Argv))
  # Windows PowerShell's ConvertFrom-Json writes an array as one object: don't wrap it in @().
  $words = ConvertFrom-Json $json
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = 'hc'
  $psi.Arguments = "exec --on $(Quote $Machine) --timeout 600$(if ($stdin) { ' -i' }) -- " + (($words | ForEach-Object { Quote $_ }) -join ' ')
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $stdin
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $psi.CreateNoWindow = $true
  [System.Diagnostics.Process]::Start($psi)
}

# The Downloads folder, wherever it was moved to. Read from the registry: asking the
# shell (a COM object) takes half a second.
function Get-PartPath {
  $key = 'HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders'
  $downloads = [Microsoft.Win32.Registry]::GetValue($key, '{374DE290-123F-4565-9164-39C4925E467B}', $null)
  if (-not $downloads) { $downloads = Join-Path $env:USERPROFILE 'Downloads' }
  Join-Path $downloads "remote-transfer-$Id.part"
}

# Moves $part to a free name in its folder; returns where it landed.
function Move-IntoPlace([string] $part) {
  $folder = Split-Path -Parent $part
  # A name Windows takes: no \ / : * ? " < > | or control characters, no trailing dots or spaces.
  $safe = ($Name -replace '[\\/:*?"<>|\x00-\x1f]', '_').TrimEnd('. ')
  if (-not $safe) { $safe = 'download' }
  if ($safe -match '^(.+?)(\.tar\.(gz|xz|bz2|zst))$' -or $safe -match '^(.+)(\.[^.]+)$') {
    $stem = $Matches[1]; $ext = $Matches[2]
  } else {
    $stem = $safe; $ext = ''
  }
  for ($i = 0; $i -lt 1000; $i++) {
    $candidate = if ($i -eq 0) { $safe } else { "$stem ($i)$ext" }
    $target = Join-Path $folder $candidate
    if (Test-Path -LiteralPath $target) { continue }
    try { [System.IO.File]::Move($part, $target) } catch [System.IO.IOException] {
      if (Test-Path -LiteralPath $target) { continue } else { throw }
    }
    return $target
  }
  throw "no free name for $safe"
}

switch ($Action) {
  'send' {
    if (Test-Path -LiteralPath $Path -PathType Container) { [Console]::Error.Write('folder'); exit 3 }
    $in = [System.IO.File]::OpenRead($Path)
    try {
      $size = $in.Length
      $in.Position = $Offset
      $buffer = New-Object byte[] ([Math]::Min($piece, [Math]::Max(0, $size - $Offset)))
      $read = 0
      while ($read -lt $buffer.Length) {
        $n = $in.Read($buffer, $read, $buffer.Length - $read)
        if ($n -le 0) { break }
        $read += $n
      }
    } finally { $in.Close() }
    $p = Start-Hc $true
    $out = $p.StandardOutput.ReadToEndAsync()
    $err = $p.StandardError.ReadToEndAsync()
    # A write fails if hc ends early; its own error, read below, says why.
    try { $p.StandardInput.BaseStream.Write($buffer, 0, $read) } catch {}
    try { $p.StandardInput.Close() } catch {}
    $p.WaitForExit()
    if ($p.ExitCode -ne 0) { [Console]::Error.Write($err.Result + $out.Result); exit $p.ExitCode }
    [Console]::Out.Write("$($Offset + $read) $size")
  }

  'recv' {
    $mode = if ($Offset -eq 0) { [System.IO.FileMode]::Create } else { [System.IO.FileMode]::Append }
    $part = Get-PartPath
    $file = New-Object System.IO.FileStream($part, $mode, [System.IO.FileAccess]::Write)
    try {
      $p = Start-Hc $false
      $err = $p.StandardError.ReadToEndAsync()
      $p.StandardOutput.BaseStream.CopyTo($file)
      $p.WaitForExit()
      $total = $file.Length
    } finally { $file.Close() }
    if ($p.ExitCode -ne 0) { [Console]::Error.Write($err.Result); exit $p.ExitCode }
    $known = $Size -ge 0
    $last = ($total - $Offset) -lt $piece -or ($known -and $total -ge $Size)
    if ($last -and $known -and $total -ne $Size) { throw 'the file changed while it was downloading' }
    $landed = if ($last) { "`n" + (Move-IntoPlace $part) }
    [Console]::Out.Write("$total$landed")
  }

  'discard' {
    Remove-Item -LiteralPath (Get-PartPath) -Force -ErrorAction SilentlyContinue
  }

  'reveal' {
    Start-Process explorer.exe -ArgumentList "/select,`"$Path`""
  }
}
