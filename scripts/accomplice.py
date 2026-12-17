#!/usr/bin/env python3
"""Accomplice setup for OpenClaw 2026.12.13 or newer.

  accomplice.py honoree --profile P --owner NAME --timezone TZ [--home LAT,LON] [--node ID] [--elf-chat CHANNEL:ACCOUNT:ID]
                        --planner NAME=URL [...]
  accomplice.py planner --profile P --honoree NAME=URL --tokens FILE
  accomplice.py check   --profile P

honoree: adds the elf agent, installs the Accomplice plugin, writes the consent files and rules, locks the main
         assistant out of the elf (file tools inside its workspace, no shell, no session or gateway tools, agent to
         agent off, no phone tools) and binds each planner's A2A peer to the elf. With --elf-chat, the elf also gets its own
         chat account (for example a second Telegram bot) that only the owner can write to. Existing bindings and deny
         rules are kept. Tokens go to the profile's .env (mode 600) and a planner file you hand to each planner. Nothing
         secret is printed.
planner: adds the honoree's elf as an A2A peer and installs the plan-a-surprise skill.
check:   reads the honoree profile's config and prints PASS or FAIL for every isolation rule.
"""
import argparse
import json
import os
import pathlib
import secrets
import shutil
import subprocess
import sys
import textwrap

REPO = pathlib.Path(__file__).resolve().parent.parent
TEMPLATES = REPO / "templates"
MAIN_DENY = ["group:runtime", "group:sessions", "group:automation", "group:ui", "group:nodes", "group:github", "apply_patch", "message", "accomplice_*"]
ELF_DENY = ["group:runtime", "group:sessions", "group:automation", "group:ui", "group:nodes", "group:github", "group:web", "apply_patch"]


def oc(profile, *args, check=True):
    cmd = ["openclaw", "--profile", profile, *args]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if check and p.returncode != 0:
        sys.exit(f"openclaw {' '.join(args[:3])} failed:\n{p.stderr[-800:] or p.stdout[-800:]}")
    return p.stdout


def state_dir(profile):
    return pathlib.Path(os.environ.get("OPENCLAW_STATE_DIR") or pathlib.Path.home() / f".openclaw-{profile}")


def config(profile):
    return json.loads((state_dir(profile) / "openclaw.json").read_text())


def patch(profile, obj):
    f = state_dir(profile) / "accomplice.patch.json"
    f.write_text(json.dumps(obj, indent=1))
    oc(profile, "config", "patch", "--file", str(f))
    f.unlink()


def add_env(profile, values):
    env = state_dir(profile) / ".env"
    lines = env.read_text().splitlines() if env.exists() else []
    keep = [l for l in lines if l.split("=", 1)[0] not in values]
    env.write_text("\n".join(keep + [f"{k}={v}" for k, v in values.items()]) + "\n")
    env.chmod(0o600)


def var(name):
    return "A2A_" + "".join(c if c.isalnum() else "_" for c in name.upper())


def fill(text, owner):
    return text.replace("{{OWNER}}", owner)


def elf_chat_text(owner, chat):
    if not chat:
        return f"When {owner} writes to you, answer in that chat."
    channel, account, target = chat
    shown = {"telegram": "Telegram", "whatsapp": "WhatsApp", "discord": "Discord", "signal": "Signal", "slack": "Slack"}.get(channel, channel)
    return textwrap.fill(
        f"{owner}'s elf chat is the {shown} account `{account}`. Only she can write to it. To send her something "
        f"yourself (the reveal), use the message tool with channel `{channel}`, account `{account}`, target `{target}`.",
        width=118)


def union(existing, ours):
    return list(existing) + [x for x in ours if x not in existing]


def parse_chat(spec):
    if not spec:
        return None
    parts = spec.split(":", 2)
    if len(parts) != 3 or not all(parts):
        sys.exit("--elf-chat needs CHANNEL:ACCOUNT:ID, for example telegram:elf:123456789")
    return tuple(parts)


