import { Pool, type PoolClient } from "pg";

declare global {
  var __shiftbidPool: Pool | undefined;
}

export function pool(): Pool {
  if (!globalThis.__shiftbidPool) {
    globalThis.__shiftbidPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DB_POOL_MAX ?? 20),
    });
  }
  return globalThis.__shiftbidPool;
}

export type Db = Pick<PoolClient, "query">;

/** Runs fn inside one transaction. Commits if it returns, rolls back if it throws. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function q<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool().query(text, params);
  return r.rows as T[];
}
