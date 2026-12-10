"use client";
import { DateTime } from "luxon";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LangButton, LangProvider, useT } from "./i18n";
import { fetchJson, fmtCountdown, fmtDateTime, fmtTime, Icons, Sheet, SignOut, TabBar, TopBar, useLive, useServerClock, useTick, type LineData } from "./ui";
import { SeniorityList, type BidderRow, type Status } from "./shared";
import { ViewerLines } from "./Viewer";

type Settings = {
  timezone: string; firstSlotAt: string | null; slotSeconds: number; dayStart: string; dayEnd: string;
  bidDates: string[]; publicToken: string; publicEnabled: boolean;
};
type Tab = "live" | "setup" | "people" | "lines" | "record";
type Action = "publish" | "start" | "pause" | "resume" | "extend" | "skip" | "close" | "archive";

export default function StaffBidPage({ role }: { role: "admin" | "union" }) {
  return (
    <LangProvider>
      <StaffBid role={role} />
    </LangProvider>
  );
}

function StaffBid({ role }: { role: "admin" | "union" }) {
  const { id } = useParams<{ id: string }>();
  const { t, lang } = useT();
  const isAdmin = role === "admin";
  const live = useLive(
    useCallback(async () => {
      const [s, l, b] = await Promise.all([
        fetchJson<{ status: Status; settings: Settings }>(`/api/bids/${id}`),
        fetchJson<{ lines: LineData[] }>(`/api/bids/${id}/lines`),
        fetchJson<{ bidders: BidderRow[] }>(`/api/bids/${id}/bidders`),
      ]);
      return { ...s, lines: l.lines, bidders: b.bidders };
    }, [id]),
    `/api/bids/${id}/events`,
    10_000,
  );
  const [chosenTab, setTab] = useState<Tab | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const d = live.data;
  const st = d?.status;
  const tab: Tab | null = chosenTab ?? (st ? (st.state === "draft" && isAdmin ? "setup" : "live") : null);
  const now = useServerClock(st?.now);
  useTick(1000);
  const end = st?.current?.slotEnd ? new Date(st.current.slotEnd).getTime() : null;
  const reload = live.reload;
  useEffect(() => {
    if (!end || st?.state !== "active") return;
    const ms = end - now() + 250;
    if (ms <= 0) return;
    const tm = setTimeout(reload, ms);
    return () => clearTimeout(tm);
  }, [end, st?.state, now, reload]);

  async function act(action: Action | "assign", extra: Record<string, unknown> = {}) {
    try {
      const r = await fetchJson<{ result: { autoAssigned?: number; exceptions?: number[] } | null }>(`/api/bids/${id}/action`, { method: "POST", json: { action, ...extra } });
      const auto = r.result?.autoAssigned != null ? ` Auto-assigned ${r.result.autoAssigned}; exceptions: ${r.result.exceptions?.length ?? 0}.` : "";
      setMsg({ kind: "ok", text: `Done: ${action}.${auto}` });
      void reload();
      return true;
    } catch (e) {
      setMsg({ kind: "err", text: (e as Error).message });
      return false;
    }
  }

  const tabs = [
    { id: "live" as const, label: t("Live"), icon: Icons.live },
    ...(isAdmin ? [{ id: "setup" as const, label: t("Setup"), icon: Icons.gear }] : []),
    { id: "people" as const, label: t("People"), icon: Icons.people },
    { id: "lines" as const, label: t("Lines"), icon: Icons.lines },
    { id: "record" as const, label: t("Record"), icon: Icons.record },
  ];

  return (
    <div className="app app-wide">
      <TopBar
        title={isAdmin ? "ShiftBid admin" : "ShiftBid union"}
        sub={st ? `${st.groupCode} · ${st.name} · ${st.state}` : ""}
        right={<><a className="btn small" href={isAdmin ? "/admin" : "/union"}>←</a><LangButton /><SignOut /></>}
      />
      <main className="main">
        <div className="wrap">
          {live.error && <div className="banner err">{live.error}</div>}
          {live.offline && <div className="banner warn">{t("Offline. Retrying…")}</div>}
          {msg && <div className={`banner ${msg.kind}`} role="status" onClick={() => setMsg(null)}>{msg.text}</div>}
          {!d || !st ? (
            <p className="muted">{t("Loading…")}</p>
          ) : (
            <>
              {tab === "live" && <LiveTab st={st} settings={d.settings} nowMs={now()} isAdmin={isAdmin} act={act} />}
              {tab === "setup" && isAdmin && <SetupTab id={id} st={st} settings={d.settings} reload={reload} setMsg={setMsg} act={act} />}
              {tab === "people" && (
                <PeopleTab bidders={d.bidders} st={st} lines={d.lines} isAdmin={isAdmin} act={act} lang={lang} />
              )}
              {tab === "lines" && <ViewerLines lines={d.lines} />}
              {tab === "record" && <RecordTab id={id} isAdmin={isAdmin} tz={st.timezone} />}
            </>
          )}
        </div>
      </main>
      {tab && <TabBar tabs={tabs} value={tab} onChange={setTab} />}
    </div>
  );
}

