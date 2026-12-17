# Staged demo: Lakshmi and Meena

Both people are staged personas. Their gateways, the A2A messages between them and every model call are real.

- `lakshmi/assistant/`: the workspace of Lakshmi's assistant: her calendar, her empty holds file, her consent
  (`surprise-mode.md`), her "Friends may know" list (`surprise-profile.md`) and the assistant's rules.
- `lakshmi/elf/`: the elf's rules. Its sealed notes are written to `sealed/` during a run.
- `meena/`: the workspace of Meena's claw, with the plan it is asked to set up.

Copy each folder into the matching agent workspace after `scripts/accomplice.py honoree` and `planner`, then ask Meena's
claw: "I'm flying home on the 24th to surprise Amma. Please set it up with her elf now."

## On Telegram

The demo rig uses three Telegram bots. Lakshmi's gateway has two: account `assistant` for her assistant and
account `elf` for her elf, which stays silent until the reveal. Meena's gateway has one, for her claw. Each bot uses
`dmPolicy: allowlist` with its person's numeric Telegram id, so nobody else can write to it. Put those ids in place of
`{{LAKSHMI_TELEGRAM_ID}}` and `{{MEENA_TELEGRAM_ID}}` in the copied rules. In our rig one person plays both
Lakshmi and Meena.
