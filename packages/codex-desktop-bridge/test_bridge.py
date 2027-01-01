import importlib.util
import hashlib
import json
import os
from pathlib import Path
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import unittest
from unittest.mock import patch

import bridge
import environments

PLUGIN = bridge.MARKET / "plugins/desktop-bridge"
spec = importlib.util.spec_from_file_location("mcp", PLUGIN / "mcp.py")
mcp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mcp)


class Tests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.root = self.base / "project"
        self.root.mkdir()
        self.box = bridge.Sandbox(self.base, [self.root])

    def test_configured(self):
        dot = self.base / ".codex"
        (dot / "desktop-bridge").mkdir(parents=True)
        extra = self.base / "extra"
        extra.mkdir()
        (dot / "desktop-bridge/config.toml").write_text(f'host = "clab"\nsandbox_roots = ["{extra}"]\n')
        def trust(level):
            (dot / "config.toml").write_text(
                f'[projects."{extra}"]\ntrust_level = "trusted"\n[projects."{self.root}"]\ntrust_level = "{level}"')
        trust("trusted")
        marker = self.root / ".codex/desktop-bridge.toml"
        marker.parent.mkdir()
        off = ("clab", [extra], [])
        self.assertEqual(bridge.configured(self.base), off)
        cfg = '[handoff]\nenabled=true\nstrategy="same-path"\n[environment]\nhosts=["local","clab"]'
        for bad in ("[broken", cfg.replace("true", "false"), cfg.replace("clab", "other")):
            marker.write_text(bad)
            self.assertEqual(bridge.configured(self.base), off)
        marker.write_text(cfg)
        self.assertEqual(bridge.configured(self.base), ("clab", [extra, self.root], [self.root]))
        trust("untrusted")
        self.assertEqual(bridge.configured(self.base), off)
        trust("trusted")
        other = marker.rename(self.base / "other")
        marker.symlink_to(other)
        self.assertEqual(bridge.configured(self.base), off)

    def test_projection(self):
        profile = tomllib.loads(bridge.profile([self.root]))["permissions"]["bridge"]
        self.assertFalse(profile["network"]["enabled"])
        self.assertEqual({k for k, v in profile["filesystem"].items() if v == "write"}, {str(self.root)})
        self.assertNotIn("SSH_AUTH_SOCK", self.box.env)
        self.assertNotIn("OPENAI_API_KEY", self.box.env)
        for key in ("XDG_CACHE_HOME", "TEXMFVAR"):
            self.assertEqual(self.box.path(self.box.env[key]).parent, self.box.roots[-1])
        (self.root / "escape").symlink_to(self.base)
        for path in (self.base, self.root / "escape", "relative"):
            with self.assertRaises(ValueError):
                self.box.path(path)
        for sec in (0, 121, "30", True):
            with self.assertRaises(ValueError):
                self.box.call("exec", {"timeout_sec": sec, "command": "true"})

    def enable_project(self):
        user = self.base / ".codex"
        (user / "desktop-bridge").mkdir(parents=True)
        (user / "desktop-bridge/config.toml").write_text('host="clab"')
        (user / "config.toml").write_text(f'[projects."{self.root}"]\ntrust_level="trusted"')
        config = self.root / ".codex/desktop-bridge.toml"
        config.parent.mkdir()
        config.write_text('[project]\nhosts=["local","clab"]')
        return config

    def test_project_policy(self):
        marker = self.enable_project()
        basic = marker.read_text()
        project, = bridge.policy(self.base)[3]
        self.assertEqual(project, dict(root=str(self.root), hosts=["local", "clab"], defaultHost="local",
                                       roots={"local": [str(self.root)], "clab": [str(self.root)]}))
        extra = self.base / "second"
        extra.mkdir()
        cfg = basic + ('\ndefault_host="clab"\n[environment.local]\nroots=["~/project","~/second"]'
                       '\n[environment.clab]\nroots=["~/second","~/only-on-peer"]')
        marker.write_text(cfg)
        self.assertFalse(bridge.policy(self.base)[3])
        with (self.base / ".codex/config.toml").open("a") as trust:
            trust.write(f'\n[projects."{extra}"]\ntrust_level="trusted"')
        project, = bridge.policy(self.base)[3]
        self.assertEqual(project["roots"]["local"], [str(self.root), str(extra)])
        self.assertEqual(project["roots"]["clab"], [str(self.root), str(extra), str(self.base / "only-on-peer")])
        self.assertEqual(project["defaultHost"], "clab")
        self.assertEqual(bridge.configured(self.base), ("clab", [self.root], [self.root]))
        for bad in (basic + '\nenabled=false\n[handoff]\nenabled=true\nstrategy="same-path"'
                    '\n[environment]\nhosts=["local","clab"]',
                    cfg.replace('"clab"', '"other"', 1), cfg.replace('default_host="clab"', 'default_host="x"'),
                    cfg.replace("~/only-on-peer", "~/../x"), cfg.replace("~/second", "/"),
                    cfg.replace("~/only-on-peer", "relative"), cfg.replace('"~/second"', '1')):
            marker.write_text(bad)
            self.assertEqual(bridge.policy(self.base), ("clab", [], [], []))

    def test_native_transport(self):
        # Exercise the real launcher, SSH payload, private socket and both relays.
        # The fake server sends back its argv digest so the test can verify routing
        # without exposing a capability token on either command line.
        marker = self.enable_project()
        fake = self.base / "codex"
        fake.write_text(f"#!{sys.executable}\n" + """
import socket, sys
assert sys.argv[1:6] == ["exec-server", "--listen", "ws://127.0.0.1:0", "--ws-auth", "capability-token"]
assert sys.argv[6] == "--ws-token-sha256"
with socket.socket() as server:
    server.bind(("127.0.0.1", 0))
    server.listen()
    print("ws://127.0.0.1:" + str(server.getsockname()[1]), flush=True)
    while True:
        with server.accept()[0] as client:
            client.sendall(sys.argv[7].encode())
""")
        fake.chmod(0o700)
        ssh = self.base / "ssh.py"
        ssh.write_text("""
import os, shlex, sys
for direction in ("-L", "-R"):
    origin, destination = sys.argv[sys.argv.index(direction)+1].split(":")
    os.symlink(destination, origin)
_, *args = shlex.split(sys.argv[-1])
os.execv(sys.executable, [sys.executable, *args])
""")
        def invoke(*args):
            return subprocess.run([sys.executable, "-IB", str(Path(bridge.__file__)), *args],
                                  text=True, capture_output=True, timeout=5)

        with patch.dict(os.environ, HOME=str(self.base), XDG_RUNTIME_DIR=str(self.base), PATH=str(self.base)):
            session = bridge.runtime_dir() / "session"
            endpoint = session.parent / "environment.sock"
            session.mkdir()
            remote = self.base / "remote"
            remote.mkdir()
            with environments.watch("clab", [sys.executable, str(ssh)], session, remote):
                for _ in range(100):
                    if endpoint.exists():
                        break
                    time.sleep(0.03)
                self.assertTrue(endpoint.is_socket())
                self.assertNotIn("authBearerToken", invoke("projects").stdout)
                for core, target in [("local", "bridge-clab"), ("remote-ssh-discovered:clab", "bridge-desktop")]:
                    result = invoke("environment", str(self.root), core)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    opt = json.loads(result.stdout)
                    self.assertRegex(opt["environmentId"], rf"^{target}-[a-f0-9]{{8}}$")
                    again = invoke("environment", str(self.root), core)
                    self.assertEqual(json.loads(again.stdout)["environmentId"], opt["environmentId"])
                    prefix, _, port = opt["execServerUrl"].rpartition(":")
                    self.assertEqual(prefix, "ws://127.0.0.1")
                    with socket.create_connection(("127.0.0.1", int(port)), timeout=2) as client:
                        with client.makefile("rb") as reply:
                            self.assertEqual(reply.read(), hashlib.sha256(opt["authBearerToken"].encode()).hexdigest().encode())
                for path, host in [(self.root, "other"), (self.base, "local")]:
                    self.assertNotEqual(invoke("environment", str(path), host).returncode, 0)
                marker.unlink()
                self.assertNotEqual(invoke("environment", str(self.root), "clab").returncode, 0)
            self.assertFalse(endpoint.exists())
            self.assertFalse(list(session.iterdir()))
            self.assertFalse(list(remote.iterdir()))

    def test_detection(self):
        for pid, name, parent in [(2, "ChatGPT", 1), (3, "ssh", 2)]:
            children = self.base / str(parent) / "task/42"
            children.mkdir(parents=True)
            (children / "children").write_text(str(pid))
            child = self.base / str(pid)
            child.mkdir(exist_ok=True)
            (child / "comm").write_text(name)
        for args, match in [
            (["-T", "-R", "p", "host", "xxx app-server proxy ..."], 3),
            (["-T", "host", "codex app-server proxy"], 3),
            (["-T", "other", "codex app-server proxy"], None),
            (["-T", "host", "true"], None),
            (["-N", "host", "codex app-server proxy"], None),
        ]:
            (child / "cmdline").write_bytes(b"\0".join(os.fsencode(x) for x in ["ssh", *args]))
            self.assertEqual(bridge.find_proxy(1, "host", self.base), match)

    def test_discovery(self):
        requests = [
            {"id": 1, "method": "initialize"},
            {"method": "notifications/initialized"},
            {"id": 2, "method": "tools/list"},
            {"id": 3, "method": "tools/call", "params": {"name": "status"}},
            {"id": 4, "method": "tools/call", "params": {"name": "exec", "arguments": {"command": "false"}}},
        ]
        output = subprocess.check_output([sys.executable, "-I", "mcp.py"], cwd=PLUGIN,
            input="".join(json.dumps(r) + "\n" for r in requests), env={"HOME": str(self.base)}, text=True)
        replies = [json.loads(line)["result"] for line in output.splitlines()]
        self.assertEqual(len(replies), 4)
        self.assertEqual([t["name"] for t in replies[1]["tools"]], ["status", "exec", "view_image"])
        self.assertIn("offline", replies[2]["content"][0]["text"])
        self.assertTrue(replies[3]["isError"])

    def test_transport(self):
        path = str(self.base / "sample.sock")
        with socketserver.ThreadingUnixStreamServer(path, bridge.Handler) as server, patch.object(mcp, "SOCKET", path):
            server.sandbox = self.box
            loop = threading.Thread(target=server.serve_forever, args=(0.02,))
            loop.start()
            try:
                self.assertIn(str(self.root), mcp.invoke("status", {})["content"][0]["text"])
                with patch.object(bridge, "run", return_value=(0, b"hello")) as run:
                    result = mcp.invoke("exec", {"command": "pwd", "sandbox": "dangerFullAccess"})
                    self.assertEqual(run.call_args.args[0], ["bash", "--noprofile", "--norc", "-c", "pwd"])
                    self.assertIn("hello", result["content"][0]["text"])
                self.assertTrue(mcp.invoke("exec", {"command": "pwd", "cwd": "/"})["isError"])
                image = self.root / "sample.png"
                image.touch()
                with patch.object(bridge, "run", return_value=(0, b"\x89PNG\r\n\x1a\n")):
                    result = mcp.invoke("view_image", {"path": str(image)})
                    self.assertEqual(result["content"][0]["mimeType"], "image/png")
            finally:
                server.shutdown()
                loop.join()

    def test_lifecycle(self):
        def forward(host, local):
            # Simulate the remote SSH command waiting on the parent's stdin pipe.
            return subprocess.Popen([sys.executable, "-c", "import sys; sys.stdin.read()"],
                                    stdin=subprocess.PIPE)

        for end in ("desktop", "proxy"):
            with patch.object(bridge, "tunnel", side_effect=forward):
                pipes = {name: os.pipe() for name in ("desktop", "proxy")}
                for pair in pipes.values():
                    for fd in pair:
                        self.addCleanup(os.close, fd)
                os.write(pipes[end][1], b"x")
                bridge.serve("host", [self.root], self.base, pipes["desktop"][0], pipes["proxy"][0])
                self.assertEqual(list(self.base.glob("session-*")), [])
                bridge.tunnel.assert_called_once()

    def test_limits(self):
        fake = self.base / "codex"
        fake.write_text(f"#!{sys.executable}\nimport time, sys\n" +
                        "print('x'*500, flush=True) if sys.argv[-1]=='output' else time.sleep(20)\n")
        fake.chmod(0o700)
        start = time.monotonic()
        for mode in ("output", "timeout", "disconnect"):
            stop = threading.Event()
            if mode == "disconnect":
                stop.set()
            with self.assertRaisesRegex(ValueError, {"timeout": "timed out", "output": "exceeded",
                                                     "disconnect": "disconnected"}[mode]):
                bridge.run([mode], self.root, {"PATH": str(self.base)}, 0.3, 100, stop)
        self.assertLess(time.monotonic() - start, 4)


if __name__ == "__main__":
    unittest.main()
