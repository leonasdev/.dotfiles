# leonasdev's dotfiles: Windows setup. Safe to run again.
#
#   irm https://raw.githubusercontent.com/leonasdev/.dotfiles/master/install.ps1 | iex
#
# or, from a checkout:
#   powershell -ExecutionPolicy Bypass -File $HOME\install.ps1
#
# Environment:
#   DOTFILES_REPO     repo to clone (default: https://github.com/leonasdev/.dotfiles.git)
#   DOTFILES_BRANCH   branch to check out (default: master)
#   DOTFILES_GIT_DIR  where to clone the bare repo on first run (default: ~\.dotfiles)
#   DOTFILES_UPGRADE  set to 1 to also upgrade packages that are already installed
#
# Written for Windows PowerShell 5.1. Everything runs inside a script block so
# that `irm | iex` leaves no variables, functions or preferences behind in the
# caller's session.

& {
    $ErrorActionPreference = 'Stop'

    $Repo = if ($env:DOTFILES_REPO) { $env:DOTFILES_REPO } else { 'https://github.com/leonasdev/.dotfiles.git' }
    $Branch = if ($env:DOTFILES_BRANCH) { $env:DOTFILES_BRANCH } else { 'master' }
    $Upgrade = $env:DOTFILES_UPGRADE -eq '1'

    function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Blue }
    function Info($msg) { Write-Host "    $msg" }
    function Has($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

    # PowerShell 5.1 does not stop when a native command fails, so check by hand.
    # (Native stderr is never redirected in this script: under 'Stop', 5.1 turns
    # redirected stderr lines into terminating errors.)
    function Assert-Ok($what) {
        if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" }
    }

    # Every package here comes from the community `winget` source. Naming it
    # also keeps winget away from the `msstore` source, which fails behind
    # TLS-inspecting company proxies (0x8a15005e: certificate did not match).
    function Test-WingetInstalled($id) {
        winget list --id $id --exact --source winget --accept-source-agreements | Out-Null
        return $LASTEXITCODE -eq 0
    }

    function Install-Winget($id, [string[]]$installArgs = @()) {
        if (Test-WingetInstalled $id) {
            if (-not $Upgrade) { Info "$id already installed"; return }
            Info "$id (upgrade)"
            # Exits non-zero when there is nothing to upgrade, so not checked.
            winget upgrade --id $id --exact --source winget --accept-source-agreements --accept-package-agreements
            return
        }
        Info $id
        winget install --id $id --exact --source winget --accept-source-agreements --accept-package-agreements @installArgs
        Assert-Ok "winget install $id"
    }

    function Add-UserPath($dir) {
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        $entries = if ($userPath) { $userPath -split ';' } else { @() }
        if ($entries -notcontains $dir) {
            [Environment]::SetEnvironmentVariable('Path', (@($entries | Where-Object { $_ }) + $dir) -join ';', 'User')
        }
    }

    # winget's Neovim.Neovim.Nightly pins a hash for a file that is rebuilt every
    # night, so it usually fails with "Installer hash does not match". Take the
    # nightly zip from GitHub instead, the same way the Linux installer does.
    function Install-NvimNightly {
        $dir = Join-Path $HOME '.local\opt\nvim'
        if ((Test-Path -LiteralPath (Join-Path $dir 'bin\nvim.exe')) -and -not $Upgrade) {
            Info 'nvim (nightly) already installed'
            return
        }
        Info 'nvim (nightly)'
        $asset = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'nvim-win-arm64' } else { 'nvim-win64' }
        $zip = Join-Path $env:TEMP "$asset.zip"
        $unpacked = Join-Path $env:TEMP "nvim-nightly-$(Get-Random)"
        $ProgressPreference = 'SilentlyContinue' # the progress bar makes 5.1 downloads crawl
        Invoke-WebRequest -UseBasicParsing "https://github.com/neovim/neovim/releases/download/nightly/$asset.zip" -OutFile $zip
        Expand-Archive -LiteralPath $zip -DestinationPath $unpacked
        if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
        New-Item -ItemType Directory -Force (Split-Path $dir) | Out-Null
        Move-Item -LiteralPath (Join-Path $unpacked $asset) $dir
        Remove-Item -LiteralPath $zip, $unpacked -Recurse -Force
        Add-UserPath (Join-Path $dir 'bin')
    }

    # Go's MSI installs per machine and needs admin rights, which company
    # machines may not grant. The official zip unpacked into ~\.local\go does
    # not, and matches the Linux installer.
    function Install-Go {
        $root = Join-Path $HOME '.local\go'
        $goExe = Join-Path $root 'bin\go.exe'
        $installed = Test-Path -LiteralPath $goExe
        if ($installed -and -not $Upgrade) { Info 'go already installed'; return }
        $version = ((Invoke-WebRequest -UseBasicParsing 'https://go.dev/VERSION?m=text').Content -split "`n")[0].Trim()
        if ($installed -and ((& $goExe env GOVERSION) -eq $version)) { Info "$version already installed"; return }
        Info $version
        $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }
        $zip = Join-Path $env:TEMP "$version.windows-$arch.zip"
        $unpacked = Join-Path $env:TEMP "go-$(Get-Random)"
        $ProgressPreference = 'SilentlyContinue' # the progress bar makes 5.1 downloads crawl
        Invoke-WebRequest -UseBasicParsing "https://go.dev/dl/$version.windows-$arch.zip" -OutFile $zip
        # Windows' built-in tar.exe reads zip files and is far faster than
        # Expand-Archive on the thousands of small files in Go's archive.
        New-Item -ItemType Directory -Force $unpacked | Out-Null
        tar -xf $zip -C $unpacked
        Assert-Ok 'unpacking Go'
        if (Test-Path -LiteralPath $root) { Remove-Item -LiteralPath $root -Recurse -Force }
        New-Item -ItemType Directory -Force (Split-Path $root) | Out-Null
        Move-Item -LiteralPath (Join-Path $unpacked 'go') $root
        Remove-Item -LiteralPath $zip, $unpacked -Recurse -Force
        Add-UserPath (Join-Path $root 'bin')
        Add-UserPath (Join-Path $HOME 'go\bin') # where `go install` puts binaries
    }

    function Update-SessionPath {
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
            [Environment]::GetEnvironmentVariable('Path', 'User')
    }

    # The repo the `git dotfiles` alias already points to, or $null.
    function Get-ExistingRepo {
        $alias = git config --global --get alias.dotfiles
        if ($LASTEXITCODE -ne 0 -or $alias -notmatch '--git-dir=(\S+)') { return $null }
        $dir = $Matches[1].Replace('$HOME', $HOME)
        if (Test-Path -LiteralPath $dir) { return (Resolve-Path -LiteralPath $dir).Path }
        return $null
    }

    # Check out the repo into $HOME, first moving aside any existing file that
    # differs from the repo's version.
    function Invoke-CheckoutWithBackup($gitDir) {
        $backup = Join-Path $HOME ".dotfiles-backup\$(Get-Date -Format yyyyMMdd-HHmmss)"
        $moved = 0
        foreach ($path in (git dotfiles ls-tree -r --name-only HEAD)) {
            $local = Join-Path $HOME $path
            if (-not (Test-Path -LiteralPath $local)) { continue }
            if (Test-Path -LiteralPath $local -PathType Leaf) {
                $localBlob = git hash-object --no-filters -- $local
                if ($localBlob -eq (git dotfiles rev-parse "HEAD:$path")) { continue }
            }
            $dest = Join-Path $backup $path
            New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
            Move-Item -LiteralPath $local $dest
            $moved++
        }
        if ($moved -gt 0) { Info "moved $moved existing file(s) that differ from the repo to $backup" }
        git dotfiles checkout -f
        Assert-Ok 'git dotfiles checkout'
    }

    # 1. Packages -------------------------------------------------------------
    if (-not (Has winget)) { throw 'winget not found; install "App Installer" from the Microsoft Store first.' }

    Step 'Installing packages'
    Install-Winget Git.Git
    Install-Go
    if (Test-WingetInstalled GoLang.Go) {
        Write-Warning 'Go from winget (GoLang.Go) is installed too and comes first on PATH; remove it with `winget uninstall GoLang.Go` so ~\.local\go is used.'
    }
    Install-NvimNightly
    if (Test-WingetInstalled Neovim.Neovim) {
        Write-Warning 'The stable Neovim (Neovim.Neovim) is installed too and comes first on PATH; remove it with `winget uninstall Neovim.Neovim` so the nightly one is used.'
    }
    # Windows runs a clean nvim for now: ~/.config/nvim is kept out of ~ (see
    # ~/.config/dotfiles/hidden), so nothing nvim's config needs is installed.
    $legacyConfig = Join-Path $env:LOCALAPPDATA 'nvim'
    if (Test-Path -LiteralPath $legacyConfig) {
        Write-Warning "nvim still loads the config in $legacyConfig; delete it for a clean nvim."
    }
    Update-SessionPath

    # 2. Dotfiles repo --------------------------------------------------------
    Step 'Setting up the dotfiles repo'
    $gitDir = Get-ExistingRepo
    if ($gitDir) {
        Info "using the existing repo at $gitDir"
    } else {
        $gitDir = if ($env:DOTFILES_GIT_DIR) { $env:DOTFILES_GIT_DIR } else { Join-Path $HOME '.dotfiles' }
        if (Test-Path -LiteralPath $gitDir) {
            throw "$gitDir already exists but the 'git dotfiles' alias does not point to it; move it away or set DOTFILES_GIT_DIR"
        }
        git clone --bare --branch $Branch $Repo $gitDir
        Assert-Ok 'git clone'
        # Store the path with a literal $HOME so the alias reads like a hand-written one.
        $aliasDir = $gitDir.Replace('\', '/')
        $homeDir = $HOME.Replace('\', '/')
        if ($aliasDir.StartsWith($homeDir)) { $aliasDir = '$HOME' + $aliasDir.Substring($homeDir.Length) }
        git config --global alias.dotfiles "!git --git-dir=$aliasDir --work-tree=`$HOME"
    }

    git config --global alias.dotfiles-show '!git dotfiles sparse-checkout disable'
    git config --global alias.dotfiles-hide '!sh "$HOME/.config/dotfiles/apply-hidden.sh"'
    git dotfiles config status.showUntrackedFiles no
    git dotfiles config core.autocrlf false
    git dotfiles config merge.autoStash true
    # Commit as the personal identity in this repo only: on company machines
    # the global identity is the work one.
    git dotfiles config user.name 'Leon'
    git dotfiles config user.email 's8952889@gmail.com'

    # Sign commits with this machine's SSH key, unless the repo already names a
    # signing key. The key must also be added to GitHub as a signing key for the
    # commits to show as Verified.
    $signingKey = git dotfiles config --local --get user.signingkey
    if (-not $signingKey) {
        $signingKey = 'id_ed25519.pub', 'id_ecdsa.pub', 'id_rsa.pub' |
            ForEach-Object { Join-Path $HOME ".ssh\$_" } |
            Where-Object { Test-Path -LiteralPath $_ } |
            Select-Object -First 1
        if ($signingKey) {
            git dotfiles config gpg.format ssh
            git dotfiles config user.signingkey $signingKey.Replace('\', '/')
            git dotfiles config commit.gpgsign true
            Info "signing commits with $signingKey; add it to GitHub as a signing key to see them as Verified"
        } else {
            Write-Warning 'No SSH public key in ~\.ssh: commits in the dotfiles repo will not be signed.'
        }
    }

    # A bare clone has no remote-tracking branches; add them so plain
    # `git dotfiles pull` and `git dotfiles status` know about origin.
    git dotfiles config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'
    git dotfiles fetch -q origin
    Assert-Ok 'git dotfiles fetch'
    git dotfiles rev-parse -q --verify '@{upstream}' | Out-Null
    if ($LASTEXITCODE -ne 0) {
        git dotfiles branch -q --set-upstream-to="origin/$Branch" $Branch
        Assert-Ok 'git dotfiles branch --set-upstream-to'
    }

    # The index only exists after the first checkout.
    if (-not (Test-Path -LiteralPath (Join-Path $gitDir 'index'))) { Invoke-CheckoutWithBackup $gitDir }
    git dotfiles-hide
    Assert-Ok 'git dotfiles-hide'

    # 3. Weasel reads the shared Rime config in ~/Library/Rime ----------------
    # Weasel itself is not installed here; this only links its config folder
    # when it is already installed. Run the script again after installing it.
    $weasel = Test-WingetInstalled Rime.Weasel
    if ($weasel) {
        Step 'Linking %APPDATA%\Rime -> ~/Library/Rime'
        $rime = "$env:APPDATA\Rime"
        $item = Get-Item $rime -Force -ErrorAction SilentlyContinue
        if ($item -and $item.LinkType) {
            Info "already a $($item.LinkType) -> $($item.Target)"
        } else {
            if ($item) {
                $backupName = "Rime.bak-$(Get-Date -Format yyyyMMddHHmmss)"
                Rename-Item $rime $backupName
                Info "moved the existing folder to $env:APPDATA\$backupName"
            }
            # A junction needs neither admin rights nor Developer Mode.
            New-Item -ItemType Junction -Path $rime -Target "$HOME\Library\Rime" | Out-Null
        }
    }

    Step 'Done'
    Info 'Reopen the terminal so the new PATH takes effect.'
    if ($weasel) {
        Info 'Weasel: if the first-run schema / style dialog appears, close it without saving,'
        Info 'then run "Redeploy". Check with `git dotfiles status` that Library/Rime is untouched.'
    }
}
