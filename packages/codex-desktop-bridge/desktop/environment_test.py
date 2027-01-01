"""Check real Codex executor registration and per-turn environment selection offline."""
import contextlib
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
from unittest.mock import patch

from protocol_test import Core, require

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import environments


def exercise(base):
    local = dict(environmentId="local", cwd=str(base))
    with Core(base / "core", base) as core, patch.dict("os.environ", core.env, clear=True):
        for index in range(2):
            # Simulate reconnecting SSH by replacing the executor with a new
            # token and URL while keeping the same Core and thread alive.
            work = base / str(index)
            work.mkdir()
            with contextlib.ExitStack() as stack:
                with contextlib.chdir(work):
                    link = work / "stream"
                    _, token, url = environments.listen(stack, link, link)
                registration = environments.registration("peer", url, token)
                eid = registration["environmentId"]
                peer = dict(environmentId=eid, cwd=str(base))
                core.rpc("environment/add", **registration)
                for _ in range(100):
                    status = core.rpc("environment/status", environmentId=eid)
                    if status["status"] == "ready":
                        break
                    time.sleep(0.05)
                require(status["status"] == "ready", status["status"])
                info = core.rpc("environment/info", environmentId=eid)
                require(info["cwd"] == work.as_uri(), "connected to the wrong executor")
                if index == 0:
                    thread = core.rpc("thread/start", cwd=str(base), environments=[local, peer])["thread"]
                    core.tid = thread["id"]
                for choices in ([local, peer], [local], [peer]):
                    core.turn("ask-which", "answer-test", environments=choices)
                    tool = next(t for t in core.fixture.tools if t.get("name") == "exec_command")
                    selector = "environment_id" in tool["parameters"]["properties"]
                    require(selector == (len(choices) == 2), "unexpected environment selector")
                require(token not in Path(thread["path"]).read_text(), "credential in rollout")
    print("PASS: native exec-server, six turns, all three environment choices, warm reconnect")


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        exercise(Path(temp).resolve())
