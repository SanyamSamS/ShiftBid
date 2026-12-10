import { afterAll, describe, expect, it } from "vitest";
import { verifyChain } from "@/lib/audit";
import { pool, tx } from "@/lib/db";
import { adminAssign, closeBid, extendSlot, pauseBid, pickLine, resumeBid, setFavourites, skipSlot } from "@/lib/engine";
import { bidStatus } from "@/lib/views";
import { LINES, bidder, line, makeBid, people, setSlots } from "./helpers";

afterAll(async () => {
  await pool().end();
});

const pick = (bidId: string, lineId: string, actorUserId: string, requestKey: string, forBidderId?: string) =>
  tx((c) => pickLine(c, { bidId, lineId, actorUserId, requestKey, forBidderId }));

describe("picking", () => {
  it("lets the person whose slot is open pick, once", async () => {
    const { bidId } = await makeBid(LINES, people(3));
    await setSlots(bidId, [-10, 50, 110]);
    const b1 = await bidder(bidId, 1);
    const r = await pick(bidId, await line(bidId, 3), b1.user_id, "k1");
    expect(r).toMatchObject({ lineNo: 3, method: "picked", repeated: false });
    // Same request again (a double tap or a retry on a bad connection): same answer, no second pick.
    expect(await pick(bidId, await line(bidId, 3), b1.user_id, "k1")).toMatchObject({ lineNo: 3, repeated: true });
    await expect(pick(bidId, await line(bidId, 1), b1.user_id, "k2")).rejects.toMatchObject({ code: "already_assigned" });
  });

  it("refuses a pick before the slot opens", async () => {
    const { bidId } = await makeBid(LINES, people(3));
    await setSlots(bidId, [-10, 50, 110]);
    const b2 = await bidder(bidId, 2);
    await expect(pick(bidId, await line(bidId, 1), b2.user_id, "x")).rejects.toMatchObject({ code: "slot_not_open" });
  });

  it("marks a pick after the slot ended as late, from what's left", async () => {
    const { bidId } = await makeBid(LINES, people(3));
    await setSlots(bidId, [-130, -70, -10]);
    const b1 = await bidder(bidId, 1);
    const b3 = await bidder(bidId, 3);
    await pick(bidId, await line(bidId, 1), b3.user_id, "a");
    await expect(pick(bidId, await line(bidId, 1), b1.user_id, "b")).rejects.toMatchObject({ code: "line_taken" });
    expect(await pick(bidId, await line(bidId, 4), b1.user_id, "c")).toMatchObject({ method: "late" });
  });

  it("gives a line to exactly one person when many pick it at the same moment", async () => {
    const n = 25;
    const { bidId } = await makeBid(LINES, people(n));
    await setSlots(bidId, Array.from({ length: n }, (_, i) => -1000 + i)); // all slots open
    const target = await line(bidId, 1);
    const users = await Promise.all(Array.from({ length: n }, (_, i) => bidder(bidId, i + 1)));
    const results = await Promise.allSettled(users.map((u, i) => pick(bidId, target, u.user_id, `race-${i}`)));
    const ok = results.filter((r) => r.status === "fulfilled");
    const taken = results.filter((r) => r.status === "rejected" && (r.reason as { code?: string }).code === "line_taken");
    expect(ok).toHaveLength(1);
    expect(taken).toHaveLength(n - 1);
    const rows = (await pool().query("select count(*)::int as n from assignments where line_id = $1", [target])).rows[0].n;
    expect(rows).toBe(1);
  });

  it("keeps one line per person when they tap two lines at once", async () => {
    const { bidId } = await makeBid(LINES, people(2));
    await setSlots(bidId, [-10, 50]);
    const b1 = await bidder(bidId, 1);
    const res = await Promise.allSettled([pick(bidId, await line(bidId, 1), b1.user_id, "p"), pick(bidId, await line(bidId, 3), b1.user_id, "q")]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("checks qualifications and HBS restrictions", async () => {
    const csv = "Emp#,Name,Qual,Sign/Notes,Sen date\n100001,Ann Able,TB,,1980-01-01\n100002,Bob Best,HBS,Can Not Bid HBS Line,1981-01-01\n";
    const { bidId } = await makeBid(LINES, csv);
    await setSlots(bidId, [-100, -10]);
    const b1 = await bidder(bidId, 1);
    const b2 = await bidder(bidId, 2);
    await expect(pick(bidId, await line(bidId, 5), b1.user_id, "a")).rejects.toMatchObject({ code: "ineligible" });
    await expect(pick(bidId, await line(bidId, 2), b2.user_id, "b")).rejects.toMatchObject({ code: "ineligible" });
  });

  it("lets a proxy pick for the person they stand in for, and nobody else", async () => {
    const { bidId } = await makeBid(LINES, people(3, { 3: "P - 100001" }));
    await setSlots(bidId, [-200, -100, -10]);
    const b1 = await bidder(bidId, 1);
    const b2 = await bidder(bidId, 2);
    const b3 = await bidder(bidId, 3);
    expect(await pick(bidId, await line(bidId, 4), b1.user_id, "p1", b3.id)).toMatchObject({ method: "proxy", lineNo: 4 });
    await expect(pick(bidId, await line(bidId, 1), b1.user_id, "p2", b2.id)).rejects.toMatchObject({ code: "not_proxy" });
  });
});

describe("admin controls", () => {
  it("blocks picks while paused and keeps the time left on resume", async () => {
    const { bidId, admin, employerId } = await makeBid(LINES, people(3));
    await setSlots(bidId, [-20, 40, 100]);
    await tx((c) => pauseBid(c, bidId, admin, employerId, "Network outage"));
    const b1 = await bidder(bidId, 1);
    await expect(pick(bidId, await line(bidId, 1), b1.user_id, "x")).rejects.toMatchObject({ code: "paused" });
    await new Promise((r) => setTimeout(r, 1200));
    await tx((c) => resumeBid(c, bidId, admin, employerId, "Back up"));
    const st = await bidStatus(pool(), bidId);
    expect(st.current?.rank).toBe(1);
    const left = new Date(st.current!.slotEnd!).getTime() - new Date(st.now).getTime();
    expect(left).toBeGreaterThan(37_000); // about 40 s were left when paused
    expect(left).toBeLessThan(41_000);
  });

  it("requires a reason", async () => {
    const { bidId, admin, employerId } = await makeBid(LINES, people(2));
    await expect(tx((c) => pauseBid(c, bidId, admin, employerId, " "))).rejects.toMatchObject({ code: "reason_required" });
  });

  it("extends the current slot by moving everyone after it", async () => {
    const { bidId, admin, employerId } = await makeBid(LINES, people(3));
    await setSlots(bidId, [-20, 40, 100]);
    const before = (await pool().query("select slot_start from bidders where bid_id = $1 and rank = 2", [bidId])).rows[0].slot_start as Date;
    await tx((c) => extendSlot(c, bidId, admin, employerId, 60, "Phone died"));
    const after = (await pool().query("select slot_start from bidders where bid_id = $1 and rank = 2", [bidId])).rows[0].slot_start as Date;
    expect(Math.round((after.getTime() - before.getTime()) / 1000)).toBe(60);
  });

  it("skips to the next person now", async () => {
    const { bidId, admin, employerId } = await makeBid(LINES, people(3));
    await setSlots(bidId, [-20, 40, 100]);
    await tx((c) => skipSlot(c, bidId, admin, employerId, "Asked to skip"));
    expect((await bidStatus(pool(), bidId)).current?.rank).toBe(2);
  });

  it("corrects and rolls back with a reason", async () => {
    const { bidId, admin, employerId } = await makeBid(LINES, people(2));
    await setSlots(bidId, [-20, 40]);
    const b1 = await bidder(bidId, 1);
    await pick(bidId, await line(bidId, 1), b1.user_id, "a");
    const l3 = await line(bidId, 3);
    await tx((c) => adminAssign(c, { bidId, employerId, actor: admin, bidderId: b1.id, lineId: l3, reason: "Wrong tap, union agreed" }));
    let r = (await pool().query("select line_id, method from assignments where bidder_id = $1", [b1.id])).rows[0];
    expect(r.method).toBe("admin");
    await tx((c) => adminAssign(c, { bidId, employerId, actor: admin, bidderId: b1.id, lineId: null, reason: "Roll back" }));
    r = (await pool().query("select count(*)::int as n from assignments where bidder_id = $1", [b1.id])).rows[0];
    expect(r.n).toBe(0);
  });

  it("closes the bid: favourites first, then the lowest open line, then exceptions", async () => {
    const { bidId, admin, employerId } = await makeBid(LINES, people(7));
    await setSlots(bidId, [-600, -500, -400, -300, -200, -100, -10]);
    const b1 = await bidder(bidId, 1);
    const b2 = await bidder(bidId, 2);
    await pick(bidId, await line(bidId, 3), b1.user_id, "a");
    await tx(async (c) => setFavourites(c, bidId, b2.user_id, [await line(bidId, 3), await line(bidId, 5)]));
    const out = await tx((c) => closeBid(c, bidId, admin, employerId, "End of bid"));
    expect(out.autoAssigned).toBe(4);
    expect(out.exceptions).toEqual([6, 7]);
    const lineOf = async (rank: number) =>
      (await pool().query("select l.line_no from assignments a join lines l on l.id = a.line_id join bidders b on b.id = a.bidder_id where b.bid_id = $1 and b.rank = $2", [bidId, rank])).rows[0]?.line_no;
    expect(await lineOf(2)).toBe(5); // line 3 was taken, so the next favourite
    expect(await lineOf(3)).toBe(1); // lowest open line
  });
});

describe("record", () => {
  it("chains every entry and refuses edits", async () => {
    const { bidId } = await makeBid(LINES, people(2));
    await setSlots(bidId, [-20, 40]);
    const b1 = await bidder(bidId, 1);
    await pick(bidId, await line(bidId, 1), b1.user_id, "a");
    const v = await verifyChain(pool(), bidId);
    expect(v.brokenAt).toBeNull();
    expect(v.entries).toBeGreaterThanOrEqual(5);
    await expect(pool().query("update audit_log set reason = 'x' where bid_id = $1", [bidId])).rejects.toThrow(/append-only/);
    await expect(pool().query("delete from audit_log where bid_id = $1", [bidId])).rejects.toThrow(/append-only/);
  });
});
