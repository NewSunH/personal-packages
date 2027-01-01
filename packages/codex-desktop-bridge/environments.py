"""Desktop-only native Codex execution environments over private SSH sockets."""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import secrets
import select
import shlex
import socket
import socketserver
import subprocess
import sys
import threading


class Relay(socketserver.BaseRequestHandler):
    """Adapt Codex's loopback WebSocket transport to OpenSSH streamlocal."""
    def handle(self):
        with socket.socket(self.server.destination_family, socket.SOCK_STREAM) as peer:
            peer.connect(self.server.destination)
            channels = self.request, peer
            while True:
                for source in select.select(channels, [], [])[0]:
                    data = source.recv(65536)
                    if not data:
                        return
                    (peer if source is self.request else self.request).sendall(data)


def relay(stack, server, family, destination):
    server.destination_family, server.destination = family, destination
    server.daemon_threads = True
    stack.callback(server.server_close)
    threading.Thread(target=server.serve_forever, args=(0.15,), daemon=True).start()
    stack.callback(server.shutdown)


def stop(process):
    if process.stdin:
        process.stdin.close()
    else:
        process.terminate()
    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
    process.stdout.close()


def listen(stack, back, forward):
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    server = subprocess.Popen(["codex", "exec-server", "--listen", "ws://127.0.0.1:0",
                               "--ws-auth", "capability-token", "--ws-token-sha256", digest],
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, text=True,
                              env=dict(os.environ, RUST_LOG="off"))
    stack.callback(stop, server)
    if not select.select([server.stdout], [], [], 5)[0]:
        raise TimeoutError("Codex exec-server did not start")
    prefix, _, port = server.stdout.readline().strip().rpartition(":")
    if prefix != "ws://127.0.0.1" or not 1 <= int(port) <= 65535:
        raise RuntimeError("Codex exec-server did not announce a loopback endpoint")
    # Avoid even a short-lived wildcard TCP forward if sshd sets GatewayPorts=yes.
    back_server = socketserver.ThreadingUnixStreamServer(str(back), Relay)
    stack.callback(back.unlink, missing_ok=True)
    relay(stack, back_server, socket.AF_INET, ("127.0.0.1", int(port)))
    front = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Relay)
    relay(stack, front, socket.AF_UNIX, str(forward))
    return server, token, "ws://127.0.0.1:" + str(front.server_address[1])


def remote(back, forward):
    os.umask(0o077)
    with contextlib.ExitStack() as stack:
        stack.callback(Path(forward).unlink, missing_ok=True)
        server, token, url = listen(stack, Path(back), Path(forward))
        print(json.dumps([token, url]), flush=True)
        # SSH stdin closes on desktop exit and after a lost connection.
        while server.poll() is None and not select.select([sys.stdin], [], [], 1)[0]:
            pass


def registration(name, url, token):
    prefix, _, port = url.rpartition(":")
    if prefix != "ws://127.0.0.1" or not port.isdecimal() or not 1 <= int(port) <= 65535:
        raise ValueError("Expected a loopback endpoint")
    # Loaded threads keep their own connection keyed by environmentId. Replacing
    # an ID in the app-server registry alone leaves those threads on a dead link.
    return dict(environmentId=f"bridge-{name}-{secrets.token_hex(4)}", execServerUrl=url, authBearerToken=token,
                connectTimeoutMs=5000)


@contextlib.contextmanager
def pair(host, ssh, directory, remote_directory):
    """Share no secrets via argv, SSH command text, project discovery or disk."""
    tag = secrets.token_hex(8)
    local_back, local_forward = directory / "back", directory / "forward"
    remote_back, remote_forward = (remote_directory / (tag + suffix) for suffix in ("-back", "-front"))
    command = ('import json, sys; source, args = json.loads(sys.stdin.readline()); '
               'exec(source); remote(*args)')
    with contextlib.ExitStack() as stack:
        server, token, url = listen(stack, local_back, local_forward)
        peer = subprocess.Popen([*ssh, "-oExitOnForwardFailure=yes",
                                 "-L", f"{local_forward}:{remote_back}",
                                 "-R", f"{remote_forward}:{local_back}",
                                 "--", host, "python3 -Iu -c " + shlex.quote(command)],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        stack.callback(local_forward.unlink, missing_ok=True)
        stack.callback(stop, peer)
        # The module comes from our installed package. Paths stay separate from Python source.
        print(json.dumps([Path(__file__).read_text(), [str(remote_back), str(remote_forward)]]),
              file=peer.stdin, flush=True)
        if not select.select([peer.stdout], [], [], 15)[0]:
            raise TimeoutError("Remote Codex exec-server did not start")
        remote_token, remote_url = json.loads(peer.stdout.readline())
        yield server, peer, {"local": registration(host, url, remote_token),
                             "remote": registration("desktop", remote_url, token)}


def serve(host, ssh, directory, remote_directory, stopped):
    # The callback in the Git worker asks for a fresh token only when its peer
    # is selected. Never include these values in the cacheable project list.
    endpoint = directory.parent / "environment.sock"
    while not stopped.is_set():
        try:
            with pair(host, ssh, directory, remote_directory) as (server, peer, options):
                with socket.socket(socket.AF_UNIX) as listener:
                    private = directory / "endpoint"
                    listener.bind(str(private))
                    listener.listen()
                    info = private.stat()
                    private.replace(endpoint)
                    try:
                        while not stopped.is_set() and server.poll() is None and peer.poll() is None:
                            if select.select([listener], [], [], 0.25)[0]:
                                with listener.accept()[0] as client, contextlib.suppress(OSError):
                                    client.settimeout(1)
                                    key = {b"L": "local", b"R": "remote"}.get(client.recv(1))
                                    if key:
                                        client.sendall(json.dumps(options[key]).encode() + b"\n")
                    finally:
                        with contextlib.suppress(FileNotFoundError):
                            if os.path.samestat(info, endpoint.stat()):
                                endpoint.unlink()
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            print("Native Codex peer unavailable, retrying", file=sys.stderr)
        stopped.wait(5)


@contextlib.contextmanager
def watch(host, ssh, directory, remote_directory):
    # Keep the existing MCP service available even if exec-server is unavailable.
    stopped = threading.Event()
    worker = threading.Thread(target=serve, args=(host, ssh, directory, remote_directory, stopped))
    worker.start()
    try:
        yield
    finally:
        stopped.set()
        worker.join()
