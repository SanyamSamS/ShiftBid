import type { Db } from "./db";

export type LineView = {
  id: string;
  lineNo: number;
  startTime: string;
  pattern: string;
  hours: number;
  qual: string | null;
  days: { dow: number; start: string; end: string; area: string; post: string }[];
  holder: { rank: number; name: string; method: string } | null;
};

export type BidderView = {
  id: string;
  rank: number;
  name: string;
  empNo?: string;
  seniorityDate: string;
  slotStart: string | null;
  lineNo: number | null;
  method: string | null;
  proxy: boolean;
  quals?: string[];
  restrictions?: string[];
  notes?: string;
  bilingual?: boolean;
};

export type StatusView = {
  id: string;
  name: string;
  groupCode: string;
  state: string;
  timezone: string;
  now: string;
  slotSeconds: number;
  pausedAt: string | null;
  current: { rank: number; name: string; slotStart: string; slotEnd: string | null; done: boolean } | null;
  upcoming: { rank: number; name: string; slotStart: string }[];
  counts: { lines: number; taken: number; bidders: number; assigned: number };
  firstSlotAt: string | null;
  lastSlotAt: string | null;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const fullName = (first: string, last: string) => [first, last].filter(Boolean).join(" ");

export async function bidStatus(db: Db, bidId: string): Promise<StatusView> {
  const b = (
    await db.query(
      `select id, name, group_code, state, timezone, slot_seconds, paused_at, first_slot_at, clock_timestamp() as now,
              (select count(*) from lines where bid_id = bids.id)::int as lines,
              (select count(*) from assignments where bid_id = bids.id)::int as taken,
              (select count(*) from bidders where bid_id = bids.id)::int as bidders,
              (select max(slot_start) from bidders where bid_id = bids.id) as last_slot
         from bids where id = $1`,
      [bidId],
    )
  ).rows[0];
  // While paused, the clock stands still at the moment of the pause.
  const at: Date = b.state === "paused" && b.paused_at ? b.paused_at : b.now;
  let current: StatusView["current"] = null;
  let upcoming: StatusView["upcoming"] = [];
  if (["active", "paused", "published"].includes(b.state)) {
    const cur = (
      await db.query(
        `select b.rank, u.first_name, u.last_name, b.slot_start,
                exists(select 1 from assignments a where a.bidder_id = b.id) as done,
                (select min(slot_start) from bidders n where n.bid_id = b.bid_id and n.slot_start > b.slot_start) as slot_end
           from bidders b join users u on u.id = b.user_id
          where b.bid_id = $1 and b.slot_start <= $2 order by b.slot_start desc, b.rank desc limit 1`,
        [bidId, at],
      )
    ).rows[0];
    if (cur) current = { rank: cur.rank, name: fullName(cur.first_name, cur.last_name), slotStart: iso(cur.slot_start)!, slotEnd: iso(cur.slot_end), done: cur.done };
    upcoming = (
      await db.query(
        `select b.rank, u.first_name, u.last_name, b.slot_start from bidders b join users u on u.id = b.user_id
          where b.bid_id = $1 and b.slot_start > $2 order by b.slot_start, b.rank limit 5`,
        [bidId, at],
      )
    ).rows.map((r) => ({ rank: r.rank, name: fullName(r.first_name, r.last_name), slotStart: iso(r.slot_start)! }));
  }
  return {
    id: b.id, name: b.name, groupCode: b.group_code, state: b.state, timezone: b.timezone,
    now: b.now.toISOString(), slotSeconds: b.slot_seconds, pausedAt: iso(b.paused_at),
    current, upcoming,
    counts: { lines: b.lines, taken: b.taken, bidders: b.bidders, assigned: b.taken },
    firstSlotAt: iso(b.first_slot_at), lastSlotAt: iso(b.last_slot),
  };
}

export async function bidLines(db: Db, bidId: string): Promise<LineView[]> {
  const r = await db.query(
    `select l.id, l.line_no, l.start_time, l.pattern, l.hours::float8 as hours, l.qual,
            coalesce((select json_agg(json_build_object('dow', d.dow, 'start', d.start_hhmm, 'end', d.end_hhmm, 'area', d.area, 'post', d.post) order by d.dow)
                        from line_days d where d.line_id = l.id), '[]') as days,
            a.method, b.rank, u.first_name, u.last_name
       from lines l
       left join assignments a on a.line_id = l.id
       left join bidders b on b.id = a.bidder_id
       left join users u on u.id = b.user_id
      where l.bid_id = $1 order by l.line_no`,
    [bidId],
  );
  return r.rows.map((x) => ({
    id: x.id, lineNo: x.line_no, startTime: x.start_time, pattern: x.pattern, hours: x.hours, qual: x.qual, days: x.days,
    holder: x.rank ? { rank: x.rank, name: fullName(x.first_name, x.last_name), method: x.method } : null,
  }));
}

/** The seniority list. `full` adds Emp#, qualifications and notes, for signed-in staff. */
export async function bidders(db: Db, bidId: string, full: boolean): Promise<BidderView[]> {
  const r = await db.query(
    `select b.id, b.rank, u.first_name, u.last_name, u.emp_no, to_char(b.seniority_date, 'YYYY-MM-DD') as sen,
            b.slot_start, l.line_no, a.method, b.proxy_user_id is not null as proxy,
            b.quals, b.restrictions, b.notes, b.bilingual
       from bidders b join users u on u.id = b.user_id
       left join assignments a on a.bidder_id = b.id
       left join lines l on l.id = a.line_id
      where b.bid_id = $1 order by b.rank`,
    [bidId],
  );
  return r.rows.map((x) => ({
    id: x.id, rank: x.rank, name: fullName(x.first_name, x.last_name), seniorityDate: x.sen,
    slotStart: iso(x.slot_start), lineNo: x.line_no, method: x.method, proxy: x.proxy,
    ...(full ? { empNo: x.emp_no, quals: x.quals, restrictions: x.restrictions, notes: x.notes, bilingual: x.bilingual } : {}),
  }));
}

export type MeView = {
  bidder: { id: string; rank: number; slotStart: string | null; slotEnd: string | null; quals: string[]; restrictions: string[] } | null;
  assignment: { lineNo: number; lineId: string; method: string } | null;
  favourites: string[];
  /** People this user may pick for. */
  proxyFor: { bidderId: string; rank: number; name: string; slotStart: string | null; slotEnd: string | null; lineNo: number | null; quals: string[]; restrictions: string[] }[];
};

export async function me(db: Db, bidId: string, userId: string): Promise<MeView> {
  const rows = (
    await db.query(
      `select b.id, b.rank, b.slot_start, b.quals, b.restrictions, b.user_id, u.first_name, u.last_name,
              (select min(slot_start) from bidders n where n.bid_id = b.bid_id and n.slot_start > b.slot_start) as slot_end,
              a.method, a.line_id, l.line_no
         from bidders b join users u on u.id = b.user_id
         left join assignments a on a.bidder_id = b.id left join lines l on l.id = a.line_id
        where b.bid_id = $1 and (b.user_id = $2 or b.proxy_user_id = $2) order by b.rank`,
      [bidId, userId],
    )
  ).rows;
  const mine = rows.find((r) => r.user_id === userId);
  const favourites = mine
    ? (await db.query("select line_id from favourites where bidder_id = $1 order by position", [mine.id])).rows.map((r) => r.line_id as string)
    : [];
  return {
    bidder: mine ? { id: mine.id, rank: mine.rank, slotStart: iso(mine.slot_start), slotEnd: iso(mine.slot_end), quals: mine.quals, restrictions: mine.restrictions } : null,
    assignment: mine?.line_id ? { lineNo: mine.line_no, lineId: mine.line_id, method: mine.method } : null,
    favourites,
    proxyFor: rows
      .filter((r) => r.user_id !== userId)
      .map((r) => ({
        bidderId: r.id, rank: r.rank, name: fullName(r.first_name, r.last_name), slotStart: iso(r.slot_start), slotEnd: iso(r.slot_end),
        lineNo: r.line_no ?? null, quals: r.quals, restrictions: r.restrictions,
      })),
  };
}

export async function auditEntries(db: Db, bidId: string, limit = 500, beforeSeq?: number) {
  const r = await db.query(
    `select a.seq, a.at, a.action, a.detail, a.reason, a.hash, u.emp_no, u.first_name, u.last_name, u.role
       from audit_log a left join users u on u.id = a.actor_user_id
      where a.bid_id = $1 ${beforeSeq ? "and a.seq < $3" : ""} order by a.seq desc limit $2`,
    beforeSeq ? [bidId, limit, beforeSeq] : [bidId, limit],
  );
  return r.rows.map((x) => ({
    seq: Number(x.seq), at: x.at.toISOString(), action: x.action, detail: x.detail, reason: x.reason, hash: x.hash,
    actor: x.emp_no ? { empNo: x.emp_no, name: fullName(x.first_name, x.last_name), role: x.role } : null,
  }));
}

export async function bidForEmployer(db: Db, bidId: string, employerId: string) {
  const r = await db.query("select id from bids where id = $1 and employer_id = $2", [bidId, employerId]);
  return !!r.rows[0];
}
