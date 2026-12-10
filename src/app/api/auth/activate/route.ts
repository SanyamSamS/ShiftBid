import { z } from "zod";
import { api, body } from "@/lib/api";
import { activate, setSessionCookie } from "@/lib/auth";

const S = z.object({
  workplace: z.string().min(1).max(40), empNo: z.string().min(1).max(20),
  code: z.string().min(4).max(20), password: z.string().min(8).max(200),
});

export const POST = api(async (req) => {
  const b = await body(req, S);
  await setSessionCookie(await activate(b.workplace, b.empNo, b.code, b.password));
  return Response.json({ ok: true });
});
