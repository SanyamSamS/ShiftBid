import { z } from "zod";
import { bidFor } from "@/lib/access";
import { api, body } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { tx } from "@/lib/db";
import { parseLinesCsv, parseSeniorityCsv, rankBidders } from "@/lib/importer";
import { saveLines, saveSeniority } from "@/lib/importdb";

const S = z.object({ kind: z.enum(["lines", "seniority"]), text: z.string().max(10_000_000), commit: z.boolean() });

/** Checks a file and shows what would be imported; with commit, saves it if it has no errors. */
export const POST = api(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser("admin");
  const bid = await bidFor(u, (await ctx.params).id);
  const b = await body(req, S);
  if (b.kind === "lines") {
    const p = parseLinesCsv(b.text);
    const preview = { count: p.lines.length, errors: p.errors.slice(0, 200), warnings: p.warnings.slice(0, 200), sample: p.lines.slice(0, 5) };
    if (!b.commit || p.errors.length) return Response.json({ ...preview, saved: false });
    const r = await tx((c) => saveLines(c, { bidId: bid.id, employerId: u.employerId, actor: u.id, lines: p.lines, fileText: b.text }));
    return Response.json({ ...preview, saved: true, result: r });
  }
  const p = parseSeniorityCsv(b.text);
  const ranked = rankBidders(p.bidders);
  const preview = {
    count: p.bidders.length, errors: p.errors.slice(0, 200), warnings: p.warnings.slice(0, 200),
    sample: ranked.slice(0, 8).map((x, i) => ({ rank: i + 1, empNo: x.empNo, name: `${x.firstName} ${x.lastName}`.trim(), seniorityDate: x.seniorityDate, quals: x.quals, proxy: x.proxyEmpNo, restrictions: x.restrictions })),
  };
  if (!b.commit || p.errors.length) return Response.json({ ...preview, saved: false });
  const r = await tx((c) => saveSeniority(c, { bidId: bid.id, employerId: u.employerId, actor: u.id, bidders: p.bidders, fileText: b.text }));
  return Response.json({ ...preview, saved: true, result: r });
});