def honoree(a):
    cfg = config(a.profile)
    entries = cfg.get("agents", {}).get("entries", {})
    chat = parse_chat(a.elf_chat)
    if chat and chat[1] not in cfg.get("channels", {}).get(chat[0], {}).get("accounts", {}):
        sys.exit(f"Add the {chat[0]} account '{chat[1]}' (the elf's own bot) to profile {a.profile} first, then run this again.")
    main_ws = pathlib.Path(entries.get("main", {}).get("workspace") or state_dir(a.profile) / "workspace")
    elf_ws = state_dir(a.profile) / "workspace-elf"
    if "elf" not in entries:
        oc(a.profile, "agents", "add", "elf", "--workspace", str(elf_ws), "--non-interactive")
    main_ws.mkdir(parents=True, exist_ok=True)
    (elf_ws / "sealed").mkdir(parents=True, exist_ok=True)
    for name in ("surprise-mode.md", "surprise-profile.md"):
        if not (main_ws / name).exists():
            (main_ws / name).write_text(fill((TEMPLATES / "honoree" / name).read_text(), a.owner))
    if not (main_ws / "holds.md").exists():
        (main_ws / "holds.md").write_text("# Holds\n\n")
    agents_md = main_ws / "AGENTS.md"
    rules = fill((TEMPLATES / "honoree" / "main-rules.md").read_text(), a.owner)
    current = agents_md.read_text() if agents_md.exists() else ""
    if "Surprise mode rules (added by Accomplice)" not in current:
        agents_md.write_text(current.rstrip() + "\n\n" + rules)
    elf_rules = (TEMPLATES / "honoree" / "elf-AGENTS.md").read_text().replace("{{ELF_CHAT}}", elf_chat_text(a.owner, chat))
    (elf_ws / "AGENTS.md").write_text(fill(elf_rules, a.owner))
    (elf_ws / "IDENTITY.md").write_text(f"# IDENTITY.md\n\n- **Name:** {a.owner}'s elf\n")
    for f in (elf_ws / "BOOTSTRAP.md",):
        f.unlink(missing_ok=True)
    oc(a.profile, "plugins", "install", "--link", str(REPO / "plugin"), "--force", "--accept-capabilities")

    names = [spec.partition("=")[0] for spec in a.planner]

    def ours(b):
        m = b.get("match", {})
        if m.get("channel") == "a2a" and m.get("peer", {}).get("id") in names:
            return True
        return bool(chat) and m.get("channel") == chat[0] and m.get("accountId") == chat[1]

    peers, env, handout = {}, {}, {}
    bindings = [b for b in cfg.get("bindings", []) if not ours(b)]
    for spec in a.planner:
        name, _, url = spec.partition("=")
        inbound, outbound = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        env[var(name) + "_IN"], env[var(name) + "_OUT"] = inbound, outbound
        peers[name] = {"token": "${%s_IN}" % var(name), "url": url, "outboundToken": "${%s_OUT}" % var(name)}
        bindings.append({"type": "route", "agentId": "elf", "match": {"channel": "a2a", "peer": {"kind": "direct", "id": name}}})
        handout[name] = {"yourTokenToSend": inbound, "tokenYouReceive": outbound}
    add_env(a.profile, env)
    plugin_cfg = {"honoreeDir": str(main_ws), "timezone": a.timezone}
    if a.home:
        lat, lon = (float(x) for x in a.home.split(","))
        plugin_cfg["home"] = {"lat": lat, "lon": lon, "radiusMeters": 150}
    if a.node:
        plugin_cfg["presence"] = {"source": "node", "command": ["openclaw", "--profile", a.profile, "nodes", "location", "get", "--node", a.node, "--json"]}
    channels = {"a2a": {"enabled": True, "exposeAgents": ["elf"], "peers": peers}}
    if chat:
        channel, account, target = chat
        channels[channel] = {"accounts": {account: {"dmPolicy": "allowlist", "allowFrom": [target]}}}
        bindings.append({"type": "route", "agentId": "elf", "match": {"channel": channel, "accountId": account}})
    deny = {n: entries.get(n, {}).get("tools", {}).get("deny", []) for n in ("main", "elf")}
    patch(a.profile, {
        "plugins": {"entries": {"a2a": {"enabled": True}, "accomplice": {"enabled": True, "config": plugin_cfg}}},
        "agents": {"entries": {
            "main": {"tools": {"fs": {"workspaceOnly": True}, "deny": union(deny["main"], MAIN_DENY)}},
            "elf": {"tools": {"fs": {"workspaceOnly": True}, "deny": union(deny["elf"], ELF_DENY)}},
        }},
        "tools": {"agentToAgent": {"enabled": False}, "sessions": {"visibility": "self"}},
        "channels": channels,
        "bindings": bindings,
    })
    out = state_dir(a.profile) / "accomplice-planners.json"
    out.write_text(json.dumps(handout, indent=1))
    out.chmod(0o600)
    print(f"elf ready on profile {a.profile}. Planner tokens: {out} (hand each planner only their own entry).")
    print("Restart the gateway, then run: accomplice.py check --profile", a.profile)


