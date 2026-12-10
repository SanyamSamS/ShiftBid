import type { SessionUser } from "./auth";
import { pool } from "./db";
import { BidError } from "./engine";

export type BidMeta = { id: string; employerId: string; state: string; timezone: string; name: string };

/**
 * Who may see a bid: its employer's admins and union reps always; employees once
 * it is published, if they are on its list or are someone's proxy on it.
 */
export async function bidFor(user: SessionUser, bidId: string): Promise<BidMeta> {
  if (!/^[0-9a-f-]{36}$/i.test(bidId)) throw new BidError("not_found", "Bid not found", 404);
  const r = await pool().query(
    `select id, employer_id, state, timezone, name,
            exists(select 1 from bidders b where b.bid_id = bids.id and (b.user_id = $3 or b.proxy_user_id = $3)) as listed
       from bids where id = $1 and employer_id = $2`,
    [bidId, user.employerId, user.id],
  );
  const b = r.rows[0];
  if (!b) throw new BidError("not_found", "Bid not found", 404);
  if (user.role === "employee" && (b.state === "draft" || !b.listed)) throw new BidError("not_found", "Bid not found", 404);
  return { id: b.id, employerId: b.employer_id, state: b.state, timezone: b.timezone, name: b.name };
}

export async function bidByToken(token: string): Promise<BidMeta> {
  if (!/^[0-9a-f]{8,64}$/i.test(token)) throw new BidError("not_found", "Not found", 404);
  const r = await pool().query(
    "select id, employer_id, state, timezone, name from bids where public_token = $1 and public_enabled and state <> 'draft'",
    [token],
  );
  const b = r.rows[0];
  if (!b) throw new BidError("not_found", "This viewer link is not available", 404);
  return { id: b.id, employerId: b.employer_id, state: b.state, timezone: b.timezone, name: b.name };
}
