# leonasdev's dotfiles: Windows setup.
# Run once per new machine; safe to run again.
#
#   powershell -ExecutionPolicy Bypass -File $HOME\install.ps1
#
# On a machine without the repo yet, clone first (or let step 1 do it):
#   git clone --bare git@github.com:leonasdev/.dotfiles.git $HOME\.dotfiles

$ErrorActionPreference = 'Stop'

$GitDir = "$HOME\.dotfiles"
$Repo   = if ($env:DOTFILES_REPO) { $env:DOTFILES_REPO } else { 'git@github.com:leonasdev/.dotfiles.git' }
$Branch = if ($env:DOTFILES_BRANCH) { $env:DOTFILES_BRANCH } else { 'master' }

function Step($msg) { Write-Host "==> $msg" -ForegroundColor Blue }
function Has($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

function WingetInstall($id) {
    winget list --id $id --exact --accept-source-agreements *> $null
    if ($LASTEXITCODE -eq 0) { Write-Host "    $id already installed"; return }
    winget install --id $id --exact --accept-source-agreements --accept-package-agreements @args
}

# 0. Packages ------------------------------------------------------------------
if (-not (Has winget)) { throw 'winget not found; install "App Installer" from the Microsoft Store first.' }

Step 'Installing packages'
WingetInstall Git.Git
WingetInstall Neovim.Neovim
WingetInstall JanDeDobbeleer.OhMyPosh
WingetInstall Rime.Weasel
# nvim-treesitter (main branch) compiles parsers locally:
# tree-sitter-cli >= 0.26.1 (not from npm) plus a C compiler on PATH. tar/curl ship with Windows.
WingetInstall tree-sitter.tree-sitter-cli
# MSVC is the compiler the cc crate finds on Windows without extra setup. Large download.
WingetInstall Microsoft.VisualStudio.2022.BuildTools --override '--wait --quiet --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'

# Make tools installed above visible to this session.
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

# 1. Dotfiles repo -------------------------------------------------------------
Step 'Setting up the dotfiles bare repo'
git config --global alias.dotfiles '!git --git-dir=$HOME/.dotfiles --work-tree=$HOME'
git config --global alias.dotfiles-show '!git dotfiles sparse-checkout disable'
git config --global alias.dotfiles-hide '!sh "$HOME/.config/dotfiles/apply-hidden.sh"'

if (-not (Test-Path $GitDir)) {
    New-Item -ItemType Directory -Force (Split-Path $GitDir) | Out-Null
    git clone --bare $Repo $GitDir
    git dotfiles config status.showUntrackedFiles no
    git dotfiles config core.autocrlf false
    # Fresh machine: nothing of ours in $HOME yet, so overwrite whatever is there.
    git dotfiles checkout -f $Branch
} else {
    git dotfiles config status.showUntrackedFiles no
    git dotfiles config core.autocrlf false
    Write-Host "    $GitDir exists, skipping clone"
}

# Hide the paths listed in ~/.config/dotfiles/hidden (README.md, install scripts,
# other OSes' folders) from ~. They stay in the repo;
# `git dotfiles-show` brings them back, `git dotfiles-hide` hides them again.
Step 'Hiding repo-only files from ~'
git dotfiles-hide

# 2. nvim reads ~/.config/nvim -------------------------------------------------
Step 'Setting XDG_CONFIG_HOME'
[Environment]::SetEnvironmentVariable('XDG_CONFIG_HOME', "$HOME\.config", 'User')
$env:XDG_CONFIG_HOME = "$HOME\.config"

# 3. Weasel reads the shared Rime config in ~/Library/Rime ---------------------
Step 'Linking %APPDATA%\Rime -> ~/Library/Rime'
$rime   = "$env:APPDATA\Rime"
$target = "$HOME\Library\Rime"
$item   = Get-Item $rime -Force -ErrorAction SilentlyContinue
if ($item -and $item.LinkType) {
    Write-Host "    already a $($item.LinkType) -> $($item.Target)"
} else {
    if ($item) {
        $backup = "Rime.bak-$(Get-Date -Format yyyyMMddHHmmss)"
        Rename-Item $rime $backup
        Write-Host "    moved existing folder to $env:APPDATA\$backup"
    }
    # A junction needs neither admin rights nor Developer Mode.
    New-Item -ItemType Junction -Path $rime -Target $target | Out-Null
}

Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
Write-Host '- Reopen the terminal so XDG_CONFIG_HOME takes effect.'
Write-Host '- Weasel: if the first-run schema / style dialog appears, close it without saving,'
Write-Host '  then run "Redeploy". Check with `git dotfiles status` that Library/Rime is untouched.'
