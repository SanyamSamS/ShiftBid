"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useT, type Lang } from "./i18n";
import { fmtDateTime, fmtTime } from "./ui";

export type Status = {
  id: string;
  name: string;
  groupCode: string;
  state: string;
  timezone: string;
  now: string;
  slotSeconds: number;
  pausedAt: string | null;
  current: { rank: number; name: string; slotStart: string; slotEnd: string | null; done: boolean } | null;
  upcoming: { rank: number; name: string; slotStart: string }[];
  counts: { lines: number; taken: number; bidders: number; assigned: number };
  firstSlotAt: string | null;
  lastSlotAt: string | null;
};

export type BidderRow = {
  id: string;
  rank: number;
  name: string;
  empNo?: string;
  seniorityDate: string;
  slotStart: string | null;
  lineNo: number | null;
  method: string | null;
  proxy: boolean;
  quals?: string[];
  restrictions?: string[];
  notes?: string;
  bilingual?: boolean;
};

export function bidderState(b: BidderRow, st: Status): "done" | "now" | "missed" | "waiting" {
  if (b.lineNo != null) return "done";
  if (st.current && b.rank === st.current.rank && (st.state === "active" || st.state === "paused")) return "now";
  if (st.state === "completed" || st.state === "archived") return "missed";
  if (st.current && b.slotStart && b.slotStart < st.current.slotStart) return "missed";
  return "waiting";
}

export function StatePill({ s }: { s: ReturnType<typeof bidderState> }) {
  const { t } = useT();
  const map = { done: ["open", "Done"], now: ["live", "Choosing"], missed: ["warn", "Missed"], waiting: ["taken", "Waiting"] } as const;
  return <span className={`pill ${map[s][0]}`}>{t(map[s][1])}</span>;
}

const PAGE = 100;

/** The seniority order with each person's status. Scrolls to the person choosing now. */
export function SeniorityList(p: {
  bidders: BidderRow[]; status: Status; highlightRank: number | null; tz: string; lang: Lang;
  showEmp?: boolean; action?: (b: BidderRow) => React.ReactNode;
}) {
  const { t } = useT();
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const curRef = useRef<HTMLDivElement | null>(null);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? p.bidders.filter((b) => b.name.toLowerCase().includes(s) || String(b.rank) === s || b.empNo?.startsWith(s) || String(b.lineNo ?? "") === s) : p.bidders;
  }, [p.bidders, q]);
  // Open on the people around whoever is choosing now; earlier ones are one tap away.
  const curIdx = p.status.current ? list.findIndex((b) => b.rank === p.status.current!.rank) : -1;
  const [back, setBack] = useState(0);
  const start = q ? 0 : Math.max(0, curIdx - 5 - back);
  const shown = list.slice(start, start + limit + back);
  useEffect(() => {
    curRef.current?.scrollIntoView({ block: "center" });
  }, [curIdx]);
  return (
    <>
      <input className="input" type="search" placeholder={t("Search name")} aria-label={t("Search name")} value={q} onChange={(e) => setQ(e.target.value)} />
      {start > 0 && <button type="button" className="btn block small" onClick={() => setBack(back + PAGE)}>{t("Show more")} ↑ ({start})</button>}
      <div className="card" style={{ padding: "4px 14px", gap: 0 }}>
        <div className="divide">
          {shown.map((b) => {
            const s = bidderState(b, p.status);
            return (
              <div
                key={b.id}
                ref={s === "now" ? curRef : undefined}
                className="item"
                style={b.rank === p.highlightRank ? { background: "var(--blue-soft)", margin: "0 -14px", padding: "10px 14px" } : undefined}
              >
                <span className="num faint" style={{ width: 48, flex: "0 0 auto" }}>#{b.rank}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{b.name}{b.rank === p.highlightRank ? ` (${t("You")})` : ""}</div>
                  <div className="small faint num">
                    {p.showEmp && b.empNo ? `${b.empNo} · ` : ""}
                    {b.seniorityDate}
                    {b.slotStart ? ` · ${p.status.state === "draft" ? "" : fmtTime(b.slotStart, p.tz, p.lang)}` : ""}
                    {b.proxy ? " · P" : ""}
                  </div>
                  {p.showEmp && (b.quals?.length || b.notes) ? <div className="small faint">{b.quals?.join(" ")} {b.notes}</div> : null}
                </div>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                  {b.lineNo != null ? <span className="pill open num">{t("Line")} {b.lineNo}</span> : <StatePill s={s} />}
                  {b.method && b.method !== "picked" && <span className="small faint">{t(b.method)}</span>}
                </div>
                {p.action?.(b)}
              </div>
            );
          })}
        </div>
      </div>
      {start + shown.length < list.length && <button type="button" className="btn block" onClick={() => setLimit(limit + PAGE * 2)}>{t("Show more")} ({list.length - start - shown.length})</button>}
      {p.status.firstSlotAt && <p className="small faint center">{t("First slot")}: {fmtDateTime(p.status.firstSlotAt, p.tz, p.lang)}</p>}
    </>
  );
}
