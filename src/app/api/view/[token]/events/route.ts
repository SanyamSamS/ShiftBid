import { bidByToken } from "@/lib/access";
import { api } from "@/lib/api";
import { sseStream } from "@/lib/events";

export const GET = api(async (req, ctx: { params: Promise<{ token: string }> }) => {
  const bid = await bidByToken((await ctx.params).token);
  return sseStream(bid.id, req.signal);
});
