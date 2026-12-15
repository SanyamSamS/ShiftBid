"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { locale, useT, type Lang } from "./i18n";

// ---------- data ----------

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export async function fetchJson<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { ...(init?.json !== undefined ? { "content-type": "application/json" } : {}), ...init?.headers },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && typeof window !== "undefined" && !url.startsWith("/api/auth/") && !url.startsWith("/api/view/")) {
    window.location.href = "/";
  }
  if (!res.ok) throw new HttpError(res.status, data.error ?? "error", data.message ?? `Error ${res.status}`);
  return data as T;
}

/**
 * Loads data and keeps it fresh: reloads when the server says something changed
 * (Server-Sent Events), on a slow poll as a fallback, and when the tab comes back.
 */
export function useLive<T>(load: () => Promise<T>, eventsUrl: string | null, pollMs = 20_000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  const busy = useRef(false);
  const again = useRef(false);

  const reload = useCallback(async () => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      do {
        again.current = false;
        const d = await loadRef.current();
        setData(d);
        setError(null);
        setOffline(false);
      } while (again.current);
    } catch (e) {
      if (e instanceof HttpError) setError(e.message);
      else setOffline(true);
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    void reload();
    const iv = setInterval(reload, pollMs);
    const onVis = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", onVis);
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (eventsUrl) {
      es = new EventSource(eventsUrl);
      es.onmessage = () => {
        // Many changes can land close together: wait a moment, with a little spread so
        // a thousand phones don't all ask at the same instant.
        if (timer) return;
        timer = setTimeout(() => {
          timer = null;
          void reload();
        }, 300 + Math.random() * 700);
      };
    }
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
      es?.close();
      if (timer) clearTimeout(timer);
    };
  }, [eventsUrl, pollMs, reload]);

  return { data, error, offline, reload };
}

/** Server time minus device time, so countdowns follow the server's clock. */
export function useServerClock(serverNow: string | undefined) {
  const offset = useRef(0);
  useEffect(() => {
    if (serverNow) offset.current = new Date(serverNow).getTime() - Date.now();
  }, [serverNow]);
  return useCallback(() => Date.now() + offset.current, []);
}

export function useTick(ms = 1000) {
  const [, setN] = useState(0);
  useEffect(() => {
    const iv = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(iv);
  }, [ms]);
}

export function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// ---------- formatting ----------

