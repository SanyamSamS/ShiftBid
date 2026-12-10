import { api } from "@/lib/api";
import { signOut } from "@/lib/auth";

export const POST = api(async () => {
  await signOut();
  return Response.json({ ok: true });
});
