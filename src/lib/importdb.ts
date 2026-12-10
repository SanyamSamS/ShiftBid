import type { PoolClient } from "pg";
import { appendAudit } from "./audit";
import { activationCode, sha256 } from "./codes";
import { BidError, lockBid, notify } from "./engine";
import { rankBidders, type ParsedBidder, type ParsedLine } from "./importer";

/** Replaces the bid's lines. Only while the bid is a draft. */
export async function saveLines(
  c: PoolClient,
  p: { bidId: string; employerId: string; actor: string; lines: ParsedLine[]; fileText: string },
) {
  const bid = await lockBid(c, p.bidId, p.employerId);
  if (bid.state !== "draft") throw new BidError("bad_state", "Lines can only be replaced while the bid is a draft");
  if (!p.lines.length) throw new BidError("empty", "The file has no lines", 400);
  await c.query("delete from lines where bid_id = $1", [p.bidId]);
  const ids = (
    await c.query(
      `insert into lines (bid_id, line_no, start_time, pattern, hours, qual)
       select $1, x.line_no, x.start_time, x.pattern, x.hours, x.qual
         from jsonb_to_recordset($2::jsonb) as x(line_no int, start_time text, pattern text, hours numeric, qual text)
       returning id, line_no`,
      [p.bidId, JSON.stringify(p.lines.map((l) => ({ line_no: l.lineNo, start_time: l.startTime, pattern: l.pattern, hours: l.hours, qual: l.qual })))],
    )
  ).rows as { id: string; line_no: number }[];
  const idOf = new Map(ids.map((r) => [r.line_no, r.id]));
  const days = p.lines.flatMap((l) => l.days.map((d) => ({ line_id: idOf.get(l.lineNo), dow: d.dow, s: d.start, e: d.end, area: d.area, post: d.post })));
  if (days.length) {
    await c.query(
      `insert into line_days (line_id, dow, start_hhmm, end_hhmm, area, post)
       select x.line_id, x.dow, x.s, x.e, x.area, x.post
         from jsonb_to_recordset($1::jsonb) as x(line_id uuid, dow smallint, s text, e text, area text, post text)`,
      [JSON.stringify(days)],
    );
  }
  await appendAudit(c, {
    employerId: bid.employer_id, bidId: p.bidId, actorUserId: p.actor, action: "import.lines",
    detail: { lines: p.lines.length, file_sha256: sha256(p.fileText) },
  });
  await notify(c, p.bidId);
  return { lines: p.lines.length };
}

/**
 * Replaces the bid's seniority list. Creates sign-ins for people who don't have one
 * yet (with a one-time activation code) and updates names for people who do.
 * Proxies named in the notes who aren't on the list get a sign-in too.
 */
export async function saveSeniority(
  c: PoolClient,
  p: { bidId: string; employerId: string; actor: string; bidders: ParsedBidder[]; fileText: string },
) {
  const bid = await lockBid(c, p.bidId, p.employerId);
  if (bid.state !== "draft") throw new BidError("bad_state", "The seniority list can only be replaced while the bid is a draft");
  if (!p.bidders.length) throw new BidError("empty", "The file has no people", 400);
  const ranked = rankBidders(p.bidders);
  const warnings: string[] = [];

  const upserted = (
    await c.query(
      `insert into users (employer_id, emp_no, last_name, first_name, email, phone, role, activation_code)
       select $1, x.emp_no, x.last_name, x.first_name, x.email, x.phone, 'employee', x.code
         from jsonb_to_recordset($2::jsonb) as x(emp_no text, last_name text, first_name text, email text, phone text, code text)
       on conflict (employer_id, emp_no) do update
         set last_name = excluded.last_name, first_name = excluded.first_name,
             email = coalesce(excluded.email, users.email), phone = coalesce(excluded.phone, users.phone)
       returning id, emp_no, role, (xmax = 0) as created`,
      [
        p.employerId,
        JSON.stringify(ranked.map((b) => ({ emp_no: b.empNo, last_name: b.lastName, first_name: b.firstName, email: b.email, phone: b.phone, code: activationCode() }))),
      ],
    )
  ).rows as { id: string; emp_no: string; role: string; created: boolean }[];
  const userOf = new Map(upserted.map((r) => [r.emp_no, r.id]));
  for (const r of upserted) if (r.role !== "employee") warnings.push(`Emp# ${r.emp_no} is an ${r.role} account and is now also on this list`);

  // Proxies who are not on this list.
  const proxyNos = [...new Set(ranked.map((b) => b.proxyEmpNo).filter((x): x is string => !!x && !userOf.has(x)))];
  let proxiesCreated = 0;
  if (proxyNos.length) {
    const rows = (
      await c.query(
        `insert into users (employer_id, emp_no, last_name, role, activation_code)
         select $1, x.emp_no, 'Proxy ' || x.emp_no, 'employee', x.code
           from jsonb_to_recordset($2::jsonb) as x(emp_no text, code text)
         on conflict (employer_id, emp_no) do update set emp_no = excluded.emp_no
         returning id, emp_no, (xmax = 0) as created`,
        [p.employerId, JSON.stringify(proxyNos.map((n) => ({ emp_no: n, code: activationCode() })))],
      )
    ).rows as { id: string; emp_no: string; created: boolean }[];
    for (const r of rows) {
      userOf.set(r.emp_no, r.id);
      if (r.created) proxiesCreated++;
    }
  }

  await c.query("delete from bidders where bid_id = $1", [p.bidId]);
  await c.query(
    `insert into bidders (bid_id, user_id, rank, seniority_date, quals, restrictions, bilingual, notes, proxy_user_id)
     select $1, x.user_id, x.rank, x.sen::date, array(select jsonb_array_elements_text(x.quals)),
            array(select jsonb_array_elements_text(x.restrictions)), x.bilingual, x.notes, x.proxy
       from jsonb_to_recordset($2::jsonb) as x(user_id uuid, rank int, sen text, quals jsonb, restrictions jsonb, bilingual boolean, notes text, proxy uuid)`,
    [
      p.bidId,
      JSON.stringify(
        ranked.map((b, i) => ({
          user_id: userOf.get(b.empNo), rank: i + 1, sen: b.seniorityDate, quals: b.quals, restrictions: b.restrictions,
          bilingual: b.bilingual, notes: b.notes, proxy: b.proxyEmpNo && b.proxyEmpNo !== b.empNo ? userOf.get(b.proxyEmpNo) : null,
        })),
      ),
    ],
  );
  const created = upserted.filter((r) => r.created).length;
  await appendAudit(c, {
    employerId: bid.employer_id, bidId: p.bidId, actorUserId: p.actor, action: "import.seniority",
    detail: { bidders: ranked.length, new_accounts: created, proxy_accounts: proxiesCreated, file_sha256: sha256(p.fileText) },
  });
  await notify(c, p.bidId);
  return { bidders: ranked.length, newAccounts: created, proxyAccounts: proxiesCreated, warnings };
}