def planner(a):
    name, _, url = a.honoree.partition("=")
    tok = json.loads(pathlib.Path(a.tokens).read_text())
    me = tok[a.as_name] if a.as_name in tok else next(iter(tok.values()))
    add_env(a.profile, {var(name) + "_IN": me["tokenYouReceive"], var(name) + "_OUT": me["yourTokenToSend"]})
    keep = [b for b in config(a.profile).get("bindings", [])
            if not (b.get("match", {}).get("channel") == "a2a" and b.get("match", {}).get("peer", {}).get("id") == name)]
    patch(a.profile, {
        "plugins": {"entries": {"a2a": {"enabled": True}}},
        "channels": {"a2a": {"enabled": True, "peers": {name: {"token": "${%s_IN}" % var(name), "url": url, "outboundToken": "${%s_OUT}" % var(name)}}}},
        "bindings": keep + [{"type": "route", "agentId": "main", "match": {"channel": "a2a", "peer": {"kind": "direct", "id": name}}}],
    })
    ws = pathlib.Path(config(a.profile).get("agents", {}).get("entries", {}).get("main", {}).get("workspace") or state_dir(a.profile) / "workspace")
    dst = ws / "skills" / "plan-a-surprise"
    dst.mkdir(parents=True, exist_ok=True)
    shutil.copy(TEMPLATES / "planner" / "skills" / "plan-a-surprise" / "SKILL.md", dst / "SKILL.md")
    print(f"planner ready on profile {a.profile}: message a2a:{name} to reach the elf. Restart the gateway.")


def check(a):
    c = config(a.profile)
    ents = c.get("agents", {}).get("entries", {})
    main_t, elf_t = ents.get("main", {}).get("tools", {}), ents.get("elf", {}).get("tools", {})
    rules = [
        ("main file tools stay in its workspace", main_t.get("fs", {}).get("workspaceOnly") is True),
        ("main has no shell, session, gateway, UI, phone or message tools", all(x in main_t.get("deny", []) for x in MAIN_DENY)),
        ("elf has no shell, session, gateway, UI, phone or web tools", all(x in elf_t.get("deny", []) for x in ELF_DENY)),
        ("elf file tools stay in its workspace", elf_t.get("fs", {}).get("workspaceOnly") is True),
        ("agent to agent access is off", c.get("tools", {}).get("agentToAgent", {}).get("enabled") is False),
        ("session tools see only their own session", c.get("tools", {}).get("sessions", {}).get("visibility") == "self"),
        ("A2A shows only the elf", c.get("channels", {}).get("a2a", {}).get("exposeAgents") == ["elf"]),
        ("every A2A planner routes to the elf", all(b.get("agentId") == "elf" for b in c.get("bindings", []) if b.get("match", {}).get("channel") == "a2a")),
        ("the Accomplice plugin is on", c.get("plugins", {}).get("entries", {}).get("accomplice", {}).get("enabled") is True),
    ]
    for label, ok in rules:
        print(("PASS " if ok else "FAIL ") + label)
    sys.exit(0 if all(ok for _, ok in rules) else 1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    h = sub.add_parser("honoree")
    h.add_argument("--profile", required=True)
    h.add_argument("--owner", required=True)
    h.add_argument("--timezone", default="UTC")
    h.add_argument("--home", help="LAT,LON of home, for the day-of yes or no")
    h.add_argument("--node", help="paired phone node id, for the day-of check")
    h.add_argument("--elf-chat", help="CHANNEL:ACCOUNT:ID: the elf's own chat account and the owner's id on it, for example telegram:elf:123456789")
    h.add_argument("--planner", action="append", default=[], help="NAME=URL of the planner's /a2a/v1 endpoint")
    p = sub.add_parser("planner")
    p.add_argument("--profile", required=True)
    p.add_argument("--honoree", required=True, help="NAME=URL of the honoree's /a2a/v1 endpoint")
    p.add_argument("--tokens", required=True, help="the planner file the honoree gave you")
    p.add_argument("--as-name", default="", help="your name in that file")
    k = sub.add_parser("check")
    k.add_argument("--profile", required=True)
    a = ap.parse_args()
    {"honoree": honoree, "planner": planner, "check": check}[a.cmd](a)


if __name__ == "__main__":
    main()
