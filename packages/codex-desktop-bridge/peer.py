"""Project-scoped stdio MCP: run one sandbox on the trusted SSH peer per call."""
import json
from pathlib import Path
import shlex
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bridge
sys.path.insert(0, str(bridge.MARKET / "plugins/desktop-bridge"))
import mcp

# Only this constant goes on the SSH command line. The source is the installed
# bridge.py; the untrusted tool inputs are separate JSON values on stdin.
REMOTE = r"""
import json, os, subprocess, sys, tempfile
from pathlib import Path
source, path, name, args = json.load(sys.stdin)
lib = {"__name__": "bridge", "__file__": "bridge.py"}
exec(source, lib)
root = Path(path)
try:
    if (root == Path.home() or not root.is_relative_to(Path.home()) or
        root.resolve(strict=True) != root or not (root / ".git").is_dir() or
        (root / ".git").is_symlink() or subprocess.check_output(
            ["git", "-C", root, "rev-parse", "--show-toplevel"],
            env={"PATH": os.environ["PATH"]}, text=True, timeout=5).rstrip("\n") != path):
        raise ValueError("Expected the same primary Git root on the SSH host")
    with tempfile.TemporaryDirectory(dir=os.getenv("XDG_RUNTIME_DIR") or Path.home()) as tmp:
        result = lib["Sandbox"](Path(tmp), [root]).call(name, args)
        if name == "status":
            status = json.loads(result["content"][0]["text"])
            status.pop("scratch", None)
            result = lib["text"](json.dumps(status))
except (KeyError, TypeError, OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
    result = lib["text"](str(exc), True)
print(json.dumps(result))
"""


def target():
    host, _, handoff = bridge.configured()
    return host if Path.cwd() in handoff else None


def invoke(name, args):
    try:
        host = target()
        if not host or name not in DESCRIPTIONS or not isinstance(args, dict):
            return bridge.text("Not an enabled same-path project or tool", True)
        payload = [Path(bridge.__file__).read_text(), str(Path.cwd()), name, args]
        return json.loads(subprocess.check_output(
            [*bridge.SSH, "--", host, "python3 -I -c " + shlex.quote(REMOTE)],
            input=json.dumps(payload), text=True, timeout=140))
    except (OSError, ValueError, subprocess.SubprocessError):
        return bridge.text("SSH peer unavailable. Check state before retrying a command.", True)


DESCRIPTIONS = {
    "status": "Check clab and this project's remote path. 检查远端项目连接。",
    "exec": "Run Bash on clab in this project's sandbox. No network or elevation. "
            "$TMPDIR lasts one call. 在远端同路径项目执行，文件可能尚未同步。",
    "view_image": "View a project PNG, JPEG or WebP on clab (up to 4 MiB). 查看远端项目图片。",
}
mcp.invoke = invoke
for tool in mcp.TOOLS:
    tool["description"] = DESCRIPTIONS[tool["name"]]
    for key, field in tool["inputSchema"]["properties"].items():
        if "description" in field:
            field["description"] = field["description"].replace("laptop", "SSH host").replace("desktop", "remote")


if __name__ == "__main__":
    for line in sys.stdin:
        req = {}
        try:
            req = json.loads(line)
            result = mcp.rpc(req)
            if result and req.get("method") == "tools/list" and not target():
                result["result"]["tools"] = []
            if result and req.get("method") == "initialize":
                result["result"]["serverInfo"]["name"] = "project-peer"
        except (TypeError, AttributeError, KeyError, ValueError, OSError) as exc:
            result = {"jsonrpc": "2.0", "id": req.get("id") if isinstance(req, dict) else None,
                      "error": {"code": -32602, "message": str(exc)}}
        if result is not None:
            print(json.dumps(result), flush=True)
