import { bidFor } from "@/lib/access";
import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { pool } from "@/lib/db";
import { bidLines } from "@/lib/views";

export const GET = api(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const bid = await bidFor(u, (await ctx.params).id);
  return Response.json({ lines: await bidLines(pool(), bid.id) });
});
