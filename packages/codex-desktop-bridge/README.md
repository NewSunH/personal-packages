# Codex desktop bridge

Select a local or SSH Codex Core for each chat in a trusted project. Use
either or both hosts for native execution. Other projects keep Desktop's
usual behavior. The optional MCP sandbox can also be used independently.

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
SSH on the laptop or edits to SSH configuration are required.

## Multi-environment projects

Use the `chatgpt-bridged` package. In the local project's menu choose
**开启多环境** (or **升级为多环境** for a legacy project). Choose a default
Core in that menu. The setting lives in the local checkout and should be
excluded from both Git and file synchronization.

```toml
# .codex/desktop-bridge.toml
[project]
hosts = ["local", "clab"]
default_host = "local"
```

Use the alias in the user configuration. Keep the host list on one line
for the menu editor. Both machines need primary Git checkouts at the same
absolute path. Optional roots are ordered and specific to each host.

```toml
[environment.local]
roots = ["~/work/demo", "~/work/shared"]

[environment.clab]
roots = ["~/work/demo", "~/work/shared", "~/work/remote-only"]
```

The checkout is always the first root. Trust additional local roots in
Codex first. If an existing target project has a different root list,
align the project and configuration before switching. Check discovery
with `codex-desktop-bridge projects`.

The local sidebar entry brings together both hosts. Use the Core selector
beside permissions to choose a host before sending the first message or
switch an idle chat. Execution checkmarks apply to the next turn. Each
new or switched chat initially uses its Core's own executor. Choices live
in the Desktop window. Check them again after a restart. On a phone the
remote Core can only reach the laptop while Desktop and SSH are connected.

A switch archives and unloads the source, checks the target prefix, copies
only the missing bytes and resumes the same ID. Each host keeps at most
one copy per ID. The inactive copy remains in the native archive. Leave it
archived while the other host owns the chat. If a switch is interrupted,
check both hosts before unarchiving either copy. A divergent history blocks
transfer. Older forks keep their original IDs. The bridge does not write
SQLite, switch Git branches or copy workspace files.

Only switch a main thread after its turn, queue, child tasks, attachments
and background terminals are clear. Active, projectless and unrelated
chats cannot opt in by sharing a folder name. Legacy `[handoff]` flags
continue to allow same-ID switching without enabling native peer execution.

A second SSH connection forwards private Unix sockets for both native
executors. The WebSocket endpoints use loopback and per-connection
capability tokens. Both accounts must be trusted. Native execution follows
the Core's permission and sandbox settings. The checkmarks select tools
for the model. They do not revoke access from trusted account processes.

## Version compatibility

Run `./scripts/update codex chatgpt` then
`nix build -L .#checks.x86_64-linux.desktop-compatibility` at the flake
root. The build discovers the renderer chunks by AST and checks the worker,
sidebar, composer and adapter against the actual packages. The protocol
tests use temporary homes, two app-servers, synthetic responses and a real
exec-server. They do not log in or send prompts to OpenAI. Desktop's private
module names and minified call sites still require version-specific review.
Smoke-test the full UI after upgrading. For an unmodified session, quit
Desktop and use `nix run .#chatgpt` from the package repository.

## Optional MCP sandbox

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

For MCP tools the laptop controls the command, environment allowlist and Codex permission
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
