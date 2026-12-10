import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { appendAudit } from "./audit";
import { layoutSlots, type ScheduleConfig } from "./schedule";
import { ineligibleReason } from "./rules";

export class BidError extends Error {
  constructor(public code: string, message: string, public status = 409) {
    super(message);
  }
}

export type BidRow = {
  id: string;
  employer_id: string;
  name: string;
  group_code: string;
  state: "draft" | "published" | "active" | "paused" | "completed" | "archived";
  timezone: string;
  first_slot_at: Date | null;
  slot_seconds: number;
  day_start: string;
  day_end: string;
  bid_dates: string[];
  paused_at: Date | null;
  public_token: string;
  public_enabled: boolean;
  closed_at: Date | null;
};

export async function lockBid(c: PoolClient, bidId: string, employerId?: string): Promise<BidRow> {
  const r = await c.query(
    `select id, employer_id, name, group_code, state, timezone, first_slot_at, slot_seconds,
            to_char(day_start, 'HH24:MI') as day_start, to_char(day_end, 'HH24:MI') as day_end,
            array(select to_char(d, 'YYYY-MM-DD') from unnest(bid_dates) d) as bid_dates,
            paused_at, public_token, public_enabled, closed_at
       from bids where id = $1 ${employerId ? "and employer_id = $2" : ""} for update`,
    employerId ? [bidId, employerId] : [bidId],
  );
  if (!r.rows[0]) throw new BidError("not_found", "Bid not found", 404);
  return r.rows[0];
}

export function scheduleConfig(b: BidRow): ScheduleConfig {
  return {
    timezone: b.timezone,
    slotSeconds: b.slot_seconds,
    dayStart: b.day_start,
    dayEnd: b.day_end,
    bidDates: b.bid_dates,
  };
}

export async function notify(c: PoolClient, bidId: string) {
  await c.query("select pg_notify('bid_events', $1)", [bidId]);
}

export async function dbNow(c: PoolClient): Promise<DateTime> {
  const r = await c.query("select date_trunc('milliseconds', clock_timestamp()) as now");
  return DateTime.fromJSDate(r.rows[0].now);
}

/** Lays out slots again for every bidder whose slot starts after `pivot`, the first at or after `from`. */
async function reschedule(c: PoolClient, bid: BidRow, pivot: Date | null, from: DateTime) {
  const rows = (
    await c.query(
      `select id from bidders where bid_id = $1 ${pivot ? "and slot_start > $2" : ""} order by rank`,
      pivot ? [bid.id, pivot] : [bid.id],
    )
  ).rows;
  const starts = layoutSlots(from, rows.length, scheduleConfig(bid));
  if (rows.length) {
    await c.query(
      `update bidders b set slot_start = v.s from unnest($1::uuid[], $2::timestamptz[]) as v(id, s) where b.id = v.id`,
      [rows.map((r) => r.id), starts.map((s) => s.toJSDate())],
    );
  }
  return rows.length;
}

/** The next slot start strictly after `t`, or null. */
async function nextSlotAfter(c: PoolClient, bidId: string, t: Date): Promise<Date | null> {
  const r = await c.query("select min(slot_start) as s from bidders where bid_id = $1 and slot_start > $2", [bidId, t]);
  return r.rows[0].s ?? null;
}

// ---------- lifecycle ----------

export async function publishBid(c: PoolClient, bidId: string, actor: string, employerId: string) {
  const bid = await lockBid(c, bidId, employerId);
  if (bid.state !== "draft") throw new BidError("bad_state", "Only a draft can be published");
  if (!bid.first_slot_at) throw new BidError("no_start", "Set when the first slot opens before publishing", 400);
  const counts = (
    await c.query(
      "select (select count(*) from lines where bid_id = $1)::int as lines, (select count(*) from bidders where bid_id = $1)::int as bidders",
      [bidId],
    )
  ).rows[0];
  if (!counts.lines || !counts.bidders) throw new BidError("empty", "Import lines and the seniority list first", 400);
  const n = await reschedule(c, bid, null, DateTime.fromJSDate(bid.first_slot_at));
  await c.query("update bids set state = 'published' where id = $1", [bidId]);
  await appendAudit(c, { employerId: bid.employer_id, bidId, actorUserId: actor, action: "bid.published", detail: { slots: n, lines: counts.lines } });
  await notify(c, bidId);
}

