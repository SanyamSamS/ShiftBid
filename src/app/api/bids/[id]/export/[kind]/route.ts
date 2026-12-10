import { bidFor } from "@/lib/access";
import { api, csvResponse } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { pool } from "@/lib/db";
import { BidError } from "@/lib/engine";
import { activationCsv, auditCsv, bidSheetCsv, seniorityCsv } from "@/lib/exports";

export const GET = api(async (_req, ctx: { params: Promise<{ id: string; kind: string }> }) => {
  const { id, kind } = await ctx.params;
  const u = await requireUser("admin", "union");
  const bid = await bidFor(u, id);
  const db = pool();
  const base = bid.name.replace(/\s+/g, "-");
  switch (kind) {
    case "bid-sheet": return csvResponse(`${base}-bid-sheet.csv`, await bidSheetCsv(db, bid.id));
    case "seniority": return csvResponse(`${base}-seniority.csv`, await seniorityCsv(db, bid.id, bid.timezone));
    case "audit": return csvResponse(`${base}-audit.csv`, await auditCsv(db, bid.id));
    case "activation":
      if (u.role !== "admin") throw new BidError("forbidden", "Admins only", 403);
      return csvResponse(`${base}-activation-codes.csv`, await activationCsv(db, bid.id));
  }
  throw new BidError("not_found", "Unknown export", 404);
});
