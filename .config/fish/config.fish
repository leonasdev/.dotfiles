### --- 1. Path Management ---
# Homebrew on macOS (Apple Silicon or Intel)
for brew in /opt/homebrew/bin/brew /usr/local/bin/brew
    if test -x $brew
        $brew shellenv fish | source
        break
    end
end

fish_add_path "$HOME/.local/bin" \
              "$HOME/.local/go/bin" \
              "$HOME/go/bin" \
              "$HOME/.cargo/bin" \
              "/usr/local/go/bin"


### --- 2. Environment Variables ---
if type -q nvim
    set -gx EDITOR nvim
else if type -q vim
    set -gx EDITOR vim
else
    set -gx EDITOR vi
end

set -gx CLAUDE_CODE_TMUX_TRUECOLOR 1

# fzf colorscheme & default settings
set -gx FZF_DEFAULT_OPTS $FZF_NON_COLOR_OPTS \
    "--color=bg+:-1,bg:-1,spinner:#cc5f29,hl:#caa944" \
    "--color=fg:#808079,header:#5ca8cc,info:#caa944,pointer:#5ca8cc" \
    "--color=marker:#5ca8cc,fg+:#cccca5,prompt:#caa944,hl+:#cc5f29" \
    "--info=inline-right" \
    "--no-scrollbar" \
    "--bind=change:top" \
    "--bind=resize:clear-screen"

### --- 3. Fish Internal Variables ---
set -g fish_greeting ""
# Show commands in blue, as fish 3 did by default (fish 4 changed it to normal).
set -g fish_color_command blue


### --- 4. Interactive only --- 
if status is-interactive
    # eza / ls
    if type -q eza
        alias l "eza -lg --icons --group-directories-first"
        alias ll "eza -lga --icons --group-directories-first --git"
        # auto generate lt, ltt, lttt, ...
        for i in (seq 10)
            set -l t_string (string repeat -n $i t)
            alias l$t_string="eza --tree -L $i --icons --group-directories-first --git-ignore"
        end
    else
        alias ll "ls -AlF"
        alias l "ls -lF"
    end

    if type -q oh-my-posh # check if oh-my-posh exist
        # fallback for prompts whose session cache got GC'd (>7 days idle),
        # see https://github.com/JanDeDobbeleer/oh-my-posh/issues/7574
        set -gx POSH_CONFIG $HOME/.config/oh-my-posh/leonasdev.omp.json
        oh-my-posh init fish --config $POSH_CONFIG | source
    end
end