export function fmtCountdown(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function fmtTime(iso: string | null | undefined, tz: string, lang: Lang) {
  if (!iso) return "";
  return new Intl.DateTimeFormat(locale(lang), { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function fmtDateTime(iso: string | null | undefined, tz: string, lang: Lang) {
  if (!iso) return "";
  return new Intl.DateTimeFormat(locale(lang), { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function hhmm(s: string) {
  return `${s.slice(0, 2)}:${s.slice(2)}`;
}

const DAY_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_FR = ["dim", "lun", "mar", "mer", "jeu", "ven", "sam"];
export const dayName = (dow: number, lang: Lang) => (lang === "fr" ? DAY_FR : DAY_EN)[dow];

// ---------- pieces ----------

export type LineData = {
  id: string;
  lineNo: number;
  startTime: string;
  pattern: string;
  hours: number;
  qual: string | null;
  days: { dow: number; start: string; end: string; area: string; post: string }[];
  holder: { rank: number; name: string; method: string } | null;
};

export function DayStrip({ line }: { line: LineData }) {
  const { lang, t } = useT();
  return (
    <div className="days" role="list">
      {[0, 1, 2, 3, 4, 5, 6].map((dow) => {
        const d = line.days.find((x) => x.dow === dow);
        return (
          <div key={dow} role="listitem" className={`dcell${d ? "" : " off"}`} title={d ? `${d.area} ${d.post}`.trim() : undefined}>
            <span className="dl">{dayName(dow, lang)}</span>
            <span className="dv">{d ? d.start : t("Off")}</span>
            {d ? <span className="da">{d.area}{d.post ? ` ${d.post}` : ""}</span> : <span className="da">&nbsp;</span>}
          </div>
        );
      })}
    </div>
  );
}

export function LineCard(props: {
  line: LineData;
  mineRank?: number | null;
  starred?: boolean;
  onStar?: () => void;
  canPick?: boolean;
  blockedReason?: string | null;
  onPick?: () => void;
  extra?: ReactNode;
}) {
  const { t } = useT();
  const { line } = props;
  const mine = line.holder && props.mineRank && line.holder.rank === props.mineRank;
  return (
    <article className="card tight" aria-label={`${t("Line")} ${line.lineNo}`}>
      <div className="between">
        <div className="row">
          <strong className="num" style={{ fontSize: 17 }}>{t("Line")} {line.lineNo}</strong>
          {mine ? <span className="pill mine">{t("You")}</span> : line.holder ? <span className="pill taken">{t("Taken")}</span> : <span className="pill open">{t("Open")}</span>}
        </div>
        {props.onStar && (
          <button type="button" className={`iconbtn${props.starred ? " on" : ""}`} aria-pressed={props.starred} aria-label={t("Favourites")} onClick={props.onStar}>
            {props.starred ? "★" : "☆"}
          </button>
        )}
      </div>
      <div className="small muted">
        {line.startTime && <>{line.startTime} · </>}
        {line.pattern} · {line.hours} {t("hrs")}
        {line.qual && <> · {t("Qualification")} {line.qual}</>}
      </div>
      <DayStrip line={line} />
      {line.holder && (
        <div className="small muted">
          {t("Taken by")} #{line.holder.rank} {line.holder.name} · {t(line.holder.method)}
        </div>
      )}
      {props.blockedReason && !line.holder && <div className="small" style={{ color: "var(--amber)" }}>{t("Can't take")}: {props.blockedReason}</div>}
      {props.onPick && !line.holder && (
        <button type="button" className="btn primary block" disabled={!props.canPick} onClick={props.onPick}>
          {t("Pick")} {t("Line").toLowerCase()} {line.lineNo}
        </button>
      )}
      {props.extra}
    </article>
  );
}

export function Sheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="scrim" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2 className="h2" style={{ fontSize: 18 }}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function TabBar<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; icon: ReactNode }[]; value: T; onChange: (t: T) => void }) {
  return (
    <nav className="tabbar" aria-label="Sections">
      <div className="wrap">
        {tabs.map((tb) => (
          <button key={tb.id} type="button" className={`tab${tb.id === value ? " on" : ""}`} aria-current={tb.id === value ? "page" : undefined} onClick={() => onChange(tb.id)}>
            {tb.icon}
            {tb.label}
          </button>
        ))}
      </div>
    </nav>
  );
}

export function Segs<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segs" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} className={`seg${o.id === value ? " on" : ""}`} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const svg = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
export const Icons = {
  home: svg("M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"),
  lines: svg("M4 6h16M4 12h16M4 18h16"),
  star: svg("M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"),
  people: svg("M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.9M16 3.1a3.5 3.5 0 0 1 0 6.8"),
  live: svg("M12 8v4l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18"),
  gear: svg("M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1"),
  record: svg("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8"),
};

export function TopBar({ title, sub, right }: { title: string; sub?: string; right?: ReactNode }) {
  return (
    <header className="topbar">
      <div className="wrap">
        <div style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
          <div className="brand">{title}</div>
          {sub && <div className="sub" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub}</div>}
        </div>
        <div className="row"><MasterSwitch />{right}</div>
      </div>
    </header>
  );
}

export function SignOut() {
  const { t } = useT();
  return (
    <button
      type="button"
      className="btn small"
      onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        window.location.href = "/";
      }}
    >
      {t("Sign out")}
    </button>
  );
}

/** Filters lines by text: line number, start time, day times, area or post. */
export function matchLine(l: LineData, q: string) {
  if (!q) return true;
  const s = q.toLowerCase().trim();
  if (/^\d+$/.test(s) && String(l.lineNo).startsWith(s)) return true;
  const hay = [l.lineNo, l.startTime, l.pattern, l.qual ?? "", l.holder?.name ?? "", ...l.days.flatMap((d) => [d.start, d.end, d.area, d.post])].join(" ").toLowerCase();
  return s.split(/\s+/).every((w) => hay.includes(w));
}

export function areaCodes(lines: LineData[]) {
  const set = new Set<string>();
  for (const l of lines) for (const d of l.days) if (d.area) set.add(d.area);
  return [...set].sort();
}

type Person = { empNo: string; name: string; role: string; rank: number | null };

function homeFor(role: string) {
  return role === "admin" ? "/admin" : role === "union" ? "/union" : "/bid";
}

/** Shown only to the master account: step into anyone in the workplace, or back. */
export function MasterSwitch() {
  const [on, setOn] = useState(false);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [list, setList] = useState<{ master: { empNo: string; name: string }; people: Person[] } | null>(null);
  const [me, setMe] = useState<string>("");
  useEffect(() => {
    fetchJson<{ user: { empNo: string; firstName: string; lastName: string } | null; master: boolean }>("/api/auth/me")
      .then((r) => {
        setOn(r.master);
        if (r.user) setMe(`${r.user.firstName} ${r.user.lastName}`.trim());
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!open) return;
    const tm = setTimeout(() => {
      fetchJson<typeof list>(`/api/auth/master?q=${encodeURIComponent(q)}`).then(setList).catch(() => {});
    }, 200);
    return () => clearTimeout(tm);
  }, [open, q]);
  if (!on) return null;
  const go = async (empNo: string | null) => {
    const r = await fetchJson<{ role: string }>("/api/auth/master", { method: "POST", json: { empNo } });
    window.location.href = homeFor(r.role);
  };
  return (
    <>
      <button type="button" className="btn small" style={{ background: "#14171f", color: "#fff", borderColor: "#14171f" }} onClick={() => setOpen(true)}>
        Switch
      </button>
      {open && (
        <Sheet title="Switch account (master)" onClose={() => setOpen(false)}>
          <p className="small muted" style={{ margin: 0 }}>Now signed in as {me}. Each switch is saved in the record.</p>
          {list && <button type="button" className="btn block" onClick={() => go(null)}>Back to master ({list.master.name})</button>}
          <input className="input" type="search" placeholder="Search name or Emp#" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <div className="divide">
            {list?.people.map((p) => (
              <button key={p.empNo} type="button" className="item" style={{ width: "100%", border: 0, background: "none", textAlign: "left", cursor: "pointer", font: "inherit" }} onClick={() => go(p.empNo)}>
                <span className="num faint" style={{ width: 56 }}>{p.rank ? `#${p.rank}` : ""}</span>
                <span style={{ flex: 1 }}>{p.name}<br /><span className="small faint">{p.empNo}</span></span>
                <span className={`pill ${p.role === "employee" ? "taken" : "mine"}`}>{p.role}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}
