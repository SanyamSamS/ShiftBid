"use client";
import { useState } from "react";
import { BidListPage } from "./BidList";
import { fetchJson } from "./ui";

function NewBid({ reload }: { reload: () => void }) {
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const r = await fetchJson<{ id: string }>("/api/bids", { method: "POST", json: { name, groupCode: group } });
          window.location.href = `/admin/${r.id}`;
        } catch (x) {
          setErr((x as Error).message);
          reload();
        }
      }}
    >
      <h2 className="h2">New bid</h2>
      {err && <div className="banner err">{err}</div>}
      <div className="grid2">
        <label className="field">Name<input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Winter 2027" required /></label>
        <label className="field">Group<input className="input" value={group} onChange={(e) => setGroup(e.target.value)} placeholder="T3PT" required /></label>
      </div>
      <button className="btn primary">Create draft</button>
    </form>
  );
}

export default function AdminHome() {
  return <BidListPage base="/admin">{(reload) => <NewBid reload={reload} />}</BidListPage>;
}
