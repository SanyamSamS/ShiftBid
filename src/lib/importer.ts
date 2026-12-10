import Papa from "papaparse";
import { DateTime } from "luxon";

export type Issue = { row: number; message: string };

export type ParsedDay = { dow: number; start: string; end: string; area: string; post: string };
export type ParsedLine = {
  lineNo: number;
  startTime: string;
  pattern: string;
  hours: number;
  qual: string | null;
  days: ParsedDay[];
};

export type ParsedBidder = {
  empNo: string;
  lastName: string;
  firstName: string;
  seniorityDate: string; // ISO date
  quals: string[];
  restrictions: string[];
  bilingual: boolean;
  notes: string;
  proxyEmpNo: string | null;
  email: string | null;
  phone: string | null;
};

const DAY_KEYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

function norm(h: string): string {
  return h.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function readCsv(text: string): { header: string[]; rows: string[][] } {
  const res = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: "greedy" });
  const all = res.data.map((r) => r.map((c) => (c ?? "").toString().trim()));
  // Sheets exported from Google often carry title rows above the header: take the
  // first row that looks like a header.
  const hi = all.findIndex((r) => r.some((c) => /shift id|emp ?#|emp no|line/i.test(c)));
  if (hi < 0) return { header: [], rows: [] };
  return { header: all[hi].map(norm), rows: all.slice(hi + 1) };
}

function col(header: string[], ...names: string[]): number {
  for (const n of names) {
    const i = header.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
}

const CELL = /^(\d{4})\s*-\s*(\d{4})\s*(.*)$/;

export function parseDayCell(raw: string): { start: string; end: string; area: string; post: string } | null | "bad" {
  const v = raw.trim();
  if (v === "" || /^x$/i.test(v) || v === "-" || /^off$/i.test(v)) return null;
  const m = CELL.exec(v);
  if (!m) return "bad";
  const [, start, end, rest] = m;
  if (!validHhmm(start) || !validHhmm(end)) return "bad";
  const parts = rest.trim().split(/\s+/).filter(Boolean);
  return { start, end, area: parts[0] ?? "", post: parts.slice(1).join(" ") };
}

function validHhmm(s: string): boolean {
  const h = Number(s.slice(0, 2));
  const m = Number(s.slice(2));
  return h >= 0 && h <= 24 && m >= 0 && m < 60;
}

function minutes(start: string, end: string): number {
  const a = Number(start.slice(0, 2)) * 60 + Number(start.slice(2));
  let b = Number(end.slice(0, 2)) * 60 + Number(end.slice(2));
  if (b <= a) b += 24 * 60; // ends the next day
  return b - a;
}

export function parseLinesCsv(text: string): { lines: ParsedLine[]; errors: Issue[]; warnings: Issue[] } {
  const { header, rows } = readCsv(text);
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const iId = col(header, "shift id", "line", "line no", "line #");
  if (iId < 0) return { lines: [], errors: [{ row: 0, message: "No 'Shift ID' column found" }], warnings };
  const dayCols: [number, number][] = [];
  header.forEach((h, i) => {
    if (h in DAY_KEYS) dayCols.push([i, DAY_KEYS[h]]);
  });
  if (new Set(dayCols.map(([, d]) => d)).size !== 7) errors.push({ row: 0, message: "Expected Sun to Sat columns" });
  const iStart = col(header, "start time", "start");
  const iType = col(header, "shift type", "pattern", "type");
  const iHrs = col(header, "hrs", "hours", "weekly hours");
  const iQual = col(header, "l spq", "line qual", "qualification");

  const lines: ParsedLine[] = [];
  const seen = new Set<number>();
  rows.forEach((r, idx) => {
    const rowNo = idx + 2;
    const idRaw = r[iId] ?? "";
    if (/shift id/i.test(idRaw)) return; // repeated header on each printed page
    if (!/^\d+$/.test(idRaw)) {
      if (r.some((c) => c)) warnings.push({ row: rowNo, message: `Skipped: '${idRaw}' is not a line number` });
      return;
    }
    const lineNo = Number(idRaw);
    if (seen.has(lineNo)) {
      errors.push({ row: rowNo, message: `Line ${lineNo} appears more than once` });
      return;
    }
    seen.add(lineNo);
    const days: ParsedDay[] = [];
    for (const [ci, dow] of dayCols) {
      const p = parseDayCell(r[ci] ?? "");
      if (p === "bad") errors.push({ row: rowNo, message: `Line ${lineNo}: can't read '${r[ci]}'` });
      else if (p) {
        if (!p.area) warnings.push({ row: rowNo, message: `Line ${lineNo}: no area on ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].at(dow)}` });
        days.push({ dow, ...p });
      }
    }
    const hours = iHrs >= 0 ? Number(r[iHrs]) || 0 : 0;
    const worked = days.reduce((s, d) => s + minutes(d.start, d.end), 0) / 60;
    if (iHrs >= 0 && hours && Math.abs(worked - hours) > 0.01)
      warnings.push({ row: rowNo, message: `Line ${lineNo}: days add up to ${worked} h but hrs says ${hours}` });
    if (days.length === 0) warnings.push({ row: rowNo, message: `Line ${lineNo} has no working days` });
    lines.push({
      lineNo,
      startTime: iStart >= 0 ? r[iStart] ?? "" : "",
      pattern: iType >= 0 ? r[iType] ?? "" : "",
      hours: hours || worked,
      qual: iQual >= 0 && r[iQual] ? r[iQual].toUpperCase() : null,
      days,
    });
  });
  if (lines.length === 0 && errors.length === 0) errors.push({ row: 0, message: "No lines found" });
  return { lines, errors, warnings };
}

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

export function parseSenDate(raw: string, now = DateTime.now()): string | null {
  const v = raw.trim();
  let m = /^(\d{1,2})[-\s/]([A-Za-z]{3,})[-\s/](\d{2}|\d{4})$/.exec(v);
  if (m) {
    const mon = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    if (mon === 0) return null;
    let y = Number(m[3]);
    if (m[3].length === 2) y += y <= now.year % 100 ? 2000 : 1900;
    const d = DateTime.fromObject({ year: y, month: mon, day: Number(m[1]) });
    return d.isValid ? d.toISODate() : null;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (m) {
    const d = DateTime.fromISO(v);
    return d.isValid ? d.toISODate() : null;
  }
  return null;
}

export function splitQuals(raw: string): string[] {
  return raw
    .toUpperCase()
    .split(/[\s/,]+/)
    .map((s) => s.replace(/[^A-Z0-9]/g, ""))
    .filter(Boolean);
}

export function parseNotes(raw: string): { proxyEmpNo: string | null; restrictions: string[] } {
  const proxy = /\bP\s*-?\s*(\d{5,})/i.exec(raw);
  const restrictions = [...raw.matchAll(/can\s*not\s*bid\s+([A-Za-z0-9-]+)\s+line/gi)].map((m) =>
    m[1].toUpperCase().replace(/-/g, ""),
  );
  return { proxyEmpNo: proxy ? proxy[1] : null, restrictions };
}

export function parseSeniorityCsv(text: string): { bidders: ParsedBidder[]; errors: Issue[]; warnings: Issue[] } {
  const { header, rows } = readCsv(text);
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const iEmp = col(header, "emp", "emp no", "employee", "employee no", "employee number");
  if (iEmp < 0) return { bidders: [], errors: [{ row: 0, message: "No 'Emp#' column found" }], warnings };
  const iLast = col(header, "last name", "surname");
  const iFirst = col(header, "first name", "given name");
  const iName = col(header, "name");
  const iQual = col(header, "qual", "qualifications", "so spq");
  const iNotes = col(header, "sign notes", "notes", "sign");
  const iBil = col(header, "bilingual");
  const iSen = col(header, "sen", "sen date", "seniority", "seniority date", "hire date", "date of hire");
  const iEmail = col(header, "email", "e mail");
  const iPhone = col(header, "phone", "mobile", "cell");
  if (iSen < 0) errors.push({ row: 0, message: "No seniority date column ('Sen') found" });
  if (iLast < 0 && iName < 0) errors.push({ row: 0, message: "No name column found" });
  if (iLast < 0 && iName >= 0)
    warnings.push({ row: 0, message: "No 'Last name' column: using the last word of Name as the last name for tie-breaks" });

  const bidders: ParsedBidder[] = [];
  const seen = new Set<string>();
  rows.forEach((r, idx) => {
    const rowNo = idx + 2;
    const emp = (r[iEmp] ?? "").replace(/\s+/g, "");
    if (!/^\d+$/.test(emp)) {
      if (r.some((c) => c) && !/emp/i.test(emp)) warnings.push({ row: rowNo, message: `Skipped: '${r[iEmp]}' is not an Emp#` });
      return;
    }
    if (seen.has(emp)) {
      errors.push({ row: rowNo, message: `Emp# ${emp} appears more than once` });
      return;
    }
    seen.add(emp);
    let lastName = iLast >= 0 ? r[iLast] ?? "" : "";
    let firstName = iFirst >= 0 ? r[iFirst] ?? "" : "";
    if (iLast < 0 && iName >= 0) {
      const parts = (r[iName] ?? "").trim().split(/\s+/);
      lastName = parts.pop() ?? "";
      firstName = parts.join(" ");
    }
    if (!lastName) errors.push({ row: rowNo, message: `Emp# ${emp}: no name` });
    const sen = parseSenDate(r[iSen] ?? "");
    if (!sen) errors.push({ row: rowNo, message: `Emp# ${emp}: can't read seniority date '${r[iSen] ?? ""}'` });
    const notes = iNotes >= 0 ? r[iNotes] ?? "" : "";
    const n = parseNotes(notes);
    bidders.push({
      empNo: emp,
      lastName,
      firstName,
      seniorityDate: sen ?? "1900-01-01",
      quals: iQual >= 0 ? splitQuals(r[iQual] ?? "") : [],
      restrictions: n.restrictions,
      bilingual: iBil >= 0 ? /^(y|yes|oui|o|true|1)$/i.test(r[iBil] ?? "") : false,
      notes,
      proxyEmpNo: n.proxyEmpNo,
      email: iEmail >= 0 && r[iEmail] ? r[iEmail] : null,
      phone: iPhone >= 0 && r[iPhone] ? r[iPhone] : null,
    });
  });
  for (const b of bidders) {
    if (b.proxyEmpNo && !seen.has(b.proxyEmpNo))
      warnings.push({ row: 0, message: `Emp# ${b.empNo}: proxy ${b.proxyEmpNo} is not in this list` });
    if (b.proxyEmpNo === b.empNo) b.proxyEmpNo = null;
  }
  return { bidders, errors, warnings };
}

/** Seniority order: earliest seniority date first; same date by last name A to Z, then first name, then Emp#. */
export function rankBidders<T extends { seniorityDate: string; lastName: string; firstName: string; empNo: string }>(bs: T[]): T[] {
  const cmp = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" });
  return [...bs].sort(
    (a, b) =>
      a.seniorityDate.localeCompare(b.seniorityDate) ||
      cmp(a.lastName, b.lastName) ||
      cmp(a.firstName, b.firstName) ||
      a.empNo.localeCompare(b.empNo, "en", { numeric: true }),
  );
}
