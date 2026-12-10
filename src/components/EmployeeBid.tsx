"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ineligibleReason } from "@/lib/rules";
import { LangButton, LangProvider, useT } from "./i18n";
import {
  areaCodes, fetchJson, fmtCountdown, fmtDateTime, fmtTime, Icons, LineCard, matchLine, newKey, Segs, Sheet, SignOut,
  TabBar, TopBar, useLive, useServerClock, useTick, type LineData,
} from "./ui";
import { SeniorityList, type BidderRow, type Status } from "./shared";

type Me = {
  bidder: { id: string; rank: number; slotStart: string | null; slotEnd: string | null; quals: string[]; restrictions: string[] } | null;
  assignment: { lineNo: number; lineId: string; method: string } | null;
  favourites: string[];
  proxyFor: { bidderId: string; rank: number; name: string; slotStart: string | null; slotEnd: string | null; lineNo: number | null; quals: string[]; restrictions: string[] }[];
};
type Tab = "home" | "lines" | "favs" | "order";

/** The person a pick is for: the user, or someone they hold a proxy for. */
type Actor = { bidderId: string; rank: number; name: string | null; slotStart: string | null; slotEnd: string | null; lineNo: number | null; quals: string[]; restrictions: string[] };

export default function EmployeeBidPage() {
  return (
    <LangProvider>
      <EmployeeBid />
    </LangProvider>
  );
}

