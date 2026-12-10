"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { LangButton, LangProvider, useT } from "./i18n";
import { fetchJson, TopBar } from "./ui";

function homeFor(role: string) {
  return role === "admin" ? "/admin" : role === "union" ? "/union" : "/bid";
}

function Form({ mode }: { mode: "login" | "activate" }) {
  const { t } = useT();
  const [workplace, setWorkplace] = useState("");
  const [empNo, setEmpNo] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Remembered in the browser, so read after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWorkplace(localStorage.getItem("sb_workplace") ?? "");
    if (mode === "login") {
      fetchJson<{ user: { role: string } | null }>("/api/auth/me").then((r) => {
        if (r.user) window.location.href = homeFor(r.user.role);
      }).catch(() => {});
    }
  }, [mode]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      localStorage.setItem("sb_workplace", workplace.trim());
      await fetchJson(mode === "login" ? "/api/auth/login" : "/api/auth/activate", {
        method: "POST",
        json: mode === "login" ? { workplace, empNo, password } : { workplace, empNo, code, password },
      });
      const me = await fetchJson<{ user: { role: string } }>("/api/auth/me");
      window.location.href = homeFor(me.user.role);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="app">
      <TopBar title="ShiftBid" right={<LangButton />} />
      <main className="main">
        <div className="wrap">
          <form className="card" onSubmit={submit} style={{ gap: 12 }}>
            <h1 className="h1">{mode === "login" ? t("Sign in") : t("Set up your account")}</h1>
            {err && <div className="banner err" role="alert">{err}</div>}
            <label className="field">{t("Workplace code")}
              <input className="input" value={workplace} onChange={(e) => setWorkplace(e.target.value)} autoCapitalize="characters" autoComplete="organization" required />
            </label>
            <label className="field">{t("Employee number")}
              <input className="input" value={empNo} onChange={(e) => setEmpNo(e.target.value)} inputMode="numeric" autoComplete="username" required />
            </label>
            {mode === "activate" && (
              <label className="field">{t("Activation code")}
                <input className="input" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoComplete="one-time-code" required />
                <span className="faint" style={{ fontWeight: 400 }}>{t("Your administrator gives you this code.")}</span>
              </label>
            )}
            <label className="field">{mode === "login" ? t("Password") : t("New password (8 characters or more)")}
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? 1 : 8} required />
            </label>
            <button className="btn primary block" disabled={busy}>{mode === "login" ? t("Sign in") : t("Set up your account")}</button>
            {mode === "login" ? (
              <p className="small muted" style={{ margin: 0 }}>{t("First time here?")} <Link href="/activate">{t("Set up your account")}</Link></p>
            ) : (
              <p className="small" style={{ margin: 0 }}><Link href="/">{t("Back to sign in")}</Link></p>
            )}
          </form>
        </div>
      </main>
    </div>
  );
}

export function LoginPage() {
  return <LangProvider><Form mode="login" /></LangProvider>;
}
export function ActivatePage() {
  return <LangProvider><Form mode="activate" /></LangProvider>;
}
