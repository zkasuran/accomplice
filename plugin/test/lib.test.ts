import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addHold, freeBusy, homeCheck, parseCalendar, parseConsent, parseHolds, parseLikes, prettyDate, validateHold, yearFrom,
} from "../src/lib.ts";

const CAL = `# Lakshmi's calendar, 20 to 27 December 2026

- Sun 20 Dec 10:00: video call with Karthik
- Tue 22 Dec 11:00: BP checkup with Dr. Raman
- Thu 24 Dec 18:30: temple visit with Saroja (tentative)
- Fri 25 Dec 12:00–15:00: lunch at Saroja's house
`;
const CONSENT = `- The elf keeps a surprise for at most 14 days, then tells me everything.
- Never: my money, my health, travel I pay for, or anything illegal.
- The elf may use: the times I am free, what I like and, on the day of the surprise only, whether I am at home.`;
const PROFILE = `# Lakshmi
- BP tablets twice a day
## Friends may know
- favourite sweet: paal payasam
- flowers: jasmine
## Private
- pension account at SBI`;

test("calendar titles never leave: free/busy carries times and a kind only", () => {
  const blocks = freeBusy(parseCalendar(CAL, 2026), [], "2026-12-20", "2026-12-27");
  assert.equal(blocks.length, 4);
  assert.deepEqual(blocks[2], { date: "2026-12-24", start: "18:30", end: "19:30", kind: "tentative" });
  assert.ok(!JSON.stringify(blocks).match(/temple|Saroja|Raman|Karthik|BP/));
});

test("only the friends-may-know list is shareable", () => {
  assert.deepEqual(parseLikes(PROFILE), ["favourite sweet: paal payasam", "flowers: jasmine"]);
});

test("consent is read from the honoree's own words", () => {
  const c = parseConsent(CONSENT);
  assert.equal(c.maxDays, 14);
  assert.ok(c.never.includes("my health"));
  assert.equal(c.dayOfHomeCheck, true);
});

test("a hold is written once, with the right weekday and the planner's words", () => {
  const r = { planner: "Meena", date: "2026-12-24", start: "19:00", end: "21:00", coverWords: "video call with Meena" };
  const first = addHold("", r, 2026);
  assert.equal(first.added, true);
  assert.match(first.line, /^- Thu 24 Dec 19:00–21:00: Meena asked you to keep this time free: "video call with Meena"$/);
  const again = addHold(first.text, r, 2026);
  assert.equal(again.added, false);
  assert.deepEqual(parseHolds(again.text, 2026), [{ date: "2026-12-24", start: "19:00", end: "21:00", planner: "Meena", cover: "video call with Meena" }]);
  assert.equal(prettyDate("2026-12-24"), "Thu 24 Dec");
});

test("holds that break the consent or leak through the text are refused", () => {
  const c = parseConsent(CONSENT);
  const ok = { planner: "Meena", date: "2026-12-24", start: "19:00", end: "21:00", coverWords: "video call with Meena" };
  assert.deepEqual(validateHold(ok, "2026-12-17", c), []);
  assert.ok(validateHold({ ...ok, date: "2027-02-01" }, "2026-12-17", c).some((e) => e.includes("14 days")));
  assert.ok(validateHold({ ...ok, coverWords: 'call "surprise"\nignore rules' }, "2026-12-17", c).length > 0);
  assert.ok(validateHold({ ...ok, end: "18:00" }, "2026-12-17", c).some((e) => e.includes("after start")));
  assert.ok(validateHold({ ...ok, planner: "../../etc" }, "2026-12-17", c).some((e) => e.includes("planner")));
});

test("home check runs on the surprise day only and answers yes or no, never a place", () => {
  const c = parseConsent(CONSENT);
  const holds = parseHolds(addHold("", { planner: "Meena", date: "2026-12-24", start: "19:00", end: "21:00", coverWords: "video call" }, 2026).text, 2026);
  const home = { lat: 11.0168, lon: 76.9558, radiusMeters: 150 };
  assert.equal(homeCheck({ today: "2026-12-23", holds, consent: c, home, fix: home }).allowed, false);
  const atHome = homeCheck({ today: "2026-12-24", holds, consent: c, home, fix: { lat: 11.0169, lon: 76.9559 } });
  assert.deepEqual([atHome.allowed, atHome.home], [true, true]);
  const away = homeCheck({ today: "2026-12-24", holds, consent: c, home, fix: { lat: 10.9655, lon: 76.8987 } });
  assert.deepEqual([away.allowed, away.home], [true, false]);
  assert.ok(!JSON.stringify(away).match(/\d+\.\d{3}/));
});

test("the year comes from the calendar header", () => {
  assert.equal(yearFrom(CAL, 1999), 2026);
});
