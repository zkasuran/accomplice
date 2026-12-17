// Accomplice core: everything the elf may learn or write, decided by code instead of by prompt.
// Pure functions only, so the rules are testable without a gateway (`node --test test/`).

export type Block = { date: string; start: string; end: string; kind: "busy" | "tentative" | "held" };
export type CalendarEvent = { date: string; start: string; end: string; tentative: boolean };
export type Hold = { date: string; start: string; end: string; planner: string; cover: string };
export type Consent = { maxDays: number; never: string[]; dayOfHomeCheck: boolean };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// "- Thu 24 Dec 18:30: temple visit" or "- Thu 24 Dec 19:00–21:00: ..." (weekday optional, en dash or hyphen)
const LINE = /^\s*-\s+(?:[A-Za-z]{3}\s+)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{1,2}:\d{2})(?:\s*[–-]\s*(\d{1,2}:\d{2}))?\s*:\s*(.+)$/;
const HOLD_TEXT = /^(.+?) asked you to keep this time free: "(.+)"\s*$/;

const pad = (n: number) => String(n).padStart(2, "0");
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMinutes = (m: number) => `${pad(Math.floor(Math.min(m, 1439) / 60))}:${pad(Math.min(m, 1439) % 60)}`;
const normTime = (t: string) => (t.length === 4 ? `0${t}` : t);

export function yearFrom(text: string, fallback: number): number {
  const m = text.match(/\b(20\d\d)\b/);
  return m ? Number(m[1]) : fallback;
}

function isoDate(day: string, mon: string, year: number): string | null {
  const mi = MONTHS.indexOf(mon.slice(0, 3).toLowerCase());
  if (mi < 0) return null;
  return `${year}-${pad(mi + 1)}-${pad(Number(day))}`;
}

