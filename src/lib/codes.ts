import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export async function hashPassword(pw: string): Promise<string> {
  return bcrypt.hash(pw, 10);
}

/** Readable one-time code: no 0/O or 1/I/L, so it can be read out over a phone. */
export function activationCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(8);
  let s = "";
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return s;
}

