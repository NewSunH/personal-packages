"""Minimal stdio MCP server. Discovery never depends on an active SSH connection."""
import json
from pathlib import Path
import socket
import sys

SOCKET = Path.home() / ".codex/desktop-bridge/desktop.sock"


def tool(name, description, properties, required=()):
    return {"name": name, "description": description, "inputSchema": {
        "type": "object", "properties": properties, "required": list(required),
        "additionalProperties": False,
    }}


TOOLS = [
    tool("status", "Check whether the user's laptop (ROG) is connected and list its local workspace paths.", {}),
    tool("exec", "Run Bash in the connected laptop's local Codex sandbox, with local tools and files. "
         "Use when the task needs the laptop. Keep normal work and edits on the SSH host. "
         "No network or elevation. Synced files may differ. Check status for paths.", {
             "command": {"type": "string", "description": "Bash command to execute on the laptop."},
             "cwd": {"type": "string", "description": "Absolute desktop workspace path, defaults to the first root."},
             "timeout_sec": {"type": "integer", "minimum": 1, "maximum": 120, "default": 30},
         }, ["command"]),
    tool("view_image", "View a PNG, JPEG or WebP file in the laptop workspace or its scratch directory (up to 4 MiB).", {
        "path": {"type": "string", "description": "Absolute desktop file path."}
    }, ["path"]),
]


def invoke(name, args):
    if name not in {t["name"] for t in TOOLS}:
        raise ValueError("Unknown desktop tool")
    try:
        with socket.socket(socket.AF_UNIX) as conn:
            conn.settimeout(130)
            conn.connect(str(SOCKET))
            conn.sendall(json.dumps([name, args]).encode() + b"\n")
            with conn.makefile("rb") as stream:
                return json.loads(stream.readline(8 * 1024 * 1024))
    except (OSError, ValueError):
        return {"isError": name != "status", "content": [{"type": "text", "text":
                "Desktop offline or connection lost. Continue on the SSH host if possible. "
                "Do not assume an interrupted command did not run."}]}


def rpc(request):
    if "id" not in request:
        return None
    reply = {"jsonrpc": "2.0", "id": request["id"]}
    method = request.get("method")
    params = request.get("params", {})
    if method == "initialize":
        reply["result"] = {
            "protocolVersion": "2025-06-18", "capabilities": {"tools": {}},
            "serverInfo": {"name": "desktop-bridge", "version": "0.1.0"},
        }
    elif method == "ping":
        reply["result"] = {}
    elif method == "tools/list":
        reply["result"] = {"tools": TOOLS}
    elif method == "tools/call":
        reply["result"] = invoke(params["name"], params.get("arguments") or {})
    else:
        reply["error"] = {"code": -32601, "message": "Method not found"}
    return reply


if __name__ == "__main__":
    for line in sys.stdin:
        request = {}
        try:
            request = json.loads(line)
            result = rpc(request)
        except (TypeError, AttributeError, KeyError, ValueError) as exc:
            result = {"jsonrpc": "2.0", "id": request.get("id") if isinstance(request, dict) else None,
                      "error": {"code": -32602, "message": str(exc)}}
        if result is not None:
            print(json.dumps(result), flush=True)
