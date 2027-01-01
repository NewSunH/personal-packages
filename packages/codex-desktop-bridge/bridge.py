"""A desktop-scoped reverse SSH tunnel to a local Codex sandbox."""
import argparse
import base64
import contextlib
import fcntl
import json
import os
from pathlib import Path
import secrets
import select
import shlex
import signal
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import tomllib

MARKET = Path(__file__).resolve().parent / "marketplace"
REMOTE = Path.home() / ".codex/desktop-bridge"
SSH = ["ssh", "-T", "-oBatchMode=yes", "-oControlMaster=no", "-oControlPath=none",
       "-oConnectTimeout=8", "-oServerAliveInterval=15", "-oServerAliveCountMax=2"]


def settings(path):
    if path.is_symlink() or not path.is_file():
        return {}
    with path.open("rb") as f:
        return tomllib.load(f)


def project_config(data, home, root, host, trusted):
    project = data.get("project")
    if not isinstance(project, dict) or project.get("enabled", True) is not True:
        return None
    hosts = project.get("hosts")
    default = project.get("default_host", "local")
    if hosts not in (["local", host], [host, "local"]) or default not in hosts:
        return None
    roots = {}
    for name in hosts:
        paths = data.get("environment", {}).get(name, {}).get("roots", [])
        if not isinstance(paths, list):
            return None
        roots[name] = [str(root)]
        for raw in paths:
            if not isinstance(raw, str) or "\0" in raw:
                return None
            path = home / raw[2:] if raw.startswith("~/") else Path(raw)
            if path == home or not path.is_relative_to(home) or ".." in path.parts:
                return None
            if name == "local" and (path.resolve(strict=True) != path or not path.is_dir() or
                                    trusted.get(str(path), {}).get("trust_level") != "trusted"):
                return None
            if str(path) not in roots[name]:
                roots[name].append(str(path))
    return dict(root=str(root), hosts=hosts, defaultHost=default, roots=roots)


def policy(home=None):
    """Only read explicit, trusted projects. Never discover hosts in repository files."""
    home = home or Path.home()
    user = home / ".codex"
    empty = None, [], [], []
    try:
        common = settings(user / "desktop-bridge/config.toml")
        trusted = settings(user / "config.toml").get("projects", {})
    except (OSError, ValueError):
        return empty
    host = common.get("host")
    roots, handoff, projects = [], [], []
    if not isinstance(host, str) or not host or host.startswith("-") or host == "local":
        return empty
    sandbox_roots = common.get("sandbox_roots", [])
    if not isinstance(trusted, dict) or not isinstance(sandbox_roots, list):
        return empty
    for name, entry in trusted.items():
        root = Path(name)
        if (not isinstance(entry, dict) or entry.get("trust_level") != "trusted" or not root.is_relative_to(home)
                or root == home or root.resolve() != root or not root.is_dir()):
            continue
        if name in sandbox_roots:
            roots.append(root)
        directory = root / ".codex"
        config = directory / "desktop-bridge.toml"
        if directory.is_symlink() or config.is_symlink() or not config.is_file():
            continue
        try:
            if config.stat().st_size > 65536 or config.stat().st_uid != os.getuid():
                continue
            data = settings(config)
            if "project" in data:
                project = project_config(data, home, root, host, trusted)
                if project:
                    projects.append(project)
                    handoff.append(root)
                continue
            opt = data.get("handoff", {})
            hosts = data.get("environment", {}).get("hosts", [])
            if (opt.get("enabled") is True and opt.get("strategy") == "same-path"
                    and hosts in (["local", host], [host, "local"])):
                handoff.append(root)
        except (OSError, ValueError, AttributeError):
            continue
    return host, list(dict.fromkeys(roots + handoff)), handoff, projects


def configured(home=None):
    return policy(home)[:3]


