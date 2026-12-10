import { z } from "zod";
import { bidFor } from "@/lib/access";
import { api, body } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { tx } from "@/lib/db";
import { BidError, adminAssign, archiveBid, closeBid, extendSlot, pauseBid, publishBid, resumeBid, skipSlot, startBid } from "@/lib/engine";

const S = z.object({
  action: z.enum(["publish", "start", "pause", "resume", "extend", "skip", "close", "archive", "assign"]),
  reason: z.string().max(500).default(""),
  seconds: z.number().int().min(1).max(3600).optional(),
  bidderId: z.string().uuid().optional(),
  lineId: z.string().uuid().nullable().optional(),
});

export const POST = api(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser("admin");
  const bid = await bidFor(u, (await ctx.params).id);
  const b = await body(req, S);
  const out = await tx(async (c) => {
    switch (b.action) {
      case "publish": return publishBid(c, bid.id, u.id, u.employerId);
      case "start": return startBid(c, bid.id, u.id, u.employerId);
      case "pause": return pauseBid(c, bid.id, u.id, u.employerId, b.reason);
      case "resume": return resumeBid(c, bid.id, u.id, u.employerId, b.reason);
      case "extend": return extendSlot(c, bid.id, u.id, u.employerId, b.seconds ?? 60, b.reason);
      case "skip": return skipSlot(c, bid.id, u.id, u.employerId, b.reason);
      case "close": return closeBid(c, bid.id, u.id, u.employerId, b.reason);
      case "archive": return archiveBid(c, bid.id, u.id, u.employerId, b.reason);
      case "assign":
        if (!b.bidderId) throw new BidError("bad_input", "Choose a person", 400);
        return adminAssign(c, { bidId: bid.id, employerId: u.employerId, actor: u.id, bidderId: b.bidderId, lineId: b.lineId ?? null, reason: b.reason });
    }
  });
  return Response.json({ ok: true, result: out ?? null });
});
