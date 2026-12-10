import { z } from "zod";
import { bidFor } from "@/lib/access";
import { api, body } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { tx } from "@/lib/db";
import { pickLine } from "@/lib/engine";

const S = z.object({ lineId: z.string().uuid(), requestKey: z.string().min(8).max(100), forBidderId: z.string().uuid().optional() });

export const POST = api(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser("employee");
  const bid = await bidFor(u, (await ctx.params).id);
  const b = await body(req, S);
  const r = await tx((c) => pickLine(c, { bidId: bid.id, lineId: b.lineId, actorUserId: u.id, forBidderId: b.forBidderId, requestKey: `${u.id}:${b.requestKey}` }));
  return Response.json(r);
});
