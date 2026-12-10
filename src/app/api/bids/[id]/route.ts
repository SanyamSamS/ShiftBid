import { z } from "zod";
import { bidFor } from "@/lib/access";
import { api, body } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { pool, tx } from "@/lib/db";
import { updateSettings } from "@/lib/engine";
import { bidStatus } from "@/lib/views";

export const GET = api(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const bid = await bidFor(u, (await ctx.params).id);
  const status = await bidStatus(pool(), bid.id);
  let settings = null;
  if (u.role !== "employee") {
    const s = (
      await pool().query(
        `select timezone, first_slot_at, slot_seconds, to_char(day_start, 'HH24:MI') as day_start, to_char(day_end, 'HH24:MI') as day_end,
                array(select to_char(d, 'YYYY-MM-DD') from unnest(bid_dates) d) as bid_dates, public_token, public_enabled
           from bids where id = $1`,
        [bid.id],
      )
    ).rows[0];
    settings = {
      timezone: s.timezone, firstSlotAt: s.first_slot_at?.toISOString() ?? null, slotSeconds: s.slot_seconds,
      dayStart: s.day_start, dayEnd: s.day_end, bidDates: s.bid_dates, publicToken: s.public_token, publicEnabled: s.public_enabled,
    };
  }
  return Response.json({ status, settings, role: u.role });
});

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const S = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  groupCode: z.string().trim().min(1).max(40).optional(),
  timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC", "Unknown time zone").optional(),
  firstSlotAt: z.string().datetime({ offset: true }).nullable().optional(),
  slotSeconds: z.number().int().min(15).max(3600).optional(),
  dayStart: hhmm.optional(),
  dayEnd: hhmm.optional(),
  bidDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(60).optional(),
  publicEnabled: z.boolean().optional(),
});

export const PATCH = api(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const u = await requireUser("admin");
  const bid = await bidFor(u, (await ctx.params).id);
  const s = await body(req, S);
  await tx((c) => updateSettings(c, bid.id, u.id, u.employerId, s));
  return Response.json({ ok: true });
});
