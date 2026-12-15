import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { pool, type Db } from "./db";
import { BidError } from "./engine";
import { sha256 } from "./codes";
export { activationCode, hashPassword, sha256 } from "./codes";

export type Role = "employee" | "admin" | "union";
export type SessionUser = {
  id: string;
  employerId: string;
  employerName: string;
  empNo: string;
  firstName: string;
  lastName: string;
  role: Role;
  lang: "en" | "fr";
  isMaster: boolean;
};

export const SESSION_COOKIE = "sb_session";
/** While a master account is stepped into someone else's account, its own session waits here. */
export const MASTER_COOKIE = "sb_master";
const SESSION_HOURS = 12;

// A small brake on password guessing. It is per server process; a shared store
// (the database or Redis) takes over when there is more than one process.
const attempts = new Map<string, { n: number; until: number }>();
function brake(key: string) {
  const a = attempts.get(key);
  if (a && a.n >= 5 && a.until > Date.now()) {
    throw new BidError("too_many", "Too many tries. Wait 5 minutes and try again.", 429);
  }
}
function failed(key: string) {
  const a = attempts.get(key);
  const n = a && a.until > Date.now() ? a.n + 1 : 1;
  attempts.set(key, { n, until: Date.now() + 5 * 60_000 });
}

async function findUser(db: Db, workplace: string, empNo: string) {
  const r = await db.query(
    `select u.id, u.password_hash, u.activation_code from users u join employers e on e.id = u.employer_id
      where lower(e.code) = lower($1) and u.emp_no = $2`,
    [workplace.trim(), empNo.trim()],
  );
  return r.rows[0] as { id: string; password_hash: string | null; activation_code: string | null } | undefined;
}

export async function signIn(workplace: string, empNo: string, password: string): Promise<string> {
  const key = `${workplace.toLowerCase()}:${empNo}`;
  brake(key);
  const u = await findUser(pool(), workplace, empNo);
  const ok = u?.password_hash ? await bcrypt.compare(password, u.password_hash) : false;
  if (!u || !ok) {
    failed(key);
    throw new BidError("bad_login", "Workplace code, employee number or password is wrong.", 401);
  }
  attempts.delete(key);
  return createSession(u.id);
}

export async function activate(workplace: string, empNo: string, code: string, password: string): Promise<string> {
  if (password.length < 8) throw new BidError("weak_password", "Use at least 8 characters.", 400);
  const key = `act:${workplace.toLowerCase()}:${empNo}`;
  brake(key);
  const u = await findUser(pool(), workplace, empNo);
  if (!u || !u.activation_code || u.activation_code !== code.trim().toUpperCase()) {
    failed(key);
    throw new BidError("bad_code", "That activation code doesn't match. Ask your administrator for a new one.", 401);
  }
  await pool().query("update users set password_hash = $2, activation_code = null where id = $1", [u.id, await bcrypt.hash(password, 10)]);
  attempts.delete(key);
  return createSession(u.id);
}

export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await pool().query(
    "insert into auth_sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(hours => $3))",
    [sha256(token), userId, SESSION_HOURS],
  );
  return token;
}

export async function setSessionCookie(token: string, name = SESSION_COOKIE) {
  (await cookies()).set(name, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
}

export async function signOut() {
  const jar = await cookies();
  const t = jar.get(SESSION_COOKIE)?.value;
  const m = jar.get(MASTER_COOKIE)?.value;
  for (const x of [t, m]) if (x) await pool().query("delete from auth_sessions where token_hash = $1", [sha256(x)]);
  jar.delete(SESSION_COOKIE);
  jar.delete(MASTER_COOKIE);
}

export async function currentUser(cookie = SESSION_COOKIE): Promise<SessionUser | null> {
  const t = (await cookies()).get(cookie)?.value;
  if (!t) return null;
  const r = await pool().query(
    `select u.id, u.employer_id, e.name as employer_name, u.emp_no, u.first_name, u.last_name, u.role, u.lang, u.is_master
       from auth_sessions s join users u on u.id = s.user_id join employers e on e.id = u.employer_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [sha256(t)],
  );
  const u = r.rows[0];
  if (!u) return null;
  return {
    id: u.id, employerId: u.employer_id, employerName: u.employer_name, empNo: u.emp_no,
    firstName: u.first_name, lastName: u.last_name, role: u.role, lang: u.lang, isMaster: u.is_master,
  };
}

export async function requireUser(...roles: Role[]): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) throw new BidError("signed_out", "Please sign in.", 401);
  if (roles.length && !roles.includes(u.role)) throw new BidError("forbidden", "You don't have access to this.", 403);
  return u;
}

/** The master account behind this browser: signed in as itself, or stepped into someone else. */
export async function masterUser(): Promise<SessionUser | null> {
  const parked = await currentUser(MASTER_COOKIE);
  if (parked?.isMaster) return parked;
  const u = await currentUser();
  return u?.isMaster ? u : null;
}
