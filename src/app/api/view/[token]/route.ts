import { bidByToken } from "@/lib/access";
import { api } from "@/lib/api";
import { pool } from "@/lib/db";
import { bidLines, bidStatus, bidders } from "@/lib/views";

/** Public viewer: no sign-in. Full names, no Emp#, notes or qualifications of people. */
export const GET = api(async (req, ctx: { params: Promise<{ token: string }> }) => {
  const bid = await bidByToken((await ctx.params).token);
  const part = new URL(req.url).searchParams.get("part");
  const db = pool();
  if (part === "status") return Response.json({ status: await bidStatus(db, bid.id) });
  const [status, lines, people] = await Promise.all([bidStatus(db, bid.id), bidLines(db, bid.id), bidders(db, bid.id, false)]);
  return Response.json({ status, lines, bidders: people });
});
