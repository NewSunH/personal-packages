"""Offline fixture for two independent Codex cores. Never use a real CODEX_HOME."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import os
import signal
import tempfile
import subprocess
import threading
import uuid


class Fixture(BaseHTTPRequestHandler):
    """Give Codex valid Responses SSE events. Save only synthetic turn markers."""
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != "/v1/responses" or self.headers.get("Authorization"):
            return self.send_error(404)
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.tools = data["tools"]
        text = [c["text"] for m in data["input"] if m["type"] == "message"
                for c in m["content"] if c.get("text", "").startswith(("ask-", "answer-"))]
        self.server.received.append(text)
        rid = "resp_" + uuid.uuid4().hex
        mid = "msg_" + uuid.uuid4().hex
        item = dict(type="message", id=mid, role="assistant", status="completed",
                    content=[dict(type="output_text", text=self.server.answer, annotations=[])])
        response = dict(id=rid, object="response", status="completed", output=[item],
                        usage=dict(input_tokens=50, output_tokens=8, total_tokens=58))
        events = [
            ("response.created", dict(response=dict(response, status="in_progress", output=[]))),
            ("response.output_item.added", dict(output_index=0, item=dict(item, status="in_progress", content=[]))),
            ("response.output_text.delta", dict(output_index=0, item_id=mid,
                                               content_index=0, delta=self.server.answer)),
            ("response.output_item.done", dict(output_index=0, item=item)),
            ("response.completed", dict(response=response)),
        ]
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for i, (event, obj) in enumerate(events):
            js = json.dumps(dict(obj, type=event, sequence_number=i))
            self.wfile.write(f"event: {event}\ndata: {js}\n\n".encode())


def require(ok, msg):
    if not ok:
        raise RuntimeError(str(msg)[:750])


class Core:
    def __init__(self, base, cwd):
        self.base = base
        self.cwd = cwd
        self.data = base / "h/.codex"
        self.data.mkdir(parents=True, exist_ok=True)
        self.fixture = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
        self.fixture.received = []
        threading.Thread(target=self.fixture.serve_forever, daemon=True).start()
        self.env = dict(HOME=str(base / "h"), CODEX_HOME=str(self.data),
                        PATH=os.environ["PATH"], USER=os.getenv("USER","tester"), LANG="C.UTF-8",
                        SHELL=os.getenv("SHELL", "bash"),
                        TMPDIR=str(base / "tmp"))
        (base / "tmp").mkdir(exist_ok=True)
        self.conf = f'''
model = "gpt-5.4"
model_provider = "fixture"
approval_policy = "never"
sandbox_mode = "read-only"
check_for_update_on_startup = false
web_search = "disabled"
[analytics]
enabled = false
[model_providers.fixture]
name = "Offline fixture"
base_url = "http://127.0.0.1:{self.fixture.server_port}/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
[projects."{cwd}"]
trust_level = "trusted"
'''
    def __enter__(self):
        require(not (self.data / "auth.json").exists(), "non-test home")
        (self.data / "config.toml").write_text(self.conf)
        self.log = (self.base / "stderr.log").open("a")
        self.proc = subprocess.Popen(["codex", "app-server", "--listen", "stdio://"],
                                     cwd=self.cwd, env=self.env, text=True,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.log)
        self.n = 0
        try:
            self.rpc("initialize", clientInfo=dict(name="desktop_bridge_test", version="1.0"),
                     capabilities=dict(experimentalApi=True))
            self.send(dict(method="initialized"))
            return self
        except BaseException:
            self.__exit__()
            raise

    def __exit__(self, *exc):
        self.proc.stdin.close()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.terminate()
            self.proc.wait(timeout=5)
            raise
        finally:
            self.log.close()
            self.fixture.shutdown()
            self.fixture.server_close()

    def send(self, data):
        print(json.dumps(dict(jsonrpc="2.0", **data)), file=self.proc.stdin, flush=True)

    def read(self):
        signal.alarm(30)
        try:
            line = self.proc.stdout.readline()
            require(line, "core exit; check stderr.log")
            return json.loads(line)
        finally:
            signal.alarm(0)

    def rpc(self, method, **params):
        self.n += 1
        self.send(dict(id=self.n, method=method, params=params))
        while True:
            m = self.read()
            if m.get("id") == self.n and "method" not in m:
                require("error" not in m, (method, m.get("error")))
                return m["result"]

    def turn(self, ask, answer, **options):
        self.fixture.answer = answer
        self.rpc("turn/start", threadId=self.tid, input=[dict(type="text", text=ask)], **options)
        while True:
            evt = self.read()
            if evt.get("method") == "turn/completed":
                result = evt["params"]["turn"]
                require(result["status"] == "completed", result)
                break
            if evt.get("method") == "error":
                raise RuntimeError(str(evt.get("params"))[:300])
        return self.fixture.received[-1]

    def history(self):
        turns = self.rpc("thread/turns/list", threadId=self.tid, sortDirection="asc", itemsView="full")["data"]
        rows = []
        for turn in turns:
            items = turn["items"]
            require(turn["status"] == "completed" and turn["itemsView"] == "full", "incomplete turn")
            require(items[0]["type"] == "userMessage" and items[-1]["type"] == "agentMessage",
                    [x["type"] for x in items])
            commands = [x for x in items if x["type"] == "commandExecution"]
            rows.append(dict(id=turn["id"], ask=items[0]["content"][0]["text"], answer=items[-1]["text"],
                             results=[[x["exitCode"], x["aggregatedOutput"]] for x in commands]))
        return rows


def exercise(base):
    work = base / "workspace"
    work.mkdir()
    with Core(base / "a", work) as a, Core(base / "b", work) as b:
        project = a.rpc("project/create", name="test", roots=[dict(path=str(work))],
                        idempotencyKey=str(uuid.uuid4()))["project"]
        tid = a.rpc("thread/start", cwd=str(work), projectId=project["id"],
                    historyMode="paginated")["thread"]["id"]
        a.tid = b.tid = tid
        a.turn("ask-0", "answer-0")
        a.rpc("thread/name/set", threadId=tid, name="标题")
        cmd = ["node", str(Path(__file__).with_suffix(".cjs")), str(work), tid, str(a.data), str(b.data)]
        with subprocess.Popen(cmd, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            for line in proc.stdout:
                index, method, params = json.loads(line)
                core = [a, b][index]
                try:
                    if method == "test/turn":
                        i = params["number"]
                        history = core.turn(f"ask-{i}", f"answer-{i}")
                        require(f"answer-{i-1}" in history, "context missing")
                        result = len(core.history())
                    else:
                        result = core.rpc(method, **params)
                    msg = dict(result=result)
                except Exception as exc:
                    msg = dict(error=str(exc))
                print(json.dumps(msg), file=proc.stdin, flush=True)
            require(proc.wait(timeout=10) == 0, "router failed")
        for core, archived in [(a, False), (b, True)]:
            for flag in (True, False):
                rows = core.rpc("thread/list", archived=flag, limit=100)["data"]
                require([t["id"] for t in rows] == ([tid] if flag == archived else []), rows)
    with Core(base / "a", work) as cold:
        cold.tid = tid
        cold.rpc("thread/resume", threadId=tid, cwd=str(work))
        require([r["answer"] for r in cold.history()] == [f"answer-{n}" for n in range(7)], "cold history")
        require(cold.rpc("thread/read", threadId=tid)["thread"]["name"] == "标题", "title")
    print("PASS: 2 independent app-servers, 7 turns, 26 switches, one ID, cold restart")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        exercise(Path(temp))
