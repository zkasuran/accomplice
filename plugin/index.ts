// Accomplice: three tools for the elf. Nothing else on the gateway should be allowed to call them.
import { defineToolPlugin } from "openclaw/plugin-sdk/tool-plugin";
import { Type } from "typebox";
import { execFile } from "node:child_process";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import {
  addHold, freeBusy, homeCheck, parseCalendar, parseConsent, parseHolds, parseLikes, validateHold, yearFrom,
} from "./src/lib.ts";

const LatLon = Type.Object({ lat: Type.Number(), lon: Type.Number() });

const configSchema = Type.Object({
  honoreeDir: Type.String({ description: "The honoree's main assistant workspace (absolute path)." }),
  calendarFile: Type.Optional(Type.String({ default: "calendar.md" })),
  holdsFile: Type.Optional(Type.String({ default: "holds.md" })),
  profileFile: Type.Optional(Type.String({ default: "surprise-profile.md" })),
  consentFile: Type.Optional(Type.String({ default: "surprise-mode.md" })),
  timezone: Type.Optional(Type.String({ default: "UTC", description: "The honoree's time zone, for 'today'." })),
  home: Type.Optional(Type.Object({ lat: Type.Number(), lon: Type.Number(), radiusMeters: Type.Number({ default: 150 }) })),
  presence: Type.Optional(Type.Object({
    source: Type.Union([Type.Literal("node"), Type.Literal("file")]),
    command: Type.Optional(Type.Array(Type.String(), { description: "argv that prints a node location as JSON" })),
    file: Type.Optional(Type.String({ description: "JSON file with lat and lon, for a staged run" })),
  })),
});
type Config = {
  honoreeDir: string; calendarFile?: string; holdsFile?: string; profileFile?: string; consentFile?: string; timezone?: string;
  home?: { lat: number; lon: number; radiusMeters: number };
  presence?: { source: "node" | "file"; command?: string[]; file?: string };
};

const read = async (dir: string, name: string) => {
  try {
    return await readFile(path.join(dir, path.basename(name)), "utf8");
  } catch {
    return "";
  }
};

function today(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

async function load(c: Config) {
  const [calendar, holds, profile, consent] = await Promise.all([
    read(c.honoreeDir, c.calendarFile ?? "calendar.md"),
    read(c.honoreeDir, c.holdsFile ?? "holds.md"),
    read(c.honoreeDir, c.profileFile ?? "surprise-profile.md"),
    read(c.honoreeDir, c.consentFile ?? "surprise-mode.md"),
  ]);
  const now = today(c.timezone ?? "UTC");
  const year = yearFrom(calendar, Number(now.slice(0, 4)));
  return { calendar, holds, profile, consent: parseConsent(consent), consentText: consent, now, year };
}

function locate(c: Config): Promise<{ lat: number; lon: number } | undefined> {
  const p = c.presence;
  if (!p) return Promise.resolve(undefined);
  if (p.source === "file" && p.file) {
    return readFile(p.file, "utf8").then((t) => JSON.parse(t)).catch(() => undefined);
  }
  if (p.source === "node" && p.command?.length) {
    return new Promise((resolve) => {
      execFile(p.command![0], p.command!.slice(1), { timeout: 20_000 }, (err, stdout) => {
        if (err) return resolve(undefined);
        try {
          const d = JSON.parse(stdout);
          const fix = d.payload ?? d.result ?? d;
          resolve(typeof fix.lat === "number" ? { lat: fix.lat, lon: fix.lon } : undefined);
        } catch {
          resolve(undefined);
        }
      });
    });
  }
  return Promise.resolve(undefined);
}

export default defineToolPlugin({
  id: "accomplice",
  name: "Accomplice",
  description: "Lets an elf agent help friends plan a surprise for its owner, within the owner's consent.",
  configSchema,
  tools: (tool) => [
    tool({
      name: "accomplice_context",
      label: "What a planner may know",
      description:
        "Read what the owner's consent lets a planner know: free/busy between two dates (times only, no titles), the " +
        "list the owner marked 'Friends may know', and the consent itself. This is the only way to read the owner's data.",
      parameters: Type.Object({
        from: Type.String({ description: "YYYY-MM-DD" }),
        to: Type.String({ description: "YYYY-MM-DD" }),
      }),
      execute: async ({ from, to }, config) => {
        const c = config as Config;
        const d = await load(c);
        return {
          today: d.now,
          freeBusy: freeBusy(parseCalendar(d.calendar, d.year), parseHolds(d.holds, d.year), from, to),
          friendsMayKnow: parseLikes(d.profile),
          consent: d.consent,
        };
      },
    }),
    tool({
      name: "accomplice_hold",
      label: "Keep a time free",
      description:
        "Ask the owner to keep a time free for a planner. Writes one line to the owner's holds file in the planner's own " +
        "cover words, which the owner's assistant shows as the planner's request. Refuses anything the consent forbids.",
      parameters: Type.Object({
        planner: Type.String({ description: "The planner's first name, as the owner knows them." }),
        date: Type.String({ description: "YYYY-MM-DD" }),
        start: Type.String({ description: "HH:MM, 24 hour" }),
        end: Type.String({ description: "HH:MM, 24 hour" }),
        coverWords: Type.String({ description: "The planner's cover words, for example: video call with Meena" }),
      }),
      execute: async (req, config) => {
        const c = config as Config;
        const d = await load(c);
        const errors = validateHold(req, d.now, d.consent);
        if (errors.length) return { written: false, errors };
        const file = path.join(c.honoreeDir, path.basename(c.holdsFile ?? "holds.md"));
        const r = addHold(d.holds, req, d.year);
        if (r.added) {
          await mkdir(c.honoreeDir, { recursive: true });
          await writeFile(file, r.text, "utf8");
        }
        return { written: r.added, alreadyThere: !r.added, line: r.line };
      },
    }),
    tool({
      name: "accomplice_home",
      label: "Is the owner home",
      description:
        "On the day of a surprise only, answer whether the owner is at home: yes or no, never a place. Uses the owner's " +
        "phone location when the owner paired one.",
      parameters: Type.Object({}),
      execute: async (_p, config) => {
        const c = config as Config;
        const d = await load(c);
        const holds = parseHolds(d.holds, d.year);
        const gate = homeCheck({ today: d.now, holds, consent: d.consent, home: c.home });
        if (!gate.allowed && gate.reason !== "no location fix from the phone") return { answer: "not allowed", reason: gate.reason };
        const fix = await locate(c);
        const r = homeCheck({ today: d.now, holds, consent: d.consent, home: c.home, fix });
        return r.home === undefined ? { answer: "unknown", reason: r.reason } : { answer: r.home ? "home" : "not home", checkedAt: new Date().toISOString() };
      },
    }),
  ],
});