def install(host):
    # The two computers share a home path, not the contents of CODEX_HOME.
    directory = shlex.quote(str(REMOTE))
    command = f"""set -eu
umask 077
test "$HOME/.codex/desktop-bridge" = {directory}
mkdir -p {directory}/marketplace
cd {directory}
chmod 700 .
chmod -R u+rwX marketplace
tar -xf - -C marketplace
codex plugin marketplace add "$PWD/marketplace"
codex plugin add desktop-bridge@desktop-local
"""
    archive = subprocess.check_output(["tar", "--mode=u+rwX,go-rwx", "-C", MARKET,
                                       "-cf", "-", ".agents", "plugins"])
    subprocess.run([*SSH, "--", host, command], input=archive, check=True)


def find_proxy(pid, host, proc=Path("/proc")):
    """Electron can start its SSH child from a non-main thread."""
    pending = [proc / str(pid)]
    seen = set()
    while pending:
        parent = pending.pop()
        if parent in seen:
            continue
        seen.add(parent)
        for children in parent.glob("task/*/children"):
            try:
                ids = children.read_text().split()
            except OSError:
                continue
            for child in ids:
                path = proc / child
                try:
                    name = (path / "comm").read_text().strip()
                    if name == "ChatGPT":
                        pending.append(path)
                    elif name == "ssh":
                        argv = (path / "cmdline").read_bytes().rstrip(b"\0").split(b"\0")
                        if (len(argv) >= 4 and argv[1] == b"-T" and argv[-2] == os.fsencode(host)
                                and b"app-server proxy" in argv[-1]):
                            return int(child)
                except OSError:
                    continue
    return None


def profile(roots):
    rules = ['[permissions.bridge.filesystem]', '":minimal" = "read"', '"/nix/store" = "read"']
    for path in roots:
        rules.append(f'{json.dumps(str(path), ensure_ascii=False)} = "write"')
    return "\n".join([*rules, "[permissions.bridge.network]", "enabled = false", ""])


def sandbox_env(home, scratch):
    # Resolve Nix profile symlinks before entering the restricted mount namespace.
    bins = dict.fromkeys(os.path.realpath(p) for p in os.get_exec_path())
    return dict(HOME=str(Path.home()), USER=Path.home().name, CODEX_HOME=str(home),
                TMPDIR=str(scratch), LANG="C.UTF-8", TERM="dumb",
                XDG_CACHE_HOME=str(scratch / "cache"), TEXMFVAR=str(scratch / "texmf-var"),
                PATH=":".join(p for p in bins if p.startswith("/nix/store/")))


def text(message, error=False):
    return {"content": [{"type": "text", "text": message}], "isError": error}


