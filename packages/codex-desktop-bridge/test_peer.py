"""Offline tests. Intercept SSH and run its Python payload only in a test home."""
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import peer


class PeerTest(unittest.TestCase):
    def test_scope(self):
        with patch.object(peer.bridge, "configured", return_value=("clab", [Path.cwd()], [])), \
             patch.object(subprocess, "check_output") as ssh:
            self.assertTrue(peer.invoke("status", {})["isError"])
            ssh.assert_not_called()

    @unittest.skipUnless(shutil.which("git"), "requires git")
    def test_sandbox(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            project = home / "project"
            subprocess.run(["git", "init", "-q", project], check=True, env=dict(HOME=tmp, PATH=os.environ["PATH"]))
            request = {"id": 1, "method": "tools/call", "params": {"name": "status"}}
            def local(argv, **kw):
                self.assertEqual(argv[-2], "clab")
                self.assertNotIn("untrusted", argv[-1])
                args = shlex.split(argv[-1])
                self.assertEqual(args[:3], ["python3", "-I", "-c"])
                return subprocess.run([sys.executable, *args[1:]], env=dict(HOME=tmp, PATH=os.environ["PATH"]),
                                      capture_output=True, check=True, **kw).stdout
            with patch.object(peer.bridge, "configured", return_value=("clab", [project], [project])), \
                 patch.object(Path, "cwd", return_value=project), patch.object(subprocess, "check_output", local):
                result = peer.mcp.rpc(request)["result"]
                status = json.loads(result["content"][0]["text"])
                self.assertEqual(status["roots"], [str(project)])
                self.assertFalse(status["network"])
                self.assertNotIn("scratch", status)
                self.assertTrue(peer.invoke("exec", {"cwd": str(home), "command": "untrusted"})["isError"])
                project.rename(home / "other")
                project.symlink_to(home / "other")
                self.assertTrue(peer.invoke("status", {})["isError"])
                project.unlink()
                project.mkdir()
                self.assertTrue(peer.invoke("status", {})["isError"])


if __name__ == "__main__":
    unittest.main()
