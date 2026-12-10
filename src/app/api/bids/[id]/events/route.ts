import { bidFor } from "@/lib/access";
import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { sseStream } from "@/lib/events";

export const GET = api(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const bid = await bidFor(u, (await ctx.params).id);
  return sseStream(bid.id, req.signal);
});
