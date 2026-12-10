import Papa from "papaparse";
import type { Db } from "./db";
import { auditEntries, bidLines, bidders } from "./views";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The bid sheet in the same columns as today's spreadsheet, with EMP# and Name filled in. */
export async function bidSheetCsv(db: Db, bidId: string): Promise<string> {
  const [lines, people] = await Promise.all([bidLines(db, bidId), bidders(db, bidId, true)]);
  const byRank = new Map(people.map((p) => [p.rank, p]));
  return Papa.unparse({
    fields: ["Shift ID", "EMP#", "Name", "SO-SPQ", "L-SPQ", "START TIME", ...DAYS, "Shift Type", "hrs", "How"],
    data: lines.map((l) => {
      const p = l.holder ? byRank.get(l.holder.rank) : undefined;
      const cells = DAYS.map((_, dow) => {
        const d = l.days.find((x) => x.dow === dow);
        return d ? `${d.start}-${d.end} ${d.area}${d.post ? " " + d.post : ""}` : "X";
      });
      return [l.lineNo, p?.empNo ?? "", p?.name ?? "", p?.quals?.join(" ") ?? "", l.qual ?? "", l.startTime, ...cells, l.pattern, l.hours, l.holder?.method ?? ""];
    }),
  });
}

export async function seniorityCsv(db: Db, bidId: string, timezone: string): Promise<string> {
  const people = await bidders(db, bidId, true);
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, dateStyle: "short", timeStyle: "short", hour12: false });
  return Papa.unparse({
    fields: ["Rank", "Emp#", "Name", "LINE #", "Qual", "Notes", "Bilingual", "Sen date", "Slot", "How"],
    data: people.map((p) => [
      p.rank, p.empNo, p.name, p.lineNo ?? "", p.quals?.join(" "), p.notes, p.bilingual ? "Y" : "", p.seniorityDate,
      p.slotStart ? fmt.format(new Date(p.slotStart)) : "", p.method ?? "",
    ]),
  });
}

export async function auditCsv(db: Db, bidId: string): Promise<string> {
  const rows = (await auditEntries(db, bidId, 1_000_000)).reverse();
  return Papa.unparse({
    fields: ["Seq", "Time (UTC)", "Action", "By Emp#", "By", "Role", "Reason", "Detail", "Hash"],
    data: rows.map((r) => [r.seq, r.at, r.action, r.actor?.empNo ?? "", r.actor?.name ?? "system", r.actor?.role ?? "", r.reason ?? "", JSON.stringify(r.detail), r.hash]),
  });
}

/** Activation codes for people who haven't signed in yet, for the admin to hand out. */
export async function activationCsv(db: Db, bidId: string): Promise<string> {
  const r = await db.query(
    `select distinct u.emp_no, u.first_name, u.last_name, u.email, u.phone, u.activation_code
       from users u where u.activation_code is not null and u.id in (
         select user_id from bidders where bid_id = $1 union select proxy_user_id from bidders where bid_id = $1 and proxy_user_id is not null)
      order by u.emp_no`,
    [bidId],
  );
  return Papa.unparse({
    fields: ["Emp#", "First name", "Last name", "Email", "Phone", "Activation code"],
    data: r.rows.map((x) => [x.emp_no, x.first_name, x.last_name, x.email ?? "", x.phone ?? "", x.activation_code]),
  });
}
