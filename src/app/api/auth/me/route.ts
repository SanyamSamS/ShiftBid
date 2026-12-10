import { z } from "zod";
import { api, body } from "@/lib/api";
import { currentUser, requireUser } from "@/lib/auth";
import { pool } from "@/lib/db";

export const GET = api(async () => {
  return Response.json({ user: await currentUser() });
});

const S = z.object({ lang: z.enum(["en", "fr"]) });
export const PATCH = api(async (req) => {
  const u = await requireUser();
  const b = await body(req, S);
  await pool().query("update users set lang = $2 where id = $1", [u.id, b.lang]);
  return Response.json({ ok: true });
});
