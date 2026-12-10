import { z } from "zod";
import { api, body } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { pool, tx } from "@/lib/db";
import { appendAudit } from "@/lib/audit";

export const GET = api(async () => {
  const u = await requireUser();
  const r = await pool().query(
    `select b.id, b.name, b.group_code, b.state, b.first_slot_at, b.created_at,
            (select count(*) from lines where bid_id = b.id)::int as lines,
            (select count(*) from bidders where bid_id = b.id)::int as bidders,
            (select count(*) from assignments where bid_id = b.id)::int as taken
       from bids b
      where b.employer_id = $1
        and ($2 <> 'employee' or (b.state <> 'draft' and exists(select 1 from bidders x where x.bid_id = b.id and (x.user_id = $3 or x.proxy_user_id = $3))))
      order by b.created_at desc`,
    [u.employerId, u.role, u.id],
  );
  return Response.json({
    bids: r.rows.map((b) => ({
      id: b.id, name: b.name, groupCode: b.group_code, state: b.state, firstSlotAt: b.first_slot_at?.toISOString() ?? null,
      lines: b.lines, bidders: b.bidders, taken: b.taken,
    })),
  });
});

const S = z.object({ name: z.string().trim().min(1).max(100), groupCode: z.string().trim().min(1).max(40) });

export const POST = api(async (req) => {
  const u = await requireUser("admin");
  const b = await body(req, S);
  const id = await tx(async (c) => {
    const r = await c.query("insert into bids (employer_id, name, group_code) values ($1, $2, $3) returning id", [u.employerId, b.name, b.groupCode]);
    await appendAudit(c, { employerId: u.employerId, bidId: r.rows[0].id, actorUserId: u.id, action: "bid.created", detail: { name: b.name, group: b.groupCode } });
    return r.rows[0].id as string;
  });
  return Response.json({ id });
});
