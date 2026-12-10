import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { parseDayCell, parseLinesCsv, parseNotes, parseSenDate, parseSeniorityCsv, rankBidders } from "@/lib/importer";
import { ineligibleReason, meetsQual } from "@/lib/rules";
import { layoutSlots } from "@/lib/schedule";

describe("bid sheet import", () => {
  it("reads day cells, posts and days off", () => {
    expect(parseDayCell("0530-1400 1HBS Control")).toEqual({ start: "0530", end: "1400", area: "1HBS", post: "Control" });
    expect(parseDayCell("2200-0600 3INTL")).toEqual({ start: "2200", end: "0600", area: "3INTL", post: "" });
    expect(parseDayCell("X")).toBeNull();
    expect(parseDayCell("")).toBeNull();
    expect(parseDayCell("5:30 HBS")).toBe("bad");
  });

  it("finds the header under title rows and keeps lines with blank EMP#", () => {
    const csv = [
      "Winter 2026 Bid - T3PT,,,,,,,,,,,,,,",
      "Shift ID,EMP#,Name,SO-SPQ,L-SPQ,START TIME,Sun,Mon,Tue,Wed,Thu,Fri,Sat,Shift Type,hrs",
      "2213,,,,L3,0500,X,0500-0900 3DOM-CEN,0500-0900 3DOM-CEN,0500-0900 3DOM-CEN,0500-0900 3DOM-CEN,0500-0900 3DOM-CEN,X,5x2,20",
      "2214,,,,,1800,1800-0400 3TB,1800-0400 3TB,X,X,X,X,X,2x5,20",
    ].join("\n");
    const r = parseLinesCsv(csv);
    expect(r.errors).toEqual([]);
    expect(r.lines.map((l) => l.lineNo)).toEqual([2213, 2214]);
    expect(r.lines[0].days).toHaveLength(5);
    expect(r.lines[0].qual).toBe("L3");
    expect(r.lines[1].days[0]).toMatchObject({ dow: 0, start: "1800", end: "0400", area: "3TB" });
  });

  it("flags a repeated line number", () => {
    const csv = "Shift ID,Sun,Mon,Tue,Wed,Thu,Fri,Sat,Shift Type,hrs\n1,X,X,0600-1400 1TB,0600-1400 1TB,0600-1400 1TB,0600-1400 1TB,0600-1400 1TB,5x2,40\n1,X,X,X,X,X,X,X,5x2,40\n";
    expect(parseLinesCsv(csv).errors.length).toBeGreaterThan(0);
  });
});

describe("seniority list import", () => {
  it("reads dates like the sheet", () => {
    const now = DateTime.fromISO("2026-12-10") as DateTime<true>;
    expect(parseSenDate("10-Sep-86", now)).toBe("1986-09-10");
    expect(parseSenDate("6-Jan-25", now)).toBe("2025-01-06");
    expect(parseSenDate("2001-02-03", now)).toBe("2001-02-03");
    expect(parseSenDate("nonsense", now)).toBeNull();
  });

  it("reads proxies and HBS restrictions from notes", () => {
    expect(parseNotes("P - 100164")).toEqual({ proxyEmpNo: "100164", restrictions: [] });
    expect(parseNotes("P- 102306")).toEqual({ proxyEmpNo: "102306", restrictions: [] });
    expect(parseNotes("Can Not Bid HBS Line")).toEqual({ proxyEmpNo: null, restrictions: ["HBS"] });
  });

  it("breaks same-date ties by last name A to Z", () => {
    const csv = "Emp#,Name,Qual,Sign/Notes,Bilingual,Sen date\n100002,Zed Adams,L3,,Y,22-Mar-88\n100001,Amy Zhou,HBS,,,22-Mar-88\n100003,Bo Brown,L3,,,9-Jan-87\n";
    const r = parseSeniorityCsv(csv);
    expect(r.errors).toEqual([]);
    expect(rankBidders(r.bidders).map((b) => b.lastName)).toEqual(["Brown", "Adams", "Zhou"]);
    expect(r.bidders[0].bilingual).toBe(true);
  });

  it("rejects a repeated Emp#", () => {
    const csv = "Emp#,Name,Sen date\n100001,A B,1-Jan-90\n100001,C D,1-Jan-91\n";
    expect(parseSeniorityCsv(csv).errors.some((e) => /more than once/.test(e.message))).toBe(true);
  });
});

describe("who may take a line", () => {
  it("needs the line's qualification", () => {
    expect(ineligibleReason({ qual: "HBS", areas: ["1HBS"] }, { quals: ["L3"], restrictions: [] })).toMatch(/HBS/);
    expect(ineligibleReason({ qual: "HBS", areas: ["1HBS"] }, { quals: ["L3", "HBS"], restrictions: [] })).toBeNull();
    expect(ineligibleReason({ qual: null, areas: ["1TB"] }, { quals: [], restrictions: [] })).toBeNull();
  });
  it("accepts any one of the choices and ignores ST (trainers)", () => {
    expect(meetsQual("L3/ST SCTR", ["L3"])).toBe(true);
    expect(meetsQual("L3/ST SCTR", ["SCTR"])).toBe(true); // ST = trainer, bids the same lines
    expect(meetsQual("L3/ST SCTR", ["HBS"])).toBe(false);
    expect(meetsQual("ST", [])).toBe(true);
  });
  it("keeps someone who can't bid HBS off any line with an HBS day", () => {
    expect(ineligibleReason({ qual: null, areas: ["1TB", "1HBS"] }, { quals: [], restrictions: ["HBS"] })).toMatch(/HBS/);
  });
});

describe("slot times", () => {
  const cfg = { timezone: "America/Toronto", slotSeconds: 60, dayStart: "08:00", dayEnd: "18:00", bidDates: ["2026-04-17", "2026-04-18", "2026-04-19"] };
  it("runs 8:00 to 18:00 and carries over to the next bidding day", () => {
    const from = DateTime.fromISO("2026-04-17T08:00", { zone: "America/Toronto" });
    const s = layoutSlots(from, 601, cfg);
    expect(s[0].toFormat("yyyy-MM-dd HH:mm")).toBe("2026-04-17 08:00");
    expect(s[599].toFormat("yyyy-MM-dd HH:mm")).toBe("2026-04-17 17:59");
    expect(s[600].toFormat("yyyy-MM-dd HH:mm")).toBe("2026-04-18 08:00");
  });
  it("keeps going past the last listed date so nobody loses a slot", () => {
    const from = DateTime.fromISO("2026-04-19T17:59", { zone: "America/Toronto" });
    const s = layoutSlots(from, 2, cfg);
    expect(s[1].toFormat("yyyy-MM-dd HH:mm")).toBe("2026-04-20 08:00");
  });
});
