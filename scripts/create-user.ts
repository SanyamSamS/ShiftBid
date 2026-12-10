// Creates a workplace (if new) and an admin or union account, and prints a one-time
// activation code for it.  npm run create-user -- <WORKPLACE> "<Workplace name>" <emp#> <admin|union|employee> <First> <Last>
import { pool } from "../src/lib/db";
import { activationCode } from "../src/lib/codes";
import { migrate } from "./migrate";

async function main() {
  const [code, name, emp, role, first, last] = process.argv.slice(2);
  if (!code || !name || !emp || !["admin", "union", "employee"].includes(role) || !last) {
    console.error('Usage: npm run create-user -- WORKPLACE "Workplace name" 900001 admin First Last');
    process.exit(2);
  }
  await migrate();
  const e = await pool().query("insert into employers (code, name) values ($1, $2) on conflict (code) do update set code = excluded.code returning id", [code, name]);
  const act = activationCode();
  await pool().query(
    `insert into users (employer_id, emp_no, first_name, last_name, role, activation_code) values ($1, $2, $3, $4, $5, $6)
     on conflict (employer_id, emp_no) do update set role = excluded.role, activation_code = excluded.activation_code`,
    [e.rows[0].id, emp, first, last, role, act],
  );
  console.log(`Workplace ${code}, Emp# ${emp} (${role}). Activation code: ${act}  (use it once at /activate)`);
  await pool().end();
}
main();
