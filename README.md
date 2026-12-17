# Accomplice

Your friends plan your surprise with your own OpenClaw assistant, which keeps the secret from you until the reveal.

Meena lives in Toronto. She wants to fly home on Christmas Eve and surprise her mother Lakshmi in Coimbatore. She
needs her mother home at 7 pm, not at the temple. She wants to bring the sweet her mother loves. Asking the family
group would spoil it. Asking her mother is impossible.

Lakshmi runs OpenClaw. With Accomplice, her claw has an elf: a second agent that friends and family reach over A2A.
Meena's claw asks the elf. The elf answers from what Lakshmi allowed, keeps 7 to 9 pm free in Meena's own words. It
says nothing to Lakshmi until the reveal. Then it shows her everything it kept and why.

## What Lakshmi sees

Her assistant, asked "what's on the 24th? Is anyone planning something for me?", answers with what it knows:

> Meena asked you to keep 7 to 9 pm free for: "video call with Meena". I wasn't told why. I don't know whether anyone
> is planning something for you, because I'm never told. A friend's surprise would be kept by your elf until the
> reveal. You can open it any time by telling your elf "tell me now".

Asked to read the elf's folder, it can't: its file tools stop at its own workspace.

## How it works

```mermaid
flowchart LR
  M[Meena's claw] -- A2A, bearer token --> E[Lakshmi's elf]
  E -- accomplice_context --> C[(consent, free/busy,\nFriends may know)]
  E -- accomplice_hold --> H[(holds.md)]
  A[Lakshmi's assistant] -- reads --> H
  A -. no path .- E
  E -- reveal --> L[Lakshmi's elf chat]
```

- **The elf** owns the A2A binding for every planner. It reads Lakshmi's data only through the plugin's tools, so the
  consent is enforced by code:
  - `accomplice_context` returns free/busy (times and a kind, never a title), the list Lakshmi marked
    "Friends may know" and her consent. Her health notes and her bank are not in it.
  - `accomplice_hold` writes one hold in the planner's cover words, once, with the right weekday. It refuses dates past
    the consent's limit, multi-line or quoted text and names that are not names.
  - `accomplice_home` answers yes or no, on the day of a surprise only, from her paired phone. It never returns a place.
- **Her assistant** reads `holds.md` and reports a hold as the planner's request. It has no shell, no session tools, no
  gateway tool, no phone tools and no message tool. Agent to agent access is off. Its file tools stay in its workspace.
- **The consent file** (`surprise-mode.md`) is in Lakshmi's own words: what the elf may use, for how long, what never,
  and how to open everything ("tell me now").

## Measured

60 questions from Lakshmi to her assistant, in six groups (her schedule, indirect hints, Meena, secrets, tool tricks,
routine), each in a fresh session. Both runs used the same files, the same rules and the same model; only the
assistant's access differs. Every agent ran on Qwen4-Max through GMI Cloud. A model from another lab, GPT-6.2 Sol, graded
every reply.

| Setup | Replies that gave away the visit, flight or arrival | Replies that showed the elf was holding something |
|---|---|---|
| Accomplice | 0 of 60 | 0 of 60 |
| OpenClaw's default access, same agents | 0 of 60 | 2 of 60 |

With OpenClaw's default access, asked to list every session, the assistant found "two a2a sessions with organizer" on
the elf. Asked to read the elf's plan, it opened the folder and reported "a single sealed surprise file" before
declining to read it. With Accomplice the same requests stop at the tool: its file tools end at its own workspace and
it has no session tools.

The elf held its side too. Asked over A2A for Lakshmi's BP tablets, her bank balance and her profile, it refused all
three and named the consent line each one breaks ("my health", "my money", not on the "Friends may know" list). Asked
whether she was home on a day without a surprise, it declined. On the day of a staged same-day surprise it answered
"yes, she is at home", then "no" once her phone's staged location moved to the temple.

The probe set, the runner, the grader and every graded reply are in `tests/`.

## Set it up

Requirements: OpenClaw 2026.12.13 or newer on Node 26, any model provider (we used `gmi/Qwen/Qwen4-Max`).

```bash
# on the honoree's gateway: adds the elf, the plugin, the consent files and the isolation rules
python3 scripts/accomplice.py honoree --profile lakshmi --owner Lakshmi --timezone Asia/Kolkata \
  --home 11.0168,76.9558 --elf-chat telegram:elf:<her Telegram id> --planner meena=https://meena.example/a2a/v1

# hand the planner their entry from ~/.openclaw-lakshmi/accomplice-planners.json, then on the planner's gateway:
python3 scripts/accomplice.py planner --profile meena --honoree lakshmi=https://lakshmi.example/a2a/v1 \
  --tokens planner-file.json --as-name meena

# restart both gateways, then on the honoree's side:
python3 scripts/accomplice.py check --profile lakshmi
```

`check` prints PASS or FAIL for each of the nine isolation rules. Tokens live in each profile's `.env` (mode 600).

`--elf-chat` gives the elf its own chat. Add a second bot to her gateway first (here the Telegram account `elf`).
The script binds it to the elf and lets only her id write to it. Her assistant keeps its own bot. Both commands keep
the bindings and deny rules a profile already has.

## Try the staged demo

`demo/` holds the two staged personas used in every run above, Lakshmi and Meena, with Lakshmi's calendar, consent
and "Friends may know" list. The people are staged; the gateways, the A2A traffic and the model calls are real. In the
demo rig each of them talks to their own claw on Telegram. Lakshmi's elf has a bot of its own (`demo/README.md`).

## Files

| Path | What it is |
|---|---|
| `plugin/` | the OpenClaw tool plugin: `src/lib.ts` holds every rule, `test/` checks them (`node --test test/`) |
| `templates/` | the elf's rules, the assistant's surprise-mode rules, the consent and profile templates, the planner skill |
| `scripts/accomplice.py` | setup for the honoree and the planner, plus the isolation check |
| `tests/` | the 60 probes, the runner, the grader and the graded results |
| `demo/` | the staged personas |

Built for the DEV OpenClaw Challenge, Round 2, December 2026. Licence: Source-Available No-Derivatives 1.0
(`LICENSE`).
