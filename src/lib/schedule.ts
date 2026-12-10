import { DateTime } from "luxon";

export type ScheduleConfig = {
  timezone: string;
  slotSeconds: number;
  dayStart: string; // "08:00" or "08:00:00"
  dayEnd: string;
  bidDates: string[]; // ISO dates in the bid's timezone; empty means every day
};

function hm(s: string): { hour: number; minute: number } {
  const [h, m] = s.split(":").map(Number);
  return { hour: h, minute: m || 0 };
}

/**
 * Moves t to the first moment a whole slot fits: inside the daily window, on a
 * bidding date. Past the last listed date it carries on day by day, so nobody
 * is ever left without a slot.
 */
export function nextFit(t: DateTime, cfg: ScheduleConfig): DateTime {
  const dates = [...cfg.bidDates].sort();
  const lastDate = dates.at(-1);
  let cur = t.setZone(cfg.timezone);
  for (let guard = 0; guard < 4000; guard++) {
    const day = cur.toISODate()!;
    const allowed = dates.length === 0 || dates.includes(day) || (lastDate !== undefined && day > lastDate);
    const open = cur.set({ ...hm(cfg.dayStart), second: 0, millisecond: 0 });
    const close = cur.set({ ...hm(cfg.dayEnd), second: 0, millisecond: 0 });
    if (allowed) {
      const start = cur < open ? open : cur;
      if (start.plus({ seconds: cfg.slotSeconds }) <= close) return start;
    }
    cur = cur.plus({ days: 1 }).set({ ...hm(cfg.dayStart), second: 0, millisecond: 0 });
  }
  throw new Error("Could not fit a slot: check the daily window and slot length");
}

/** Start times for `count` consecutive slots, the first at or after `from`. */
export function layoutSlots(from: DateTime, count: number, cfg: ScheduleConfig): DateTime[] {
  const out: DateTime[] = [];
  let t = from;
  for (let i = 0; i < count; i++) {
    const s = nextFit(t, cfg);
    out.push(s);
    t = s.plus({ seconds: cfg.slotSeconds });
  }
  return out;
}