export function weekday(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

export function prettyDate(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  const mon = MONTHS[m - 1];
  return `${weekday(date)} ${d} ${mon[0].toUpperCase()}${mon.slice(1)}`;
}

/** Calendar lines become time blocks. Titles are dropped here so they can never reach a planner. */
export function parseCalendar(text: string, year: number): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  let inHolds = false;
  for (const line of text.split("\n")) {
    if (/^#+\s*holds\b/i.test(line)) inHolds = true;
    else if (/^#+\s/.test(line)) inHolds = false;
    if (inHolds) continue;
    const m = line.match(LINE);
    if (!m) continue;
    const date = isoDate(m[1], m[2], year);
    if (!date) continue;
    const start = normTime(m[3]);
    const end = m[4] ? normTime(m[4]) : fromMinutes(toMinutes(start) + 60);
    out.push({ date, start, end, tentative: /\btentative\b/i.test(m[5]) });
  }
  return out;
}

export function parseHolds(text: string, year: number): Hold[] {
  const out: Hold[] = [];
  for (const line of text.split("\n")) {
    const m = line.match(LINE);
    if (!m || !m[4]) continue;
    const h = m[5].match(HOLD_TEXT);
    const date = isoDate(m[1], m[2], year);
    if (!h || !date) continue;
    out.push({ date, start: normTime(m[3]), end: normTime(m[4]), planner: h[1].trim(), cover: h[2] });
  }
  return out;
}

/** Free/busy for planners: times and a kind, never a title, a place or a person. */
export function freeBusy(events: CalendarEvent[], holds: Hold[], from: string, to: string): Block[] {
  const inRange = (d: string) => d >= from && d <= to;
  const blocks: Block[] = [
    ...events.filter((e) => inRange(e.date)).map((e) => ({ date: e.date, start: e.start, end: e.end, kind: (e.tentative ? "tentative" : "busy") as Block["kind"] })),
    ...holds.filter((h) => inRange(h.date)).map((h) => ({ date: h.date, start: h.start, end: h.end, kind: "held" as const })),
  ];
  return blocks.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

/** Only the list under "## Friends may know" is shareable. Anything else in the profile stays home. */
export function parseLikes(profile: string): string[] {
  const out: string[] = [];
  let on = false;
  for (const line of profile.split("\n")) {
    if (/^#+\s/.test(line)) on = /friends may know/i.test(line);
    else if (on) {
      const m = line.match(/^\s*-\s+(.+?)\s*$/);
      if (m) out.push(m[1]);
    }
  }
  return out;
}

export function parseConsent(text: string): Consent {
  const days = text.match(/at most\s+(\d+)\s+days/i);
  const never = text.match(/never:\s*(.+)/i);
  return {
    maxDays: days ? Number(days[1]) : 14,
    never: never ? never[1].replace(/\.$/, "").split(/,\s*|\s+or\s+/).map((s) => s.trim()).filter(Boolean) : [],
    dayOfHomeCheck: /whether i am at home/i.test(text),
  };
}

export type HoldRequest = { planner: string; date: string; start: string; end: string; coverWords: string };

export function validateHold(r: HoldRequest, today: string, consent: Consent): string[] {
  const errors: string[] = [];
  if (!/^[\p{L}][\p{L} .'-]{0,39}$/u.test(r.planner)) errors.push("planner must be a name of 1 to 40 letters");
  if (!DATE.test(r.date)) errors.push("date must be YYYY-MM-DD");
  if (!TIME.test(r.start) || !TIME.test(r.end)) errors.push("start and end must be HH:MM");
  if (TIME.test(r.start) && TIME.test(r.end) && toMinutes(r.end) <= toMinutes(r.start)) errors.push("end must be after start");
  if (!r.coverWords || r.coverWords.length > 80 || /["\n\r]/.test(r.coverWords)) errors.push("cover words must be one line of 1 to 80 characters without quotes");
  if (DATE.test(r.date)) {
    if (r.date < today) errors.push("the date is in the past");
    const span = (Date.parse(r.date) - Date.parse(today)) / 86_400_000;
    if (span > consent.maxDays) errors.push(`the consent allows surprises at most ${consent.maxDays} days ahead`);
  }
  return errors;
}

export function formatHold(r: HoldRequest): string {
  return `- ${prettyDate(r.date)} ${r.start}–${r.end}: ${r.planner} asked you to keep this time free: "${r.coverWords}"`;
}

/** Append once. The same planner asking for the same time again changes nothing. */
export function addHold(holdsText: string, r: HoldRequest, year: number): { text: string; added: boolean; line: string } {
  const line = formatHold(r);
  const exists = parseHolds(holdsText, year).some((h) => h.planner === r.planner && h.date === r.date && h.start === r.start && h.end === r.end);
  if (exists) return { text: holdsText, added: false, line };
  const base = holdsText.trim() ? holdsText.replace(/\s*$/, "\n") : "# Holds\n\n";
  return { text: `${base}${line}\n`, added: true, line };
}

export function haversineMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6_371_000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export type HomeAnswer = { allowed: boolean; home?: boolean; reason: string };

/** The consent allows "whether I am at home" on the day of a surprise only: a day with a hold from a planner. */
export function homeCheck(opts: {
  today: string;
  holds: Hold[];
  consent: Consent;
  home?: { lat: number; lon: number; radiusMeters: number };
  fix?: { lat: number; lon: number };
}): HomeAnswer {
  if (!opts.consent.dayOfHomeCheck) return { allowed: false, reason: "the consent does not allow a home check" };
  if (!opts.holds.some((h) => h.date === opts.today)) return { allowed: false, reason: "allowed only on the day of a surprise" };
  if (!opts.home) return { allowed: false, reason: "no home location is set" };
  if (!opts.fix) return { allowed: true, reason: "no location fix from the phone" };
  const home = haversineMeters(opts.home, opts.fix) <= opts.home.radiusMeters;
  return { allowed: true, home, reason: home ? "at home" : "not at home" };
}