function ReasonSheet({ title, needsSeconds, onClose, onGo }: { title: string; needsSeconds?: boolean; onClose: () => void; onGo: (reason: string, seconds: number) => Promise<boolean> }) {
  const [reason, setReason] = useState("");
  const [seconds, setSeconds] = useState(60);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={title} onClose={onClose}>
      {needsSeconds && (
        <div className="chips">
          {[30, 60, 120, 300].map((s) => (
            <button key={s} type="button" className={`chip${seconds === s ? " on" : ""}`} onClick={() => setSeconds(s)}>+{s >= 60 ? `${s / 60} min` : `${s} s`}</button>
          ))}
        </div>
      )}
      <label className="field">Reason (saved in the record)
        <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Network outage at Terminal 1" />
      </label>
      <button type="button" className="btn primary block" disabled={!reason.trim() || busy} onClick={async () => { setBusy(true); if (await onGo(reason, seconds)) onClose(); setBusy(false); }}>{title}</button>
      <button type="button" className="btn block" onClick={onClose}>Cancel</button>
    </Sheet>
  );
}

function LiveTab({ st, settings, nowMs, isAdmin, act }: { st: Status; settings: Settings; nowMs: number; isAdmin: boolean; act: (a: Action, x?: Record<string, unknown>) => Promise<boolean> }) {
  const { t, lang } = useT();
  const [sheet, setSheet] = useState<Action | null>(null);
  const remaining = st.current?.slotEnd ? new Date(st.current.slotEnd).getTime() - nowMs : null;
  const viewUrl = typeof window !== "undefined" ? `${window.location.origin}/view/${settings.publicToken}` : "";
  const labels: Record<Action, string> = { publish: "Publish", start: "Start bidding", pause: "Pause", resume: "Resume", extend: "Extend slot", skip: "Skip to next", close: "Close and auto-assign", archive: "Archive" };
  const can: Action[] =
    st.state === "published" ? ["start", "close"] :
    st.state === "active" ? ["pause", "extend", "skip", "close"] :
    st.state === "paused" ? ["resume", "close"] :
    st.state === "completed" ? ["archive"] : [];
  return (
    <>
      {st.state === "draft" && <div className="banner info">This bid is a draft. Import lines and the seniority list in Setup, then publish.</div>}
      {st.current && (st.state === "active" || st.state === "paused") && (
        <section className={`hero${st.state === "paused" ? " gray" : ""}`} aria-live="polite">
          <div className="small">{st.state === "paused" ? t("Paused") : t("Bidding now")} · #{st.current.rank}{st.current.done ? " · picked" : ""}</div>
          <div className="h1">{st.current.name}</div>
          {remaining != null && <div className="big">{fmtCountdown(st.state === "paused" ? new Date(st.current.slotEnd!).getTime() - new Date(st.pausedAt!).getTime() : remaining)}</div>}
          <div className="small">Slot {fmtTime(st.current.slotStart, st.timezone, lang)} to {fmtTime(st.current.slotEnd, st.timezone, lang) || "end"}</div>
        </section>
      )}
      {isAdmin && can.length > 0 && (
        <section className="card">
          <h2 className="h2">Controls</h2>
          <div className="grid2">
            {can.map((a) => (
              <button key={a} type="button" className={`btn${a === "close" ? " danger" : a === "start" || a === "resume" ? " primary" : ""}`} onClick={() => (a === "start" ? act("start") : setSheet(a))}>
                {labels[a]}
              </button>
            ))}
          </div>
          <p className="small faint" style={{ margin: 0 }}>Every control except Start asks for a reason and is saved in the record.</p>
        </section>
      )}
      {st.upcoming.length > 0 && (
        <section className="card">
          <h2 className="h2">{t("Up next")}</h2>
          <div className="divide">
            {st.upcoming.map((u) => (
              <div key={u.rank} className="item">
                <span className="num faint" style={{ width: 48 }}>#{u.rank}</span>
                <span style={{ flex: 1 }}>{u.name}</span>
                <span className="num faint small">{fmtTime(u.slotStart, st.timezone, lang)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      <div className="grid3">
        <div className="stat"><b>{st.counts.lines - st.counts.taken}</b><span>{t("Open lines")}</span></div>
        <div className="stat"><b>{st.counts.taken}</b><span>{t("Taken")}</span></div>
        <div className="stat"><b>{st.counts.bidders - st.counts.assigned}</b><span>without a line</span></div>
      </div>
      <section className="card">
        <h2 className="h2">{t("Public view")}</h2>
        {settings.publicEnabled ? (
          <>
            <a href={viewUrl} target="_blank" rel="noreferrer" className="small" style={{ wordBreak: "break-all" }}>{viewUrl}</a>
            <p className="small faint" style={{ margin: 0 }}>Anyone with this link sees the lines, the seniority order with full names, and who is choosing. No Emp# or notes. Works once the bid is published.</p>
          </>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>Turned off in Setup.</p>
        )}
      </section>
      <p className="small faint center">
        {st.firstSlotAt && <>First slot {fmtDateTime(st.firstSlotAt, st.timezone, lang)}</>}
        {st.lastSlotAt && <> · last slot {fmtDateTime(st.lastSlotAt, st.timezone, lang)}</>}
      </p>
      {sheet && (
        <ReasonSheet
          title={labels[sheet]}
          needsSeconds={sheet === "extend"}
          onClose={() => setSheet(null)}
          onGo={(reason, seconds) => act(sheet, { reason, seconds })}
        />
      )}
    </>
  );
}

type Preview = { count: number; errors: { row: number; message: string }[]; warnings: { row: number; message: string }[]; sample: unknown[]; saved: boolean; result?: Record<string, unknown> };

function ImportBox({ id, kind, title, help, disabled, onSaved }: { id: string; kind: "lines" | "seniority"; title: string; help: string; disabled: boolean; onSaved: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const [file, setFile] = useState("");
  const [pv, setPv] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send(commit: boolean, body: string) {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetchJson<Preview>(`/api/bids/${id}/import`, { method: "POST", json: { kind, text: body, commit } });
      setPv(r);
      if (r.saved) onSaved();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  }
  return (
    <section className="card">
      <h2 className="h2">{title}</h2>
      <p className="small muted" style={{ margin: 0 }}>{help}</p>
      <input
        type="file"
        accept=".csv,text/csv"
        disabled={disabled}
        aria-label={title}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const s = await f.text();
          setFile(f.name);
          setText(s);
          setPv(null);
          void send(false, s);
        }}
      />
      {err && <div className="banner err">{err}</div>}
      {pv && (
        <>
          <div className={`banner ${pv.errors.length ? "err" : pv.saved ? "ok" : "info"}`}>
            {file}: {pv.count} {kind === "lines" ? "lines" : "people"} read · {pv.errors.length} errors · {pv.warnings.length} warnings
            {pv.saved && " · saved"}
          </div>
          {pv.errors.length > 0 && <ul className="small" style={{ margin: 0, color: "var(--red)" }}>{pv.errors.slice(0, 30).map((x, i) => <li key={i}>Row {x.row}: {x.message}</li>)}</ul>}
          {pv.warnings.length > 0 && <details className="small"><summary>Warnings</summary><ul style={{ margin: 0 }}>{pv.warnings.slice(0, 60).map((x, i) => <li key={i}>{x.row ? `Row ${x.row}: ` : ""}{x.message}</li>)}</ul></details>}
          {kind === "seniority" && pv.sample.length > 0 && (
            <table className="table">
              <thead><tr><th>Rank</th><th>Emp#</th><th>Name</th><th>Sen date</th><th>Qual</th><th>Proxy</th></tr></thead>
              <tbody>{(pv.sample as { rank: number; empNo: string; name: string; seniorityDate: string; quals: string[]; proxy: string | null }[]).map((s) => <tr key={s.rank}><td>{s.rank}</td><td>{s.empNo}</td><td>{s.name}</td><td>{s.seniorityDate}</td><td>{s.quals.join(" ")}</td><td>{s.proxy ?? ""}</td></tr>)}</tbody>
            </table>
          )}
          {!pv.saved && !pv.errors.length && text && (
            <button type="button" className="btn primary block" disabled={busy || disabled} onClick={() => send(true, text)}>Save {pv.count} {kind === "lines" ? "lines" : "people"} (replaces what is there)</button>
          )}
          {pv.saved && pv.result && <div className="small muted">{Object.entries(pv.result).filter(([k]) => k !== "warnings").map(([k, v]) => `${k}: ${v}`).join(" · ")}</div>}
        </>
      )}
    </section>
  );
}

function SetupTab({ id, st, settings, reload, setMsg, act }: { id: string; st: Status; settings: Settings; reload: () => void; setMsg: (m: { kind: "ok" | "err"; text: string }) => void; act: (a: Action) => Promise<boolean> }) {
  const draft = st.state === "draft";
  const tz = settings.timezone;
  const [f, setF] = useState(() => ({
    name: st.name, groupCode: st.groupCode, timezone: tz,
    firstSlot: settings.firstSlotAt ? DateTime.fromISO(settings.firstSlotAt).setZone(tz).toFormat("yyyy-MM-dd'T'HH:mm") : "",
    slotSeconds: settings.slotSeconds, dayStart: settings.dayStart, dayEnd: settings.dayEnd,
    bidDates: settings.bidDates.join(", "), publicEnabled: settings.publicEnabled,
  }));
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.type === "number" ? Number(e.target.value) : e.target.value });
  async function save() {
    try {
      const first = f.firstSlot ? DateTime.fromISO(f.firstSlot, { zone: f.timezone }) : null;
      if (first && !first.isValid) throw new Error("First slot time is not valid");
      const body: Record<string, unknown> = { name: f.name, groupCode: f.groupCode, publicEnabled: f.publicEnabled };
      if (draft) {
        Object.assign(body, {
          timezone: f.timezone, firstSlotAt: first ? first.toISO() : null, slotSeconds: f.slotSeconds, dayStart: f.dayStart, dayEnd: f.dayEnd,
          bidDates: f.bidDates.split(/[\s,]+/).filter(Boolean),
        });
      }
      await fetchJson(`/api/bids/${id}`, { method: "PATCH", json: body });
      setMsg({ kind: "ok", text: "Settings saved" });
      reload();
    } catch (e) {
      setMsg({ kind: "err", text: (e as Error).message });
    }
  }
  return (
    <>
      <section className="card" style={{ gap: 10 }}>
        <h2 className="h2">Bid settings</h2>
        <div className="grid2">
          <label className="field">Name<input className="input" value={f.name} onChange={set("name")} /></label>
          <label className="field">Group<input className="input" value={f.groupCode} onChange={set("groupCode")} /></label>
        </div>
        <label className="field">First slot opens ({f.timezone})<input className="input" type="datetime-local" value={f.firstSlot} onChange={set("firstSlot")} disabled={!draft} /></label>
        <div className="grid2">
          <label className="field">Seconds per person<input className="input" type="number" min={15} max={3600} value={f.slotSeconds} onChange={set("slotSeconds")} disabled={!draft} /></label>
          <label className="field">Time zone<input className="input" value={f.timezone} onChange={set("timezone")} disabled={!draft} /></label>
          <label className="field">Daily start<input className="input" type="time" value={f.dayStart} onChange={set("dayStart")} disabled={!draft} /></label>
          <label className="field">Daily end<input className="input" type="time" value={f.dayEnd} onChange={set("dayEnd")} disabled={!draft} /></label>
        </div>
        <label className="field">Bidding dates (YYYY-MM-DD, comma separated; empty means every day)
          <input className="input" value={f.bidDates} onChange={set("bidDates")} disabled={!draft} placeholder="2026-04-17, 2026-04-18, 2026-04-19" />
        </label>
        <label className="check"><input type="checkbox" checked={f.publicEnabled} onChange={set("publicEnabled")} /> Public viewer link on</label>
        <button type="button" className="btn primary" onClick={save}>Save settings</button>
        {!draft && <p className="small faint" style={{ margin: 0 }}>Timing is fixed once published. Use Extend or Skip on the Live tab.</p>}
      </section>
      <ImportBox id={id} kind="lines" title="1. Shift lines (CSV)" disabled={!draft} onSaved={reload}
        help="Export the bid sheet from Google Sheets as CSV. Columns: Shift ID, L-SPQ, START TIME, Sun to Sat (like 0530-1400 1HBS Control, or X), Shift Type, hrs. EMP# and Name can be blank." />
      <ImportBox id={id} kind="seniority" title="2. Seniority list (CSV)" disabled={!draft} onSaved={reload}
        help="Columns: Emp#, Name (or First name and Last name), Qual, Sign/Notes (P - 123456 for a proxy, Can Not Bid HBS Line), Bilingual, Sen date. Same date is ordered by last name A to Z." />
      <section className="card">
        <h2 className="h2">3. Publish</h2>
        <p className="small muted" style={{ margin: 0 }}>Publishing sets every person&apos;s slot from the first slot time and makes the bid visible to employees and on the public link.</p>
        <button type="button" className="btn primary" disabled={!draft} onClick={() => act("publish")}>Publish {st.counts.bidders} slots</button>
        <a className="btn" href={`/api/bids/${id}/export/activation`}>Download activation codes (CSV)</a>
        <p className="small faint" style={{ margin: 0 }}>Each person uses their code once at /activate to set a password.</p>
      </section>
    </>
  );
}

function PeopleTab({ bidders, st, lines, isAdmin, act, lang }: { bidders: BidderRow[]; st: Status; lines: LineData[]; isAdmin: boolean; act: (a: "assign", x: Record<string, unknown>) => Promise<boolean>; lang: "en" | "fr" }) {
  const [who, setWho] = useState<BidderRow | null>(null);
  const [lineNo, setLineNo] = useState("");
  const [reason, setReason] = useState("");
  const line = lines.find((l) => String(l.lineNo) === lineNo.trim());
  return (
    <>
      <SeniorityList
        bidders={bidders}
        status={st}
        highlightRank={null}
        tz={st.timezone}
        lang={lang}
        showEmp
        action={isAdmin && st.state !== "draft" && st.state !== "archived" ? (b) => <button type="button" className="btn small" onClick={() => { setWho(b); setLineNo(b.lineNo ? String(b.lineNo) : ""); setReason(""); }}>Change</button> : undefined}
      />
      {who && (
        <Sheet title={`#${who.rank} ${who.name}`} onClose={() => setWho(null)}>
          <p className="small muted" style={{ margin: 0 }}>Now: {who.lineNo ? `line ${who.lineNo} (${who.method})` : "no line"}</p>
          <label className="field">Line number<input className="input" inputMode="numeric" value={lineNo} onChange={(e) => setLineNo(e.target.value)} /></label>
          {lineNo && !line && <div className="banner warn">No line {lineNo} in this bid</div>}
          {line?.holder && line.holder.rank !== who.rank && <div className="banner warn">Line {line.lineNo} belongs to #{line.holder.rank} {line.holder.name}. Free it first.</div>}
          <label className="field">Reason (saved in the record)<textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <button type="button" className="btn primary block" disabled={!line || !reason.trim()} onClick={async () => { if (await act("assign", { bidderId: who.id, lineId: line!.id, reason })) setWho(null); }}>Give line {lineNo}</button>
          {who.lineNo && <button type="button" className="btn danger block" disabled={!reason.trim()} onClick={async () => { if (await act("assign", { bidderId: who.id, lineId: null, reason })) setWho(null); }}>Take line {who.lineNo} back (roll back)</button>}
          <button type="button" className="btn block" onClick={() => setWho(null)}>Cancel</button>
        </Sheet>
      )}
    </>
  );
}

type Entry = { seq: number; at: string; action: string; detail: Record<string, unknown>; reason: string | null; hash: string; actor: { empNo: string; name: string; role: string } | null };

function RecordTab({ id, isAdmin, tz }: { id: string; isAdmin: boolean; tz: string }) {
  const { lang } = useT();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [check, setCheck] = useState<{ entries: number; brokenAt: number | null } | null>(null);
  const [filter, setFilter] = useState("");
  const [more, setMore] = useState(true);
  const load = useCallback(async (before?: number) => {
    const r = await fetchJson<{ entries: Entry[] }>(`/api/bids/${id}/audit${before ? `?before=${before}` : ""}`);
    setEntries((e) => (before ? [...e, ...r.entries] : r.entries));
    setMore(r.entries.length === 200);
  }, [id]);
  useEffect(() => {
    // Fetching on open; the state is set when the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  const shown = entries.filter((e) => !filter || e.action.startsWith(filter));
  return (
    <>
      <section className="card">
        <h2 className="h2">Exports</h2>
        <div className="wrapflex">
          <a className="btn small" href={`/api/bids/${id}/export/bid-sheet`}>Bid sheet (CSV)</a>
          <a className="btn small" href={`/api/bids/${id}/export/seniority`}>Seniority with lines (CSV)</a>
          <a className="btn small" href={`/api/bids/${id}/export/audit`}>Full record (CSV)</a>
          {isAdmin && <a className="btn small" href={`/api/bids/${id}/export/activation`}>Activation codes</a>}
        </div>
      </section>
      <section className="card">
        <div className="between">
          <h2 className="h2">Tamper check</h2>
          <button type="button" className="btn small" onClick={async () => setCheck((await fetchJson<{ check: { entries: number; brokenAt: number | null } }>(`/api/bids/${id}/audit?verify=1`)).check)}>Check now</button>
        </div>
        {check && (check.brokenAt == null
          ? <div className="banner ok">All {check.entries} entries check out. Nothing was changed or removed.</div>
          : <div className="banner err">The record breaks at entry {check.brokenAt}. Something was changed outside the app.</div>)}
        <p className="small faint" style={{ margin: 0 }}>Each entry carries a fingerprint of the one before it, and the database refuses edits and deletes.</p>
      </section>
      <div className="chips">
        {[["", "All"], ["pick", "Picks"], ["admin", "Corrections"], ["slot", "Extend / skip"], ["bid", "Bid"], ["import", "Imports"], ["auto", "Auto"]].map(([k, l]) => (
          <button key={k} type="button" className={`chip${filter === k ? " on" : ""}`} onClick={() => setFilter(k)}>{l}</button>
        ))}
      </div>
      <div className="list">
        {shown.map((e) => (
          <div key={e.seq} className="card tight">
            <div className="between">
              <strong className="small">{e.action}</strong>
              <span className="small faint num">#{e.seq} · {fmtDateTime(e.at, tz, lang)}</span>
            </div>
            <div className="small muted">{e.actor ? `${e.actor.name} (${e.actor.role}, ${e.actor.empNo})` : "system"}</div>
            {Object.keys(e.detail).length > 0 && <div className="small faint">{Object.entries(e.detail).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`).join(" · ")}</div>}
            {e.reason && <div className="small">Reason: {e.reason}</div>}
          </div>
        ))}
        {more && entries.length > 0 && <button type="button" className="btn block" onClick={() => load(entries.at(-1)!.seq)}>Older entries</button>}
      </div>
    </>
  );
}
