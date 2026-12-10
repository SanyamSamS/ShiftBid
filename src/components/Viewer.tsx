"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LangButton, LangProvider, useT } from "./i18n";
import {
  areaCodes, fetchJson, fmtCountdown, fmtTime, Icons, LineCard, matchLine, Segs, TabBar, TopBar, useLive, useServerClock, useTick, type LineData,
} from "./ui";
import { SeniorityList, type BidderRow, type Status } from "./shared";

export default function ViewerPage() {
  return (
    <LangProvider>
      <Viewer />
    </LangProvider>
  );
}

/** Public, no sign-in: the lines, the seniority order with full names, and who is choosing now and next. */
function Viewer() {
  const { token } = useParams<{ token: string }>();
  const { t, lang } = useT();
  const [tab, setTab] = useState<"now" | "lines" | "order">("now");
  const live = useLive(
    useCallback(() => fetchJson<{ status: Status; lines: LineData[]; bidders: BidderRow[] }>(`/api/view/${token}`), [token]),
    `/api/view/${token}/events`,
    30_000,
  );
  const now = useServerClock(live.data?.status.now);
  useTick(1000);
  const st = live.data?.status;
  const end = st?.current?.slotEnd ? new Date(st.current.slotEnd).getTime() : null;
  const reload = live.reload;
  useEffect(() => {
    if (!end || st?.state !== "active") return;
    const ms = end - now() + 250 + Math.random() * 1500;
    if (ms <= 0) return;
    const tm = setTimeout(reload, ms);
    return () => clearTimeout(tm);
  }, [end, st?.state, now, reload]);

  if (!live.data || !st) {
    return (
      <div className="app">
        <TopBar title="ShiftBid" sub={t("Public view")} right={<LangButton />} />
        <main className="main"><div className="wrap">{live.error ? <div className="banner err">{live.error}</div> : <p className="muted">{t("Loading…")}</p>}</div></main>
      </div>
    );
  }
  const { lines, bidders } = live.data;
  const remaining = end ? end - now() : null;
  return (
    <div className="app">
      <TopBar title="ShiftBid" sub={`${st.groupCode} · ${st.name} · ${t("Public view")}`} right={<LangButton />} />
      <main className="main">
        <div className="wrap">
          {live.offline && <div className="banner warn">{t("Offline. Retrying…")}</div>}
          {tab === "now" && (
            <>
              {st.state === "paused" && <div className="banner warn">{t("Bidding is paused")}. {t("The clock is stopped. Your time is kept.")}</div>}
              {st.state === "published" && <div className="banner info">{t("Bidding has not started")}</div>}
              {(st.state === "completed" || st.state === "archived") && <div className="banner info">{t("Bidding is closed")}</div>}
              {st.current && (st.state === "active" || st.state === "paused") && (
                <section className="hero" aria-live="polite">
                  <div className="small">{t("Bidding now")} · #{st.current.rank}</div>
                  <div className="h1" style={{ fontSize: 26 }}>{st.current.name}</div>
                  {remaining != null && st.state === "active" && <div className="big">{fmtCountdown(remaining)}</div>}
                </section>
              )}
              {st.upcoming.length > 0 && (
                <section className="card">
                  <h2 className="h2">{t("Up next")}</h2>
                  <div className="divide">
                    {st.upcoming.map((u) => (
                      <div key={u.rank} className="item">
                        <span className="num faint" style={{ width: 48 }}>#{u.rank}</span>
                        <span style={{ flex: 1, fontWeight: 600 }}>{u.name}</span>
                        <span className="num faint small">{fmtTime(u.slotStart, st.timezone, lang)}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <div className="grid3">
                <div className="stat"><b>{st.counts.lines - st.counts.taken}</b><span>{t("Open")}</span></div>
                <div className="stat"><b>{st.counts.taken}</b><span>{t("Taken")}</span></div>
                <div className="stat"><b>{st.counts.bidders}</b><span>{t("People")}</span></div>
              </div>
              <p className="small faint center">{t("No sign-in needed. Updates live.")}</p>
            </>
          )}
          {tab === "lines" && <ViewerLines lines={lines} />}
          {tab === "order" && <SeniorityList bidders={bidders} status={st} highlightRank={null} tz={st.timezone} lang={lang} />}
        </div>
      </main>
      <TabBar
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "now", label: t("Now"), icon: Icons.live },
          { id: "lines", label: t("Lines"), icon: Icons.lines },
          { id: "order", label: t("Seniority"), icon: Icons.people },
        ]}
      />
    </div>
  );
}

export function ViewerLines({ lines }: { lines: LineData[] }) {
  const { t } = useT();
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"open" | "taken" | "all">("open");
  const [area, setArea] = useState<string | null>(null);
  const [limit, setLimit] = useState(60);
  const areas = useMemo(() => areaCodes(lines), [lines]);
  const list = lines.filter((l) => (show === "all" || (show === "open" ? !l.holder : !!l.holder)) && (!area || l.days.some((d) => d.area === area)) && matchLine(l, q));
  return (
    <>
      <input className="input" type="search" placeholder={t("Search line, time or area")} aria-label={t("Search line, time or area")} value={q} onChange={(e) => setQ(e.target.value)} />
      <Segs label={t("Lines")} value={show} onChange={setShow} options={[{ id: "open", label: `${t("Open")} (${lines.filter((l) => !l.holder).length})` }, { id: "taken", label: t("Taken") }, { id: "all", label: t("All") }]} />
      {areas.length > 1 && (
        <div className="chips">
          <button type="button" className={`chip${area === null ? " on" : ""}`} onClick={() => setArea(null)}>{t("All")}</button>
          {areas.map((a) => <button key={a} type="button" className={`chip${area === a ? " on" : ""}`} onClick={() => setArea(area === a ? null : a)}>{a}</button>)}
        </div>
      )}
      <div className="list">
        {list.slice(0, limit).map((l) => <LineCard key={l.id} line={l} />)}
        {list.length === 0 && <p className="muted center">{t("No lines match.")}</p>}
        {list.length > limit && <button type="button" className="btn block" onClick={() => setLimit(limit + 120)}>{t("Show more")} ({list.length - limit})</button>}
      </div>
    </>
  );
}