def run(argv, cwd, env, timeout, limit, stopped):
    # Bound captured bytes even for a runaway command. Kill the whole sandbox on disconnect.
    with subprocess.Popen(["codex", "sandbox", "-P", "bridge", "-C", cwd, "--", *argv],
                          env=env, cwd=cwd, start_new_session=True,
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as p:
        deadline = time.monotonic() + timeout
        output = bytearray()
        try:
            while not stopped.is_set():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise ValueError("Desktop command timed out")
                if not select.select([p.stdout], [], [], min(0.25, remaining))[0]:
                    continue
                data = os.read(p.stdout.fileno(), 65536)
                if not data:
                    # A process can close stdout before it exits.
                    if p.poll() is not None:
                        return p.returncode, bytes(output)
                    stopped.wait(0.05)
                    continue
                output.extend(data)
                if len(output) > limit:
                    raise ValueError(f"Output exceeded {limit} bytes. Limit output and retry.")
            raise ValueError("Desktop disconnected")
        finally:
            if p.poll() is None:
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(p.pid, signal.SIGKILL)


class Sandbox:
    def __init__(self, directory, roots):
        scratch = directory / "scratch"
        scratch.mkdir()
        self.roots = [*roots, scratch]
        home = directory / "config"
        home.mkdir()
        (home / "config.toml").write_text(profile(self.roots))
        self.env = sandbox_env(home, scratch)
        for key in ("XDG_CACHE_HOME", "TEXMFVAR"):
            Path(self.env[key]).mkdir()
        self.stopped = threading.Event()

    def path(self, value):
        path = Path(value)
        if not path.is_absolute():
            raise ValueError("Use an absolute desktop path")
        path = path.resolve(strict=True)
        if not any(path.is_relative_to(root) for root in self.roots):
            raise ValueError("Path outside desktop workspace")
        return path

    def call(self, name, args):
        if name == "status":
            return text(json.dumps({"host": socket.gethostname(), "roots": list(map(str, self.roots[:-1])),
                                    "scratch": str(self.roots[-1]), "network": False}))
        if name == "exec":
            command = args["command"]
            timeout = args.get("timeout_sec", 30)
            if type(timeout) is not int or not 1 <= timeout <= 120 or not isinstance(command, str):
                raise ValueError("Expected a command string and a timeout of 1–120 seconds")
            cwd = self.path(args.get("cwd", self.roots[0]))
            code, data = run(["bash", "--noprofile", "--norc", "-c", command], cwd, self.env,
                             timeout, 256 * 1024, self.stopped)
            return text(f"{socket.gethostname()} exit {code}\n" + data.decode(errors="replace"), code != 0)
        if name == "view_image":
            path = self.path(args["path"])
            if not path.is_file():
                raise ValueError("Expected an image file")
            code, data = run(["cat", "--", str(path)], self.roots[0], self.env,
                             10, 4 * 1024 * 1024, self.stopped)
            if code:
                raise ValueError("Cannot read image in desktop sandbox")
            if data.startswith(b"\x89PNG\r\n\x1a\n"):
                mime = "image/png"
            elif data.startswith(b"\xff\xd8\xff"):
                mime = "image/jpeg"
            elif data.startswith(b"RIFF") and data[8:12] == b"WEBP":
                mime = "image/webp"
            else:
                raise ValueError("Expected PNG, JPEG or WebP")
            return {"content": [{"type": "image", "mimeType": mime, "data": base64.b64encode(data).decode()}]}
        raise ValueError("Unknown tool")


class Handler(socketserver.StreamRequestHandler):
    timeout = 5

    def handle(self):
        try:
            name, args = json.loads(self.rfile.readline(128 * 1024))
            result = self.server.sandbox.call(name, args)
        except (OSError, TypeError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError) as exc:
            result = text(str(exc), True)
        with contextlib.suppress(OSError):
            self.wfile.write(json.dumps(result).encode() + b"\n")


def tunnel(host, local):
    # sshd need not unlink old sockets. Publish this forward only after authentication.
    filename = "forward-" + secrets.token_hex(8)
    forward = f"{REMOTE / filename}:{local}"
    command = f"""set -eu
cd {shlex.quote(str(REMOTE))}
test -S {filename}
test ! -e desktop.sock || test -S desktop.sock
inode=$(stat -c %i {filename})
cleanup() {{
    if [ "$(stat -c %i desktop.sock 2>/dev/null)" = "$inode" ]; then
        rm -f desktop.sock
    fi
}}
trap cleanup EXIT
mv -fT {filename} desktop.sock
cat >/dev/null"""
    return subprocess.Popen([*SSH, "-oExitOnForwardFailure=yes", "-R", forward, "--", host, command],
                            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL)


def serve(host, roots, runtime, desktop_fd, proxy_fd, dynamic=False, projects=None):
    with tempfile.TemporaryDirectory(dir=runtime, prefix="session-") as tmp:
        directory = Path(tmp)
        local = directory / "bridge.sock"
        with socketserver.ThreadingUnixStreamServer(str(local), Handler) as server, contextlib.ExitStack() as stack:
            server.sandbox = Sandbox(directory, roots)
            if projects:
                import environments
                stack.enter_context(environments.watch(host, SSH, directory, REMOTE))
            with tunnel(host, local) as ssh:
                try:
                    while ssh.poll() is None:
                        if dynamic:
                            target, paths, _, current = policy()
                            if (target, paths, current) != (host, roots, projects):
                                return
                        ready, _, _ = select.select([server, desktop_fd, proxy_fd], [], [], 1)
                        if desktop_fd in ready or proxy_fd in ready:
                            return
                        if server in ready:
                            server.handle_request()
                finally:
                    server.sandbox.stopped.set()
                    ssh.stdin.close()
                    try:
                        ssh.wait(2)
                    except subprocess.TimeoutExpired:
                        ssh.kill()


def runtime_dir():
    runtime = Path(os.environ["XDG_RUNTIME_DIR"]) / "codex-desktop-bridge"
    runtime.mkdir(exist_ok=True, mode=0o700)
    if runtime.is_symlink() or runtime.stat().st_uid != os.getuid() or runtime.stat().st_mode & 0o077:
        raise PermissionError("Unsafe bridge directory")
    return runtime


def environment(root, core):
    host, _, _, projects = policy()
    if not any(p["root"] == root for p in projects):
        raise ValueError("Project is not enabled")
    if core not in ("local", host, "remote-ssh-discovered:" + host):
        raise ValueError("Unexpected Codex host")
    with socket.socket(socket.AF_UNIX) as client:
        client.settimeout(2)
        client.connect(str(runtime_dir() / "environment.sock"))
        client.sendall(b"L" if core == "local" else b"R")
        with client.makefile("rb") as response:
            return json.loads(response.readline(4096))


def watch(pid, host, roots):
    os.umask(0o077)
    runtime = runtime_dir()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    with (runtime / f"watch-{pid}").open("w") as lock, contextlib.ExitStack() as stack:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        stack.callback(Path(lock.name).unlink, missing_ok=True)
        desktop_fd = os.pidfd_open(pid)
        stack.callback(os.close, desktop_fd)
        while not select.select([desktop_fd], [], [], 1.5)[0]:
            dynamic = roots is None
            target, paths, _, projects = policy() if dynamic else (host, roots, [], [])
            if not paths:
                continue
            proxy = find_proxy(pid, target)
            if proxy is None:
                continue
            try:
                proxy_fd = os.pidfd_open(proxy)
            except ProcessLookupError:
                continue
            try:
                if find_proxy(pid, target) == proxy:
                    serve(target, paths, runtime, desktop_fd, proxy_fd, dynamic, projects)
            finally:
                os.close(proxy_fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    setup = commands.add_parser("install")
    setup.add_argument("host")
    watcher = commands.add_parser("watch")
    commands.add_parser("projects")
    native = commands.add_parser("environment")
    native.add_argument("root")
    native.add_argument("core")
    watcher.add_argument("host", nargs="?")
    watcher.add_argument("--pid", type=int, required=True)
    watcher.add_argument("--root", type=Path, action="append")
    args = parser.parse_args()
    if args.action == "install":
        install(args.host)
    elif args.action == "projects":
        host, roots, handoff, projects = policy()
        print(json.dumps(dict(host=host, roots=list(map(str, roots)), handoff=list(map(str, handoff)),
                              projects=projects)))
    elif args.action == "environment":
        try:
            print(json.dumps(environment(args.root, args.core)))
        except (OSError, KeyError, ValueError):
            sys.exit("Native execution unavailable. Check the project and the desktop SSH connection.")
    elif not args.host and not args.root:
        watch(args.pid, None, None)
    elif not args.host or not args.root:
        parser.error("Specify both a host and --root, or omit both for project discovery")
    else:
        roots = [p.expanduser().absolute() for p in args.root]
        for path in roots:
            if not path.is_dir() or path.resolve() != path or path == Path.home():
                parser.error(f"Expected an existing, non-symlink workspace: {path}")
        watch(args.pid, args.host, roots)


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    main()
