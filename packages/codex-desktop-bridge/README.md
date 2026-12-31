# Codex desktop bridge

Use a Linux laptop's Codex sandbox from a trusted Codex SSH host. The default
keeps the project and chats on the SSH host. Independent primary Git checkouts
can also opt into same-path chat handoff.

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
codex-desktop-bridge watch --pid "$$" </dev/null &
exec /absolute/path/to/chatgpt "$@"
```

Use `~/.codex/desktop-bridge/config.toml` for the trusted SSH alias and any
sandbox-only roots. Only trusted projects in the local Codex configuration
are eligible. Use the actual absolute paths for your machine.

```toml
host = "clab"
sandbox_roots = ["/home/example/docs"]
```

Put the desktop Codex CLI
on the watcher's PATH. To attach to a running instance, supply its main PID.
The watcher checks the desktop's process tree for its SSH app-server proxy.
It runs one separate reverse SSH connection while that proxy exists. Desktop
auto-connect may keep the proxy alive even without an open project tab.
A disconnect ends the session and discards scratch files. No systemd, inbound
SSH on the laptop, TCP listeners or edits to SSH configuration are required.

## Same-path handoff

Use `bridge.withDesktop pkgs.chatgpt` with the tested Linux desktop build
26.1218.51550. This version-specific patch checks the original modules during
the build. Review the patch anchors and tests when upgrading Desktop.

In the local project menu, choose **切换同路径接力** or create
`.codex/desktop-bridge.toml` at the checkout root. Keep this opt-in local.
The menu defaults to the alias `clab`. Match the user configuration if
you use another alias.

```toml
[handoff]
enabled = true
strategy = "same-path"

[environment]
hosts = ["local", "clab"]
```

Verify the list with `codex-desktop-bridge projects`. Both hosts need
the same primary Git root. Use the host button beside the permissions control in an idle
project chat. The target gets a fork with a new ID in the target project.
Keep archived parent sessions for paginated history. A failed transfer may
leave an imported parent or a fork on the destination. Check both hosts before
retrying. File synchronization remains independent. The patch skips the Git
snapshot, branch switch, stash and worktree steps for the configured pair.

Enable the reverse direction for tools in local chats by registering the
package executable in the local `~/.codex/config.toml`.

```toml
[mcp_servers.clab_bridge]
command = "codex-project-peer"
tool_timeout_sec = 145
```

Each invocation checks the project flag again and uses a fresh SSH sandbox
with only the selected remote root. Start a new chat at the root after
changing projects. Codex keeps the MCP process's starting directory even
if you change directories in an existing chat. Toggle the flag off to
return to normal handoff behavior. Reopen Desktop to refresh cached menus.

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
