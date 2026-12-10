"use client";
import { useEffect, useState } from "react";
import { LangButton, LangProvider, useT } from "./i18n";
import { fetchJson, fmtDateTime, SignOut, TopBar } from "./ui";

type Bid = { id: string; name: string; groupCode: string; state: string; firstSlotAt: string | null; lines: number; bidders: number; taken: number };
type User = { firstName: string; lastName: string; role: string; employerName: string };

export function BidListPage({ base, children }: { base: "/bid" | "/admin" | "/union"; children?: (reload: () => void) => React.ReactNode }) {
  return (
    <LangProvider>
      <BidList base={base} extra={children} />
    </LangProvider>
  );
}

function BidList({ base, extra }: { base: string; extra?: (reload: () => void) => React.ReactNode }) {
  const { t, lang } = useT();
  const [bids, setBids] = useState<Bid[] | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    fetchJson<{ user: User | null }>("/api/auth/me").then((r) => {
      if (!r.user) window.location.href = "/";
      setUser(r.user);
    });
    fetchJson<{ bids: Bid[] }>("/api/bids").then((r) => {
      setBids(r.bids);
      const live = r.bids.filter((b) => ["published", "active", "paused"].includes(b.state));
      if (base === "/bid" && live.length === 1) window.location.replace(`/bid/${live[0].id}`);
    }).catch((e) => setErr(e.message));
  };
  useEffect(load, [base]);
  return (
    <div className="app">
      <TopBar title="ShiftBid" sub={user ? `${user.firstName} ${user.lastName} · ${user.employerName}` : ""} right={<><LangButton /><SignOut /></>} />
      <main className="main">
        <div className="wrap">
          <h1 className="h1">{t("My bids")}</h1>
          {err && <div className="banner err">{err}</div>}
          {extra?.(load)}
          {bids === null && !err && <p className="muted">{t("Loading…")}</p>}
          {bids?.length === 0 && <p className="muted">{t("No bids yet.")}</p>}
          {bids?.map((b) => (
            <a key={b.id} href={`${base}/${b.id}`} className="card" style={{ textDecoration: "none", color: "inherit" }}>
              <div className="between">
                <strong>{b.groupCode} · {b.name}</strong>
                <span className={`pill ${b.state === "active" ? "live" : b.state === "paused" ? "warn" : "taken"}`}>{b.state}</span>
              </div>
              <div className="small muted num">
                {b.lines} {t("Lines").toLowerCase()} · {b.bidders} {t("People").toLowerCase()} · {b.taken} {t("Taken").toLowerCase()}
                {b.firstSlotAt ? ` · ${fmtDateTime(b.firstSlotAt, "America/Toronto", lang)}` : ""}
              </div>
            </a>
          ))}
        </div>
      </main>
    </div>
  );
}
