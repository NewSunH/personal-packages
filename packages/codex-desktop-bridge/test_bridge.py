import importlib.util
import json
import os
from pathlib import Path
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
