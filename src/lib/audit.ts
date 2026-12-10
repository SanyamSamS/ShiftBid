import { createHash } from "node:crypto";
import type { Db } from "./db";

export type AuditInput = {
  employerId: string;
  bidId: string | null;
  actorUserId: string | null;
  action: string;
  detail?: Record<string, unknown>;
  reason?: string | null;
};

const GENESIS = "0".repeat(64);

/** JSON with object keys sorted, so the hash doesn't depend on how jsonb reorders keys. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  const o = v as Record<string, unknown>;
  return "{" + Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => JSON.stringify(k) + ":" + canonical(o[k])).join(",") + "}";
}

function digest(prev: string, at: string, a: AuditInput): string {
  return createHash("sha256")
    .update(
      canonical([prev, at, a.bidId, a.actorUserId, a.action, a.detail ?? {}, a.reason ?? null]),
    )
    .digest("hex");
}

/**
 * Adds one entry to the add-only audit log. Each entry carries a hash of the one
 * before it in the same chain (one chain per bid, one per employer for the rest),
 * so any later change to an entry breaks every hash after it.
 * Must run inside a transaction.
 */
export async function appendAudit(c: Db, a: AuditInput): Promise<void> {
  const chain = a.bidId ?? `employer:${a.employerId}`;
  await c.query("select pg_advisory_xact_lock(hashtext($1))", [chain]);
  const last = await c.query(
    a.bidId
      ? "select hash from audit_log where bid_id = $1 order by seq desc limit 1"
      : "select hash from audit_log where bid_id is null and employer_id = $1 order by seq desc limit 1",
    [a.bidId ?? a.employerId],
  );
  const prev: string = last.rows[0]?.hash ?? GENESIS;
  const at: string = (await c.query("select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') as at")).rows[0].at;
  const hash = digest(prev, at, a);
  await c.query(
    `insert into audit_log (employer_id, bid_id, at, actor_user_id, action, detail, reason, prev_hash, hash)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [a.employerId, a.bidId, at, a.actorUserId, a.action, JSON.stringify(a.detail ?? {}), a.reason ?? null, prev, hash],
  );
}

/** Recomputes a bid's chain. Returns the number of entries and the first broken seq, if any. */
export async function verifyChain(c: Db, bidId: string): Promise<{ entries: number; brokenAt: number | null }> {
  const r = await c.query(
    `select seq, to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at, bid_id, actor_user_id,
            action, detail, reason, prev_hash, hash
       from audit_log where bid_id = $1 order by seq`,
    [bidId],
  );
  let prev = GENESIS;
  for (const row of r.rows) {
    const h = digest(prev, row.at, {
      employerId: "",
      bidId: row.bid_id,
      actorUserId: row.actor_user_id,
      action: row.action,
      detail: row.detail,
      reason: row.reason,
    });
    if (row.prev_hash !== prev || row.hash !== h) return { entries: r.rows.length, brokenAt: Number(row.seq) };
    prev = row.hash;
  }
  return { entries: r.rows.length, brokenAt: null };
}