function EmployeeBid() {
  const { id } = useParams<{ id: string }>();
  const { t, lang } = useT();
  const [tab, setTab] = useState<Tab>("home");
  const live = useLive(
    useCallback(async () => {
      const [s, l, m, b] = await Promise.all([
        fetchJson<{ status: Status }>(`/api/bids/${id}`),
        fetchJson<{ lines: LineData[] }>(`/api/bids/${id}/lines`),
        fetchJson<Me>(`/api/bids/${id}/me`),
        fetchJson<{ bidders: BidderRow[] }>(`/api/bids/${id}/bidders`),
      ]);
      return { status: s.status, lines: l.lines, me: m, bidders: b.bidders };
    }, [id]),
    `/api/bids/${id}/events`,
  );
  const now = useServerClock(live.data?.status.now);
  useTick(1000);
  const [actingFor, setActingFor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<LineData | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [localFavs, setFavs] = useState<string[] | null>(null);

  const d = live.data;
  const favs = localFavs ?? d?.me.favourites ?? null;

  const actor: Actor | null = useMemo(() => {
    if (!d) return null;
    if (actingFor) {
      const p = d.me.proxyFor.find((x) => x.bidderId === actingFor);
      if (p) return { ...p, name: p.name };
    }
    const b = d.me.bidder;
    return b ? { bidderId: b.id, rank: b.rank, name: null, slotStart: b.slotStart, slotEnd: b.slotEnd, lineNo: d.me.assignment?.lineNo ?? null, quals: b.quals, restrictions: b.restrictions } : null;
  }, [d, actingFor]);

  // Ask for fresh status the moment a slot ends.
  const st = d?.status;
  const curEnd = st?.current?.slotEnd ? new Date(st.current.slotEnd).getTime() : null;
  const reload = live.reload;
  useEffect(() => {
    if (!curEnd || st?.state !== "active") return;
    const ms = curEnd - now() + 250;
    if (ms <= 0) return;
    const tm = setTimeout(reload, ms);
    return () => clearTimeout(tm);
  }, [curEnd, st?.state, now, reload]);

  if (!d || !st) {
    return <Shell sub="">{live.error ? <div className="banner err">{live.error}</div> : <p className="muted">{t("Loading…")}</p>}</Shell>;
  }

  const nowMs = now();
  const slotOpen = !!actor?.slotStart && new Date(actor.slotStart).getTime() <= nowMs;
  const slotOver = !!actor?.slotEnd && new Date(actor.slotEnd).getTime() <= nowMs;
  const hasLine = actor?.lineNo != null;
  const canPickNow = st.state === "active" && slotOpen && !hasLine;
  const myTurn = canPickNow && !slotOver;
  const remaining = actor?.slotEnd ? new Date(actor.slotEnd).getTime() - nowMs : 0;

  async function pick(line: LineData) {
    if (!actor) return;
    try {
      const r = await fetchJson<{ lineNo: number }>(`/api/bids/${id}/pick`, {
        method: "POST",
        json: { lineId: line.id, requestKey: newKey(), ...(actingFor ? { forBidderId: actingFor } : {}) },
      });
      setToast({ kind: "ok", text: `${t("You picked line")} ${r.lineNo}` });
      setTab("home");
    } catch (e) {
      setToast({ kind: "err", text: (e as Error).message });
    }
    setConfirm(null);
    void live.reload();
  }

  async function saveFavs(next: string[]) {
    setFavs(next);
    try {
      await fetchJson(`/api/bids/${id}/favourites`, { method: "PUT", json: { lineIds: next } });
    } catch (e) {
      setToast({ kind: "err", text: (e as Error).message });
    }
  }
  const toggleFav = (lineId: string) => {
    const f = favs ?? [];
    void saveFavs(f.includes(lineId) ? f.filter((x) => x !== lineId) : [...f, lineId]);
  };

  const sub = `${st.groupCode} · ${st.name}`;
  const pillText = myTurn ? `${t("Your slot")} · ${fmtCountdown(remaining)}` : null;

  return (
    <Shell
      sub={sub}
      pill={pillText}
      tabs={
        <TabBar
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "home", label: t("Home"), icon: Icons.home },
            { id: "lines", label: t("Lines"), icon: Icons.lines },
            { id: "favs", label: t("Favourites"), icon: Icons.star },
            { id: "order", label: t("Order"), icon: Icons.people },
          ]}
        />
      }
    >
      {live.offline && <div className="banner warn">{t("Offline. Retrying…")}</div>}
      {toast && (
        <div className={`banner ${toast.kind}`} role="status" onClick={() => setToast(null)}>
          {toast.text}
        </div>
      )}
      {d.me.proxyFor.length > 0 && (
        <label className="field">
          {t("Picking for")}
          <select className="input" value={actingFor ?? ""} onChange={(e) => setActingFor(e.target.value || null)}>
            {d.me.bidder && <option value="">{t("Me")} (#{d.me.bidder.rank})</option>}
            {d.me.proxyFor.map((p) => (
              <option key={p.bidderId} value={p.bidderId}>
                #{p.rank} {p.name}{p.lineNo ? ` · ${t("Line")} ${p.lineNo}` : ""}
              </option>
            ))}
          </select>
        </label>
      )}

      {tab === "home" && (
        <Home
          st={st}
          actor={actor}
          nowMs={nowMs}
          myTurn={myTurn}
          late={canPickNow && slotOver}
          remaining={remaining}
          openCount={st.counts.lines - st.counts.taken}
          goLines={() => setTab("lines")}
          proxyName={actingFor ? actor?.name ?? null : null}
          ahead={actor?.slotStart ? d.bidders.filter((b) => b.slotStart && b.slotStart > (st.current?.slotStart ?? "") && b.slotStart < actor.slotStart!).length : 0}
        />
      )}
      {tab === "lines" && (
        <LinesTab
          lines={d.lines}
          actor={actor}
          canPick={canPickNow}
          favs={favs ?? []}
          onStar={actingFor ? undefined : toggleFav}
          onPick={setConfirm}
          mineRank={actor?.rank ?? null}
        />
      )}
      {tab === "favs" && (
        <FavsTab lines={d.lines} favs={favs ?? []} save={saveFavs} actor={actor} canPick={canPickNow} onPick={setConfirm} />
      )}
      {tab === "order" && <SeniorityList bidders={d.bidders} status={st} highlightRank={actor?.rank ?? null} tz={st.timezone} lang={lang} />}

      {confirm && (
        <Sheet title={`${t("Pick this line?")} ${t("Line")} ${confirm.lineNo}`} onClose={() => setConfirm(null)}>
          {actingFor && actor?.name && <div className="banner info">{t("Picking for")} #{actor.rank} {actor.name}</div>}
          <LineCard line={confirm} />
          <p className="small muted" style={{ margin: 0 }}>{t("This is final. Only an administrator can change it.")}</p>
          <button type="button" className="btn primary block" onClick={() => pick(confirm)}>{t("Yes, pick it")}</button>
          <button type="button" className="btn block" onClick={() => setConfirm(null)}>{t("Cancel")}</button>
        </Sheet>
      )}
    </Shell>
  );
}

function Shell({ sub, pill, children, tabs }: { sub: string; pill?: string | null; children: React.ReactNode; tabs?: React.ReactNode }) {
  return (
    <div className="app">
      <TopBar
        title="ShiftBid"
        sub={sub}
        right={
          <>
            {pill && <span className="pill live num" style={{ padding: "6px 10px" }}>{pill}</span>}
            <LangButton />
          </>
        }
      />
      <main className="main">
        <div className="wrap">{children}</div>
      </main>
      {tabs}
    </div>
  );
}

function Home(p: {
  st: Status; actor: Actor | null; nowMs: number; myTurn: boolean; late: boolean; remaining: number; openCount: number;
  goLines: () => void; proxyName: string | null; ahead: number;
}) {
  const { t, lang } = useT();
  const { st, actor } = p;
  const curRemaining = st.current?.slotEnd ? new Date(st.current.slotEnd).getTime() - p.nowMs : null;
  return (
    <>
      {!actor && <div className="banner warn">{t("Not on this list")}</div>}
      {st.state === "paused" && (
        <section className="hero gray" aria-live="polite">
          <div className="h1">{t("Bidding is paused")}</div>
          <div className="small">{t("The clock is stopped. Your time is kept.")}</div>
        </section>
      )}
      {actor && actor.lineNo != null && (
        <section className="hero green" aria-live="polite">
          {p.proxyName && <div className="small">{p.proxyName}</div>}
          <div className="small">{t("You have line")}</div>
          <div className="big">{actor.lineNo}</div>
        </section>
      )}
      {actor && actor.lineNo == null && p.myTurn && (
        <section className="hero" aria-live="polite">
          <div className="small">#{actor.rank}{p.proxyName ? ` · ${p.proxyName}` : ""}</div>
          <div className="h1">{t("It's your turn to pick")}</div>
          <div className="row" style={{ alignItems: "baseline" }}>
            <div className="big">{fmtCountdown(p.remaining)}</div>
            <div className="small">{t("left in your slot")}</div>
          </div>
          <button type="button" className="btn white block" onClick={p.goLines}>{t("See open lines")}</button>
          <div className="small">{t("Missed it? You can still pick later from what's left.")}</div>
        </section>
      )}
      {actor && actor.lineNo == null && p.late && (
        <section className="hero amber" aria-live="polite">
          <div className="h1">{t("Your slot has passed. You can still pick from what's left.")}</div>
          <button type="button" className="btn white block" onClick={p.goLines}>{t("Pick a line now")}</button>
        </section>
      )}
      {actor && actor.lineNo == null && !p.myTurn && !p.late && st.state !== "completed" && st.state !== "archived" && (
        <section className="card">
          <div className="small muted">{t("Your slot")} · #{actor.rank}{p.proxyName ? ` · ${p.proxyName}` : ""}</div>
          <div className="h1">{fmtDateTime(actor.slotStart, st.timezone, lang) || "—"}</div>
          {st.state === "active" && <div className="small muted">{p.ahead} {t("people before you")}</div>}
          {st.state === "published" && <div className="small muted">{t("Bidding has not started")}</div>}
        </section>
      )}
      {(st.state === "completed" || st.state === "archived") && <div className="banner info">{t("Bidding is closed")}</div>}

      {st.current && (st.state === "active" || st.state === "paused") && (
        <section className="card">
          <div className="between">
            <span className="small muted">{t("Bidding now")}</span>
            {curRemaining != null && st.state === "active" && <span className="num" style={{ fontWeight: 700 }}>{fmtCountdown(curRemaining)}</span>}
          </div>
          <div className="h2">#{st.current.rank} {st.current.name}</div>
          {st.upcoming.length > 0 && (
            <>
              <div className="small muted" style={{ marginTop: 4 }}>{t("Up next")}</div>
              <div className="divide">
                {st.upcoming.slice(0, 3).map((u) => (
                  <div key={u.rank} className="item small">
                    <span className="num faint" style={{ width: 44 }}>#{u.rank}</span>
                    <span style={{ flex: 1 }}>{u.name}</span>
                    <span className="num faint">{fmtTime(u.slotStart, st.timezone, lang)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}
      <div className="grid2">
        <div className="stat"><b>{p.openCount}</b><span>{t("Open lines")}</span></div>
        <div className="stat"><b>{st.counts.taken}</b><span>{t("Taken")}</span></div>
      </div>
    </>
  );
}

const PAGE = 60;

function LinesTab(p: {
  lines: LineData[]; actor: Actor | null; canPick: boolean; favs: string[]; mineRank: number | null;
  onStar?: (id: string) => void; onPick: (l: LineData) => void;
}) {
  const { t } = useT();
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"open" | "taken" | "all">("open");
  const [area, setArea] = useState<string | null>(null);
  const [onlyMine, setOnlyMine] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const areas = useMemo(() => areaCodes(p.lines), [p.lines]);
  const why = (l: LineData) => (p.actor ? ineligibleReason({ qual: l.qual, areas: l.days.map((d) => d.area) }, p.actor) : null);
  const list = p.lines.filter(
    (l) =>
      (show === "all" || (show === "open" ? !l.holder : !!l.holder)) &&
      (!area || l.days.some((d) => d.area === area)) &&
      (!onlyMine || !why(l)) &&
      matchLine(l, q),
  );
  return (
    <>
      <input className="input" type="search" placeholder={t("Search line, time or area")} aria-label={t("Search line, time or area")} value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} />
      <Segs label={t("Lines")} value={show} onChange={(v) => { setShow(v); setLimit(PAGE); }} options={[{ id: "open", label: `${t("Open")} (${p.lines.filter((l) => !l.holder).length})` }, { id: "taken", label: t("Taken") }, { id: "all", label: t("All") }]} />
      {areas.length > 1 && (
        <div className="chips" role="group" aria-label="Area">
          <button type="button" className={`chip${area === null ? " on" : ""}`} onClick={() => setArea(null)}>{t("All")}</button>
          {areas.map((a) => (
            <button key={a} type="button" className={`chip${area === a ? " on" : ""}`} aria-pressed={area === a} onClick={() => setArea(area === a ? null : a)}>{a}</button>
          ))}
        </div>
      )}
      {p.actor && (
        <label className="check">
          <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
          {t("Only lines I qualify for")}
        </label>
      )}
      <div className="list">
        {list.slice(0, limit).map((l) => {
          const w = why(l);
          return (
            <LineCard
              key={l.id}
              line={l}
              mineRank={p.mineRank}
              starred={p.favs.includes(l.id)}
              onStar={p.onStar ? () => p.onStar!(l.id) : undefined}
              blockedReason={w}
              canPick={p.canPick && !w}
              onPick={p.canPick ? () => p.onPick(l) : undefined}
            />
          );
        })}
        {list.length === 0 && <p className="muted center">{t("No lines match.")}</p>}
        {list.length > limit && <button type="button" className="btn block" onClick={() => setLimit(limit + PAGE * 2)}>{t("Show more")} ({list.length - limit})</button>}
      </div>
    </>
  );
}

function FavsTab(p: { lines: LineData[]; favs: string[]; save: (f: string[]) => void; actor: Actor | null; canPick: boolean; onPick: (l: LineData) => void }) {
  const { t } = useT();
  const byId = new Map(p.lines.map((l) => [l.id, l]));
  const move = (i: number, dir: -1 | 1) => {
    const f = [...p.favs];
    const j = i + dir;
    if (j < 0 || j >= f.length) return;
    [f[i], f[j]] = [f[j], f[i]];
    p.save(f);
  };
  return (
    <>
      <section className="card">
        <h2 className="h2">{t("Your ranked list")}</h2>
        <p className="small muted" style={{ margin: 0 }}>{t("If you miss your turn, the system gives you the highest line on this list that is still open when the bid closes.")}</p>
      </section>
      {p.favs.length === 0 && <p className="muted center">{t("Tap the star on a line to add it.")}</p>}
      <div className="list">
        {p.favs.map((fid, i) => {
          const l = byId.get(fid);
          if (!l) return null;
          const w = p.actor ? ineligibleReason({ qual: l.qual, areas: l.days.map((d) => d.area) }, p.actor) : null;
          return (
            <LineCard
              key={fid}
              line={l}
              mineRank={p.actor?.rank}
              blockedReason={w}
              canPick={p.canPick && !w}
              onPick={p.canPick ? () => p.onPick(l) : undefined}
              extra={
                <div className="row">
                  <span className="pill mine num">{i + 1}</span>
                  <span style={{ flex: 1 }} />
                  <button type="button" className="iconbtn" aria-label={t("Move up")} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="iconbtn" aria-label={t("Move down")} disabled={i === p.favs.length - 1} onClick={() => move(i, 1)}>↓</button>
                  <button type="button" className="btn small" onClick={() => p.save(p.favs.filter((x) => x !== fid))}>{t("Remove")}</button>
                </div>
              }
            />
          );
        })}
      </div>
      <div className="row" style={{ justifyContent: "center" }}><SignOut /></div>
    </>
  );
}
