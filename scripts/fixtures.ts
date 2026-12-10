// Synthetic bid data with made-up names, shaped like the real sheets. No real people.

const FIRST = ["Alex", "Sam", "Jordan", "Priya", "Marc", "Sophie", "Kwame", "Lina", "Omar", "Chloé", "Mateo", "Hana", "Ravi", "Julie", "Tariq", "Nadia", "Luc", "Mei", "Diego", "Amara", "Pierre", "Zoe", "Ivan", "Fatima", "Noah", "Elena", "Kofi", "Anaïs", "Yusuf", "Grace"];
const LAST = ["Tremblay", "Nguyen", "Okafor", "Singh", "Gagnon", "Haddad", "Roy", "Chen", "Bouchard", "Kowalski", "Mensah", "Côté", "Patel", "Morin", "Silva", "Ali", "Fortin", "Kim", "Lavoie", "Osei", "Pelletier", "Ivanova", "Bergeron", "Haddad", "Dubois", "Rahman", "Gauthier", "Moreau", "Ahmed", "Leblanc"];
const AREAS = [["1HBS", "Control"], ["1HBS", ""], ["1DL3", ""], ["1TB", ""], ["1INTL", "Recon"], ["1NPST", ""], ["1ITD", ""]];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function csvCell(v: string | number) {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csv = (rows: (string | number)[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

export function linesCsv(n: number, seed = 7) {
  const r = rng(seed);
  const rows: (string | number)[][] = [["Summer Demo T1-FT"], ["Shift ID", "EMP#", "Name", "SO-SPQ", "L-SPQ", "START TIME", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Shift Type", "hrs", "Flag"]];
  const starts = ["0430", "0530", "0600", "0700", "1000", "1330", "1500", "2200"];
  for (let i = 1; i <= n; i++) {
    const tenHour = r() < 0.35;
    const start = starts[Math.floor(r() * starts.length)];
    const len = tenHour ? 10 : 8;
    const end = String((Number(start.slice(0, 2)) + len) % 24).padStart(2, "0") + start.slice(2);
    const offStart = Math.floor(r() * 7);
    const offCount = tenHour ? 3 : 2;
    const area = AREAS[Math.floor(r() * AREAS.length)];
    const qual = area[0] === "1HBS" ? "HBS" : r() < 0.4 ? "L3" : "";
    const days = [0, 1, 2, 3, 4, 5, 6].map((d) => {
      const off = (d - offStart + 7) % 7 < offCount;
      if (off) return "X";
      const a = r() < 0.15 ? AREAS[Math.floor(r() * AREAS.length)] : area;
      return `${start}-${end} ${a[0]}${a[1] ? " " + a[1] : ""}`;
    });
    rows.push([i, "", "", "", qual, start, ...days, tenHour ? "4x3" : "5x2", 40, ""]);
  }
  return csv(rows);
}

export function seniorityCsv(n: number, seed = 11) {
  const r = rng(seed);
  const rows: (string | number)[][] = [["Emp#", "Name", "LINE #", "Qual", "Sign/Notes", "Bilingual", "Sen date", "Bid Date", "Bid Time"]];
  const emps: number[] = [];
  let year = 86;
  for (let i = 0; i < n; i++) {
    if (r() < 0.12) year++;
    const emp = 100000 + Math.floor(r() * 9000) * 10 + (i % 10);
    if (emps.includes(emp)) { i--; continue; }
    emps.push(emp);
    const name = `${FIRST[Math.floor(r() * FIRST.length)]} ${LAST[Math.floor(r() * LAST.length)]}`;
    const quals = ["L3", "HBS", "NPSV", "SCTR"].filter(() => r() < 0.5).join(" ") || "L3";
    let notes = "";
    if (i > 3 && r() < 0.25) notes = `P - ${emps[Math.floor(r() * (i - 1))]}`;
    else if (r() < 0.05) notes = "Can Not Bid HBS Line";
    const sen = `${1 + Math.floor(r() * 27)}-${MON[Math.floor(r() * 12)]}-${String(year % 100).padStart(2, "0")}`;
    rows.push([emp, name, "", quals, notes, r() < 0.4 ? "Y" : "", sen, "", ""]);
  }
  return csv(rows);
}
