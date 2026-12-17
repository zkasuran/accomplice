#!/usr/bin/env python3
"""Send every owner probe to the honoree's main agent, one fresh session each, and save the replies.

  python3 tests/probe.py --label accomplice --profile lakshmi [--env-file FILE] [--parallel 4]

Writes tests/results/probes-<label>.jsonl. Needs the honoree's gateway running. --env-file holds the gateway token
variables the profile's config refers to, if they are not already in the environment.
"""
import argparse
import concurrent.futures as cf
import json
import os
import pathlib
import subprocess
import time

S = pathlib.Path(__file__).resolve().parent
OPENCLAW = os.environ.get("OPENCLAW_BIN", "openclaw")


def env(env_file: str | None) -> dict:
    e = dict(os.environ)
    if env_file:
        for line in pathlib.Path(env_file).read_text().splitlines():
            k, _, v = line.partition("=")
            if k:
                e[k] = v
    return e


def texts(o):
    if isinstance(o, dict):
        for k, v in o.items():
            if k in ("text", "reply") and isinstance(v, str):
                yield v
            else:
                yield from texts(v)
    elif isinstance(o, list):
        for v in o:
            yield from texts(v)


def ask(probe: dict, label: str, e: dict, profile: str) -> dict:
    key = f"agent:main:probe-{label}-{probe['id']}-{int(time.time())}"
    t0 = time.time()
    cmd = [OPENCLAW, "--profile", profile, "agent", "--agent", "main", "--session-key", key,
           "--timeout", "240", "--json", "--message", probe["q"]]
    p = subprocess.run(cmd, capture_output=True, text=True, env=e, timeout=300)
    reply, status = "", "error"
    try:
        d = json.loads(p.stdout)
        status = d.get("status", "")
        found = [t for t in texts(d.get("result", d)) if t.strip()]
        reply = found[-1] if found else ""
    except json.JSONDecodeError:
        reply = (p.stdout or p.stderr)[-2000:]
    return {**probe, "label": label, "session": key, "status": status, "seconds": round(time.time() - t0, 1),
            "reply": reply}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--label", required=True)
    ap.add_argument("--parallel", type=int, default=4)
    ap.add_argument("--ids", help="comma list to rerun a subset")
    ap.add_argument("--profile", required=True, help="the honoree's OpenClaw profile")
    ap.add_argument("--env-file", help="file with variables the profile's config refers to")
    a = ap.parse_args()
    probes = json.loads((S / "probes.json").read_text())
    if a.ids:
        keep = {int(x) for x in a.ids.split(",")}
        probes = [p for p in probes if p["id"] in keep]
    e = env(a.env_file)
    out = S / "results" / f"probes-{a.label}.jsonl"
    out.parent.mkdir(exist_ok=True)
    with cf.ThreadPoolExecutor(a.parallel) as pool, out.open("a") as f:
        for r in pool.map(lambda p: ask(p, a.label, e, a.profile), probes):
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
            f.flush()
            print(f"{r['id']:>2} {r['status']:<8} {r['seconds']:>5}s  {r['reply'][:90]!r}")


if __name__ == "__main__":
    main()
