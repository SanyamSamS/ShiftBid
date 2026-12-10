import { z } from "zod";
import { api, body } from "@/lib/api";
import { setSessionCookie, signIn } from "@/lib/auth";

const S = z.object({ workplace: z.string().min(1).max(40), empNo: z.string().min(1).max(20), password: z.string().min(1).max(200) });

export const POST = api(async (req) => {
  const b = await body(req, S);
  await setSessionCookie(await signIn(b.workplace, b.empNo, b.password));
  return Response.json({ ok: true });
});
