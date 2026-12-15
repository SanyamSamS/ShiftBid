import { cookies } from "next/headers";
import { z } from "zod";
import { api, body } from "@/lib/api";
import { appendAudit } from "@/lib/audit";
import { createSession, MASTER_COOKIE, masterUser, SESSION_COOKIE, setSessionCookie } from "@/lib/auth";
import { pool, tx } from "@/lib/db";
import { BidError } from "@/lib/engine";

/** Everyone the master account can step into: its workplace's admins, union reps and employees. */
export const GET = api(async (req) => {
  const m = await masterUser();
  if (!m) throw new BidError("forbidden", "Master account only", 403);
  const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
  const r = await pool().query(
    `select u.emp_no, u.first_name, u.last_name, u.role,
            (select min(b.rank) from bidders b join bids x on x.id = b.bid_id where b.user_id = u.id and x.state in ('published','active','paused')) as rank
       from users u
      where u.employer_id = $1 and u.id <> $2
        and ($3 = '' or u.emp_no like $3 || '%' or lower(u.first_name || ' ' || u.last_name) like '%' || lower($3) || '%')
      order by case u.role when 'admin' then 0 when 'union' then 1 else 2 end, rank nulls last, u.last_name
      limit 60`,
    [m.employerId, m.id, q],
  );
  return Response.json({
    master: { empNo: m.empNo, name: `${m.firstName} ${m.lastName}`.trim() },
    people: r.rows.map((x) => ({ empNo: x.emp_no, name: `${x.first_name} ${x.last_name}`.trim(), role: x.role, rank: x.rank })),
  });
});

const S = z.object({ empNo: z.string().max(20).nullable() });

/** Step into an account (empNo), or back to the master account (null). */
export const POST = api(async (req) => {
  const m = await masterUser();
  if (!m) throw new BidError("forbidden", "Master account only", 403);
  const { empNo } = await body(req, S);
  const jar = await cookies();
  if (empNo === null) {
    const parked = jar.get(MASTER_COOKIE)?.value;
    if (parked) {
      await setSessionCookie(parked);
      jar.delete(MASTER_COOKIE);
    }
    return Response.json({ role: m.role });
  }
  const t = (await pool().query("select id, role from users where employer_id = $1 and emp_no = $2", [m.employerId, empNo])).rows[0];
  if (!t) throw new BidError("not_found", "No one with that Emp#", 404);
  // Park the master's own session the first time, then sign in as the other person.
  if (!jar.get(MASTER_COOKIE)) await setSessionCookie(jar.get(SESSION_COOKIE)!.value, MASTER_COOKIE);
  await setSessionCookie(await createSession(t.id));
  await tx((c) => appendAudit(c, { employerId: m.employerId, bidId: null, actorUserId: m.id, action: "master.switch", detail: { to_emp_no: empNo } }));
  return Response.json({ role: t.role });
});