export async function startBid(c: PoolClient, bidId: string, actor: string, employerId: string) {
  const bid = await lockBid(c, bidId, employerId);
  if (bid.state !== "published") throw new BidError("bad_state", "Only a published bid can start");
  await c.query("update bids set state = 'active' where id = $1", [bidId]);
  await appendAudit(c, { employerId: bid.employer_id, bidId, actorUserId: actor, action: "bid.started" });
  await notify(c, bidId);
}

export async function pauseBid(c: PoolClient, bidId: string, actor: string, employerId: string, reason: string) {
  requireReason(reason);
  const bid = await lockBid(c, bidId, employerId);
  if (bid.state !== "active") throw new BidError("bad_state", "Only an active bid can be paused");
  const now = await dbNow(c);
  await c.query("update bids set state = 'paused', paused_at = $2 where id = $1", [bidId, now.toJSDate()]);
  await appendAudit(c, { employerId: bid.employer_id, bidId, actorUserId: actor, action: "bid.paused", reason });
  await notify(c, bidId);
}

export async function resumeBid(c: PoolClient, bidId: string, actor: string, employerId: string, reason: string) {
  requireReason(reason);
  const bid = await lockBid(c, bidId, employerId);
  if (bid.state !== "paused" || !bid.paused_at) throw new BidError("bad_state", "The bid is not paused");
  const now = await dbNow(c);
  const next = await nextSlotAfter(c, bidId, bid.paused_at);
  let moved = 0;
  if (next) {
    // Keep the time that was left before the next slot, counted from now.
    const gapMs = next.getTime() - bid.paused_at.getTime();
    moved = await reschedule(c, bid, bid.paused_at, now.plus({ milliseconds: gapMs }));
  }
  const pausedMs = now.toMillis() - bid.paused_at.getTime();
  await c.query("update bids set state = 'active', paused_at = null where id = $1", [bidId]);
  await appendAudit(c, {
    employerId: bid.employer_id, bidId, actorUserId: actor, action: "bid.resumed", reason,
    detail: { paused_seconds: Math.round(pausedMs / 1000), slots_moved: moved },
  });
  await notify(c, bidId);
}

export async function extendSlot(c: PoolClient, bidId: string, actor: string, employerId: string, seconds: number, reason: string) {
  requireReason(reason);
  if (!(seconds > 0 && seconds <= 3600)) throw new BidError("bad_input", "Extend by 1 second to 1 hour", 400);
  const bid = await lockBid(c, bidId, employerId);
  if (bid.state !== "active") throw new BidError("bad_state", "Only an active bid's slot can be extended");
  const now = await dbNow(c);
  const cur = await currentBidder(c, bidId, now.toJSDate());
  const next = await nextSlotAfter(c, bidId, now.toJSDate());
  if (!next) throw new BidError("no_next", "There is no later slot to move");
  const moved = await reschedule(c, bid, now.toJSDate(), DateTime.fromJSDate(next).plus({ seconds }));
  await appendAudit(c, {
    employerId: bid.employer_id, bidId, actorUserId: actor, action: "slot.extended", reason,
    detail: { rank: cur?.rank ?? null, seconds, slots_moved: moved },
  });
  await notify(c, bidId);
}

export async function skipSlot(c: PoolClient, bidId: string, actor: string, employerId: string, reason: string) {
  requireReason(reason);
  const bid = await lockBid(c, bidId, employerId);
  if (bid.state !== "active") throw new BidError("bad_state", "Only an active bid's slot can be skipped");
  const now = await dbNow(c);
  const cur = await currentBidder(c, bidId, now.toJSDate());
  const moved = await reschedule(c, bid, now.toJSDate(), now);
  await appendAudit(c, {
    employerId: bid.employer_id, bidId, actorUserId: actor, action: "slot.skipped", reason,
    detail: { rank: cur?.rank ?? null, slots_moved: moved },
  });
  await notify(c, bidId);
}

export async function currentBidder(c: PoolClient, bidId: string, now: Date) {
  const r = await c.query(
    "select id, rank from bidders where bid_id = $1 and slot_start <= $2 order by slot_start desc, rank desc limit 1",
    [bidId, now],
  );
  return r.rows[0] as { id: string; rank: number } | undefined;
}

