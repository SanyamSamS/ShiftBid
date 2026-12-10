import { randomUUID } from "node:crypto";
import { pool, tx } from "@/lib/db";
import { publishBid, startBid, updateSettings } from "@/lib/engine";
import { parseLinesCsv, parseSeniorityCsv } from "@/lib/importer";
import { saveLines, saveSeniority } from "@/lib/importdb";

/** A fresh workplace with an admin and a published, active bid built from CSV text. */
export async function makeBid(linesCsv: string, senCsv: string, opts: { start?: boolean } = {}) {
  const code = `T${randomUUID().slice(0, 8)}`;
  const e = (await pool().query("insert into employers (code, name) values ($1, 'Test') returning id", [code])).rows[0].id as string;
  const admin = (await pool().query("insert into users (employer_id, emp_no, last_name, role) values ($1, '900001', 'Admin', 'admin') returning id", [e])).rows[0].id as string;
  const bidId = (await pool().query("insert into bids (employer_id, name, group_code) values ($1, 'Test', 'T1') returning id", [e])).rows[0].id as string;
  const pl = parseLinesCsv(linesCsv);
  const ps = parseSeniorityCsv(senCsv);
  if (pl.errors.length || ps.errors.length) throw new Error(JSON.stringify([pl.errors, ps.errors]));
  await tx((c) => saveLines(c, { bidId, employerId: e, actor: admin, lines: pl.lines, fileText: linesCsv }));
  await tx((c) => saveSeniority(c, { bidId, employerId: e, actor: admin, bidders: ps.bidders, fileText: senCsv }));
  await tx((c) => updateSettings(c, bidId, admin, e, { firstSlotAt: new Date(Date.now() + 3600_000).toISOString(), slotSeconds: 60, dayStart: "00:00", dayEnd: "23:59" }));
  await tx((c) => publishBid(c, bidId, admin, e));
  if (opts.start !== false) await tx((c) => startBid(c, bidId, admin, e));
  return { employerId: e, admin, bidId };
}

/** Puts slot N (rank order) at now + offsets[N] seconds. */
export async function setSlots(bidId: string, offsets: number[]) {
  await pool().query(
    `update bidders b set slot_start = clock_timestamp() + make_interval(secs => v.o)
       from unnest($2::int[], $3::float8[]) as v(rank, o) where b.bid_id = $1 and b.rank = v.rank`,
    [bidId, offsets.map((_, i) => i + 1), offsets],
  );
}

export async function bidder(bidId: string, rank: number) {
  return (await pool().query("select b.id, b.user_id from bidders b where b.bid_id = $1 and b.rank = $2", [bidId, rank])).rows[0] as { id: string; user_id: string };
}

export async function line(bidId: string, no: number) {
  return (await pool().query("select id from lines where bid_id = $1 and line_no = $2", [bidId, no])).rows[0].id as string;
}

export const LINES = [
  "Shift ID,L-SPQ,START TIME,Sun,Mon,Tue,Wed,Thu,Fri,Sat,Shift Type,hrs",
  "1,,0600,X,X,0600-1400 1TB,0600-1400 1TB,0600-1400 1TB,0600-1400 1TB,0600-1400 1TB,5x2,40",
  "2,HBS,0530,0530-1330 1HBS Control,0530-1330 1HBS,X,X,0530-1330 1HBS,0530-1330 1HBS,0530-1330 1HBS,5x2,40",
  "3,,1400,1400-2200 1INTL Recon,1400-2200 1INTL,1400-2200 1INTL,X,X,1400-2200 1INTL,1400-2200 1INTL,5x2,40",
  "4,,2200,2200-0600 1TB,X,X,2200-0600 1TB,2200-0600 1TB,2200-0600 1TB,2200-0600 1TB,5x2,40",
  "5,L3,0700,0700-1700 1DL3,0700-1700 1DL3,0700-1700 1DL3,0700-1700 1DL3,X,X,X,4x3,40",
].join("\n");

export function people(n: number, extra: Record<number, string> = {}) {
  const rows = ["Emp#,Name,Qual,Sign/Notes,Sen date"];
  for (let i = 1; i <= n; i++) rows.push(`${100000 + i},Person${i} Last${String(i).padStart(3, "0")},L3 HBS,${extra[i] ?? ""},${new Date(Date.UTC(1980, 0, 1) + i * 86400000).toISOString().slice(0, 10)}`);
  return rows.join("\n");
}
