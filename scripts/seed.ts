// Demo data: one workplace, an admin, a union rep and a live T1-FT style bid with
// made-up people. Safe to run again: it adds a new bid each time.
//   npm run seed -- [people] [lines] [secondsPerPerson]
import { DateTime } from "luxon";
import { pool, tx } from "../src/lib/db";
import { hashPassword } from "../src/lib/codes";
import { publishBid, startBid, updateSettings } from "../src/lib/engine";
import { parseLinesCsv, parseSeniorityCsv } from "../src/lib/importer";
import { saveLines, saveSeniority } from "../src/lib/importdb";
import { migrate } from "./migrate";
import { linesCsv, seniorityCsv } from "./fixtures";

const WORKPLACE = process.env.SEED_WORKPLACE ?? "DEMO";
const PASSWORD = process.env.SEED_PASSWORD ?? "demo-pass-1";
const MASTER_EMP = process.env.SEED_MASTER_EMP ?? "1";
const MASTER_PASSWORD = process.env.SEED_MASTER_PASSWORD ?? "master-pass-1";

async function main() {
  const people = Number(process.argv[2] ?? 60);
  const lineCount = Number(process.argv[3] ?? Math.round(people * 1.1));
  const seconds = Number(process.argv[4] ?? 60);
  await migrate();
  const hash = await hashPassword(PASSWORD);
  const { employerId, adminId } = await tx(async (c) => {
    const e = await c.query(
      "insert into employers (code, name) values ($1, 'Demo Airport Screening') on conflict (code) do update set code = excluded.code returning id",
      [WORKPLACE],
    );
    const employerId = e.rows[0].id as string;
    const upsert = async (emp: string, first: string, last: string, role: string) =>
      (await c.query(
        `insert into users (employer_id, emp_no, first_name, last_name, role, password_hash) values ($1, $2, $3, $4, $5, $6)
         on conflict (employer_id, emp_no) do update set role = excluded.role, password_hash = excluded.password_hash returning id`,
        [employerId, emp, first, last, role, hash],
      )).rows[0].id as string;
    const adminId = await upsert("900001", "Dana", "Admin", "admin");
    await upsert("900002", "Riley", "Union", "union");
    // Master login: an admin that can step into any account here (demo and testing only).
    await c.query(
      `insert into users (employer_id, emp_no, first_name, last_name, role, password_hash, is_master) values ($1, $2, 'Master', 'Login', 'admin', $3, true)
       on conflict (employer_id, emp_no) do update set role = 'admin', is_master = true, password_hash = excluded.password_hash`,
      [employerId, MASTER_EMP, await hashPassword(MASTER_PASSWORD)],
    );
    return { employerId, adminId };
  });

  const bidId = await tx(async (c) => {
    const r = await c.query("insert into bids (employer_id, name, group_code) values ($1, $2, 'T1-FT') returning id", [employerId, `Demo ${DateTime.now().toFormat("MMM d HH:mm")}`]);
    return r.rows[0].id as string;
  });
  const lt = linesCsv(lineCount);
  const st = seniorityCsv(people);
  const pl = parseLinesCsv(lt);
  const ps = parseSeniorityCsv(st);
  if (pl.errors.length || ps.errors.length) throw new Error(JSON.stringify({ lines: pl.errors.slice(0, 5), people: ps.errors.slice(0, 5) }));
  await tx((c) => saveLines(c, { bidId, employerId, actor: adminId, lines: pl.lines, fileText: lt }));
  await tx((c) => saveSeniority(c, { bidId, employerId, actor: adminId, bidders: ps.bidders, fileText: st }));
  // Demo only: give everyone the same password so the screens can be tried right away.
  await pool().query("update users set password_hash = $2, activation_code = null where employer_id = $1 and role = 'employee'", [employerId, hash]);
  const first = DateTime.now().plus({ minutes: 1 }).startOf("minute");
  await tx((c) => updateSettings(c, bidId, adminId, employerId, { firstSlotAt: first.toISO()!, slotSeconds: seconds, dayStart: "00:00", dayEnd: "23:59", bidDates: [] }));
  await tx((c) => publishBid(c, bidId, adminId, employerId));
  await tx((c) => startBid(c, bidId, adminId, employerId));
  const top = (await pool().query(
    "select u.emp_no, u.first_name, u.last_name, b.rank from bidders b join users u on u.id = b.user_id where b.bid_id = $1 order by b.rank limit 3",
    [bidId],
  )).rows;
  const token = (await pool().query("select public_token from bids where id = $1", [bidId])).rows[0].public_token;
  console.log(`
Workplace code: ${WORKPLACE}   password for everyone: ${PASSWORD}
Master login: Emp# ${MASTER_EMP}, password ${MASTER_PASSWORD} (tap Switch to become anyone)
Admin: 900001   Union rep: 900002
First bidders: ${top.map((t) => `#${t.rank} ${t.first_name} ${t.last_name} (${t.emp_no})`).join(", ")}
Bid ${bidId}: ${people} people, ${lineCount} lines, ${seconds}s each, first slot ${first.toFormat("HH:mm")}
Public viewer: /view/${token}
`);
  await pool().end();
}

main().catch(async (e) => {
  console.error(e);
  await pool().end();
  process.exit(1);
});
