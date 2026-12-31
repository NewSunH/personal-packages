# Codex desktop bridge

Use a Linux laptop's Codex sandbox from a trusted Codex SSH host. The desktop
project and its chat history stay on that host. Keep normal edits there. Use the
plugin for tasks that need the laptop's toolchain or its copy of a file.

## Install

Both machines need the same absolute home path, Python 3 and Codex. The
desktop must be able to run OpenSSH in batch mode with the same alias that
ChatGPT uses. The server must permit reverse Unix socket forwarding. On the
desktop, run this from the package flake once and repeat after plugin upgrades.

```bash
nix run .#codex-desktop-bridge -- install my-server
```

This installs a private, user-scoped marketplace and the stdio plugin on the
server. Reload MCP servers or reopen a chat if necessary. The plugin answers
discovery requests offline. Its tools are `desktop_bridge.status`, `exec` and
`view_image`. Start the watcher from the same launcher as the desktop app.

```bash
codex-desktop-bridge watch my-server --pid "$$" \
  --root "$HOME/Documents/notes" --root "$HOME/Projects/writer" </dev/null &
exec /absolute/path/to/chatgpt "$@"
```

Use absolute paths to existing workspace directories. Put the desktop Codex CLI
on the watcher's PATH. To attach to a running instance, supply its main PID.
The watcher checks the desktop's process tree for its SSH app-server proxy.
It runs one separate reverse SSH connection while that proxy exists. Desktop
auto-connect may keep the proxy alive even without an open project tab.
A disconnect ends the session and discards scratch files. No systemd, inbound
SSH on the laptop, TCP listeners or edits to SSH configuration are required.

## Trust and limits

Use a server account you trust with read and write access to **all configured
roots** while connected. Any process with access to that account, including
other chats, can call the private socket. It is not a per-chat authorization
boundary. No raw app-server endpoint or desktop login credentials are forwarded.

The laptop controls the command, environment allowlist and Codex permission
profile. Local Bash runs without a login shell. The sandbox exposes minimal
system paths, the read-only Nix store, the workspaces and a disposable scratch
directory. It has no network or elevation. Use `$TMPDIR` for build artifacts.
Commands have a 30 second default deadline, 120 second maximum and 256 KiB
combined output limit. Images up to 4 MiB can be read in the same sandbox.
Check status and any relevant files after reconnecting before repeating a
command with side effects.

## Verify and remove

`nix build .#codex-desktop-bridge` runs the unit tests. In a remote chat,
ask for desktop status and run `hostname; pwd` through the desktop tool. Check
that the returned host is the laptop and that a normal shell is still remote.
Disconnect the desktop and confirm that status reports offline.

Remove the watcher from the launcher and exit the app. On the SSH host run
`codex plugin remove desktop-bridge@desktop-local` and
`codex plugin marketplace remove desktop-local`. The private marketplace
files remain under `~/.codex/desktop-bridge`.
