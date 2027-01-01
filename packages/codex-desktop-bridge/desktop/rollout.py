"""Embedded in the Desktop worker and run on the host that owns each file."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile


def check(ok, message):
    if not ok:
        raise ValueError(message)


def inspect(file, length=None):
    check(file.is_file() and not file.is_symlink(), "invalid history file")
    with file.open("rb") as src:
        head = json.loads(src.readline())
        check(head["type"] == "session_meta" and head["payload"]["id"] == uid
              and head["payload"]["cwd"] == cwd, "wrong conversation or project")
        size = src.seek(0, 2) if length is None else length
        check(size > 0, "empty history")
        src.seek(size - 1)
        check(src.read(1) == b"\n", "incomplete history")
        src.seek(0)
        digest = hashlib.sha256()
        left = size
        while left:
            block = src.read(min(left, 1024 * 1024))
            check(block, "target ahead of source")
            digest.update(block)
            left -= len(block)
        return [size, digest.hexdigest()]


def target():
    check(not os.path.lexists(live), "target has a live copy")
    return inspect(archive) if os.path.lexists(archive) else [0, ""]


def run():
    if mode == "probe":
        return target()
    if mode == "export":
        check(not os.path.lexists(live), "source is still live")
        total = inspect(archive)
        if prior[0]:
            check(prior == inspect(archive, prior[0]), "history diverged")
        with archive.open("rb") as src, delta.open("xb") as dest:
            src.seek(prior[0])
            shutil.copyfileobj(src, dest)
        return total
    check(mode == "publish" and target() == prior, "target changed")
    output = archive if prior[0] else live
    output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if total_bytes := expected[0] - prior[0]:
        check(not delta.is_symlink() and delta.stat().st_size == total_bytes, "incomplete copy")
        with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as out:
            temp = Path(out.name)
        try:
            with temp.open("wb") as dest:
                for path in ([archive, delta] if prior[0] else [delta]):
                    with path.open("rb") as src:
                        shutil.copyfileobj(src, dest)
                dest.flush()
                os.fsync(dest.fileno())
            check(inspect(temp) == expected and target() == prior, "checksum mismatch")
            if prior[0]:
                os.replace(temp, archive)
            else:
                os.link(temp, live)
        finally:
            temp.unlink(missing_ok=True)
    else:
        check(expected == prior, "history diverged")
    return dict(session=str(live), archived=bool(prior[0]), bytes=total_bytes)


if __name__ == "__main__":
    os.umask(0o077)
    mode, home, name, uid, cwd, stage, base, end = sys.argv[1:]
    match = re.fullmatch(r"rollout-(\d{4})-(\d{2})-(\d{2})T[0-9-]+-([a-f0-9-]{36})\.jsonl", name)
    check(match and match[4] == uid, "invalid session name")
    root = Path(home).resolve(strict=True)
    archive = root / "archived_sessions" / name
    live = root.joinpath("sessions", *match.groups()[:3], name)
    delta = root / "handoffs" / stage / "delta"
    check(re.fullmatch("[a-f0-9-]{36}", stage) and
          all(p.resolve() == p for p in (archive, live, delta)), "unsafe history path")
    prior, expected = json.loads(base), json.loads(end)
    try:
        print(json.dumps(run()))
    except ValueError as exc:
        sys.exit(str(exc))
