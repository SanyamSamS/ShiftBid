import { z } from "zod";
import { bidFor } from "@/lib/access";
import { api, body } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { tx } from "@/lib/db";
import { setFavourites } from "@/lib/engine";

const S = z.object({ lineIds: z.array(z.string().uuid()).max(2000) });

export const PUT = api(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser("employee");
  const bid = await bidFor(u, (await ctx.params).id);
  const b = await body(req, S);
  await tx((c) => setFavourites(c, bid.id, u.id, b.lineIds));
  return Response.json({ ok: true });
});