function requireReason(reason: string) {
  if (!reason || !reason.trim()) throw new BidError("reason_required", "A reason is required", 400);
}

// ---------- picking ----------

type LineRow = { id: string; line_no: number; qual: string | null; areas: string[] };

async function loadLine(c: PoolClient, bidId: string, lineId: string, lock: boolean): Promise<LineRow> {
  const r = await c.query(
    `select l.id, l.line_no, l.qual, coalesce(array_agg(d.area) filter (where d.area is not null), '{}') as areas
       from lines l left join line_days d on d.line_id = l.id
      where l.id = $1 and l.bid_id = $2 group by l.id`,
    [lineId, bidId],
  );
  if (!r.rows[0]) throw new BidError("no_line", "That line is not in this bid", 404);
  if (lock) await c.query("select 1 from lines where id = $1 for update", [lineId]);
  return r.rows[0];
}

export type PickResult = { assignmentId: string; lineNo: number; method: string; repeated: boolean };

/**
 * One pick, in one transaction. The bid row is locked first, so picks in the same
 * bid run one at a time; the unique rules on assignments are the backstop.
 */
export async function pickLine(
  c: PoolClient,
  p: { bidId: string; lineId: string; actorUserId: string; forBidderId?: string; requestKey: string },
): Promise<PickResult> {
  const bid = await lockBid(c, p.bidId);
  const prior = await c.query(
    "select a.id, a.method, l.line_no from assignments a join lines l on l.id = a.line_id where a.bid_id = $1 and a.request_key = $2",
    [p.bidId, p.requestKey],
  );
  if (prior.rows[0]) return { assignmentId: prior.rows[0].id, lineNo: prior.rows[0].line_no, method: prior.rows[0].method, repeated: true };

  if (bid.state === "paused") throw new BidError("paused", "The bid is paused. Try again when it resumes.");
  if (bid.state !== "active") throw new BidError("not_active", "Bidding is not open");

  const br = await c.query(
    `select id, user_id, rank, quals, restrictions, proxy_user_id, slot_start from bidders
      where bid_id = $1 and ${p.forBidderId ? "id = $2" : "user_id = $2"}`,
    [p.bidId, p.forBidderId ?? p.actorUserId],
  );
  const b = br.rows[0];
  if (!b) throw new BidError("not_bidder", "You are not on this bid's seniority list", 403);
  const asProxy = b.user_id !== p.actorUserId;
  if (asProxy && b.proxy_user_id !== p.actorUserId) throw new BidError("not_proxy", "You are not this person's proxy", 403);

  const now = await dbNow(c);
  if (!b.slot_start || DateTime.fromJSDate(b.slot_start) > now) throw new BidError("slot_not_open", "Your slot has not opened yet");

  const mine = await c.query("select 1 from assignments where bid_id = $1 and bidder_id = $2", [p.bidId, b.id]);
  if (mine.rows[0]) throw new BidError("already_assigned", "You already have a line in this bid");

  const line = await loadLine(c, p.bidId, p.lineId, true);
  const taken = await c.query("select 1 from assignments where bid_id = $1 and line_id = $2", [p.bidId, p.lineId]);
  if (taken.rows[0]) throw new BidError("line_taken", `Line ${line.line_no} was just taken. Pick another.`);
  const why = ineligibleReason(line, b);
  if (why) throw new BidError("ineligible", `You can't take line ${line.line_no}: ${why}`, 403);

  const next = await nextSlotAfter(c, p.bidId, b.slot_start);
  const late = next !== null && now.toJSDate() >= next;
  const method = asProxy ? "proxy" : late ? "late" : "picked";
  const ins = await c.query(
    `insert into assignments (bid_id, bidder_id, line_id, method, actor_user_id, request_key)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [p.bidId, b.id, p.lineId, method, p.actorUserId, p.requestKey],
  );
  await appendAudit(c, {
    employerId: bid.employer_id, bidId: p.bidId, actorUserId: p.actorUserId, action: `pick.${method}`,
    detail: { rank: b.rank, line_no: line.line_no, late },
  });
  await notify(c, p.bidId);
  return { assignmentId: ins.rows[0].id, lineNo: line.line_no, method, repeated: false };
}

export async function setFavourites(c: PoolClient, bidId: string, userId: string, lineIds: string[]) {
  const b = (await c.query("select id from bidders where bid_id = $1 and user_id = $2", [bidId, userId])).rows[0];
  if (!b) throw new BidError("not_bidder", "You are not on this bid's seniority list", 403);
  const uniq = [...new Set(lineIds)].slice(0, 2000);
  if (uniq.length) {
    const ok = await c.query("select count(*)::int as n from lines where bid_id = $1 and id = any($2::uuid[])", [bidId, uniq]);
    if (ok.rows[0].n !== uniq.length) throw new BidError("bad_input", "Unknown line in favourites", 400);
  }
  await c.query("delete from favourites where bidder_id = $1", [b.id]);
  if (uniq.length) {
    await c.query(
      "insert into favourites (bidder_id, line_id, position) select $1, f.id, f.n from unnest($2::uuid[]) with ordinality as f(id, n)",
      [b.id, uniq],
    );
  }
}

// ---------- admin corrections and closing ----------

export async function adminAssign(
  c: PoolClient,
  p: { bidId: string; employerId: string; actor: string; bidderId: string; lineId: string | null; reason: string },
) {
  requireReason(p.reason);
  const bid = await lockBid(c, p.bidId, p.employerId);
  if (bid.state === "archived") throw new BidError("bad_state", "An archived bid can't change");
  const b = (await c.query("select id, rank, quals, restrictions from bidders where id = $1 and bid_id = $2", [p.bidderId, p.bidId])).rows[0];
  if (!b) throw new BidError("not_bidder", "Bidder not in this bid", 404);
  const old = (
    await c.query(
      "select a.id, l.line_no from assignments a join lines l on l.id = a.line_id where a.bid_id = $1 and a.bidder_id = $2",
      [p.bidId, b.id],
    )
  ).rows[0];
  let newNo: number | null = null;
  if (p.lineId) {
    const line = await loadLine(c, p.bidId, p.lineId, true);
    const holder = (await c.query("select bidder_id from assignments where bid_id = $1 and line_id = $2", [p.bidId, p.lineId])).rows[0];
    if (holder && holder.bidder_id !== b.id) throw new BidError("line_taken", `Line ${line.line_no} belongs to someone else. Free it first.`);
    newNo = line.line_no;
  }
  if (old) await c.query("delete from assignments where id = $1", [old.id]);
  if (p.lineId) {
    await c.query(
      "insert into assignments (bid_id, bidder_id, line_id, method, actor_user_id) values ($1, $2, $3, 'admin', $4)",
      [p.bidId, b.id, p.lineId, p.actor],
    );
  }
  await appendAudit(c, {
    employerId: bid.employer_id, bidId: p.bidId, actorUserId: p.actor,
    action: p.lineId ? (old ? "admin.corrected" : "admin.assigned") : "admin.rolled_back",
    reason: p.reason, detail: { rank: b.rank, from_line: old?.line_no ?? null, to_line: newNo },
  });
  await notify(c, p.bidId);
}

/**
 * Closes the bid. Everyone still without a line, in seniority order, gets their
 * highest-ranked open favourite they qualify for, then the lowest-numbered open
 * line they qualify for. Anyone left is an exception for an admin.
 */
export async function closeBid(c: PoolClient, bidId: string, actor: string, employerId: string, reason: string) {
  requireReason(reason);
  const bid = await lockBid(c, bidId, employerId);
  if (!["active", "paused", "published"].includes(bid.state)) throw new BidError("bad_state", "This bid can't be closed now");
  const lines = (
    await c.query(
      `select l.id, l.line_no, l.qual, coalesce(array_agg(d.area) filter (where d.area is not null), '{}') as areas,
              exists(select 1 from assignments a where a.line_id = l.id) as taken
         from lines l left join line_days d on d.line_id = l.id where l.bid_id = $1 group by l.id order by l.line_no`,
      [bidId],
    )
  ).rows as (LineRow & { taken: boolean })[];
  const open = new Map(lines.filter((l) => !l.taken).map((l) => [l.id, l]));
  const waiting = (
    await c.query(
      `select b.id, b.rank, b.quals, b.restrictions,
              coalesce(array(select f.line_id from favourites f where f.bidder_id = b.id order by f.position), '{}') as favs
         from bidders b where b.bid_id = $1 and not exists (select 1 from assignments a where a.bidder_id = b.id)
        order by b.rank`,
      [bidId],
    )
  ).rows;
  let auto = 0;
  const exceptions: number[] = [];
  for (const w of waiting) {
    let chosen: LineRow | undefined;
    let how = "favourite";
    for (const fid of w.favs as string[]) {
      const l = open.get(fid);
      if (l && !ineligibleReason(l, w)) { chosen = l; break; }
    }
    if (!chosen) {
      how = "fallback";
      chosen = [...open.values()].find((l) => !ineligibleReason(l, w));
    }
    if (!chosen) {
      exceptions.push(w.rank);
      await appendAudit(c, { employerId: bid.employer_id, bidId, actorUserId: actor, action: "auto.exception", detail: { rank: w.rank } });
      continue;
    }
    open.delete(chosen.id);
    await c.query(
      "insert into assignments (bid_id, bidder_id, line_id, method, actor_user_id) values ($1, $2, $3, 'auto', $4)",
      [bidId, w.id, chosen.id, actor],
    );
    await appendAudit(c, { employerId: bid.employer_id, bidId, actorUserId: actor, action: "pick.auto", detail: { rank: w.rank, line_no: chosen.line_no, how } });
    auto++;
  }
  await c.query("update bids set state = 'completed', closed_at = now(), paused_at = null where id = $1", [bidId]);
  await appendAudit(c, { employerId: bid.employer_id, bidId, actorUserId: actor, action: "bid.closed", reason, detail: { auto_assigned: auto, exceptions } });
  await notify(c, bidId);
  return { autoAssigned: auto, exceptions };
}

export async function archiveBid(c: PoolClient, bidId: string, actor: string, employerId: string, reason: string) {
  requireReason(reason);
  const bid = await lockBid(c, bidId, employerId);
  if (bid.state !== "completed") throw new BidError("bad_state", "Only a completed bid can be archived");
  await c.query("update bids set state = 'archived' where id = $1", [bidId]);
  await appendAudit(c, { employerId: bid.employer_id, bidId, actorUserId: actor, action: "bid.archived", reason });
  await notify(c, bidId);
}

export type BidSettings = {
  name?: string;
  groupCode?: string;
  timezone?: string;
  firstSlotAt?: string | null;
  slotSeconds?: number;
  dayStart?: string;
  dayEnd?: string;
  bidDates?: string[];
  publicEnabled?: boolean;
};

/** Changes settings. Timing can change only before the bid is published. */
export async function updateSettings(c: PoolClient, bidId: string, actor: string, employerId: string, s: BidSettings) {
  const bid = await lockBid(c, bidId, employerId);
  const timing = ["timezone", "firstSlotAt", "slotSeconds", "dayStart", "dayEnd", "bidDates"].some((k) => k in s);
  if (timing && bid.state !== "draft") throw new BidError("bad_state", "Timing can only change while the bid is a draft. Use extend or skip once it is live.");
  if (bid.state === "archived") throw new BidError("bad_state", "An archived bid can't change");
  const sets: string[] = [];
  const vals: unknown[] = [bidId];
  const put = (col: string, v: unknown) => {
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  };
  if (s.name !== undefined) put("name", s.name);
  if (s.groupCode !== undefined) put("group_code", s.groupCode);
  if (s.timezone !== undefined) put("timezone", s.timezone);
  if (s.firstSlotAt !== undefined) put("first_slot_at", s.firstSlotAt);
  if (s.slotSeconds !== undefined) put("slot_seconds", s.slotSeconds);
  if (s.dayStart !== undefined) put("day_start", s.dayStart);
  if (s.dayEnd !== undefined) put("day_end", s.dayEnd);
  if (s.bidDates !== undefined) put("bid_dates", s.bidDates);
  if (s.publicEnabled !== undefined) put("public_enabled", s.publicEnabled);
  if (!sets.length) return;
  await c.query(`update bids set ${sets.join(", ")} where id = $1`, vals);
  await appendAudit(c, { employerId: bid.employer_id, bidId, actorUserId: actor, action: "bid.settings", detail: s as Record<string, unknown> });
  await notify(c, bidId);
}
