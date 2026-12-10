import { bidFor } from "@/lib/access";
import { api } from "@/lib/api";
import { verifyChain } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { pool } from "@/lib/db";
import { auditEntries } from "@/lib/views";

export const GET = api(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser("admin", "union");
  const bid = await bidFor(u, (await ctx.params).id);
  const url = new URL(req.url);
  const before = Number(url.searchParams.get("before")) || undefined;
  const entries = await auditEntries(pool(), bid.id, 200, before);
  const check = url.searchParams.get("verify") ? await verifyChain(pool(), bid.id) : null;
  return Response.json({ entries, check });
});
