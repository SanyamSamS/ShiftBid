import { ZodError } from "zod";
import { BidError } from "./engine";

/** Wraps a route handler: turns known errors into JSON and checks the origin of writes. */
export function api<A extends unknown[]>(fn: (req: Request, ...rest: A) => Promise<Response>) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        const origin = req.headers.get("origin");
        const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
        if (origin && host && new URL(origin).host !== host) {
          throw new BidError("bad_origin", "Request came from another site", 403);
        }
      }
      return await fn(req, ...rest);
    } catch (e) {
      if (e instanceof BidError) return Response.json({ error: e.code, message: e.message }, { status: e.status });
      if (e instanceof ZodError) {
        return Response.json({ error: "bad_input", message: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
      }
      const pg = e as { code?: string };
      if (pg.code === "23505") return Response.json({ error: "conflict", message: "Someone else just made that change. Refresh and try again." }, { status: 409 });
      if (pg.code === "22P02") return Response.json({ error: "not_found", message: "Not found" }, { status: 404 });
      console.error(e);
      return Response.json({ error: "server", message: "Something went wrong. Try again." }, { status: 500 });
    }
  };
}

export async function body<T>(req: Request, schema: { parse: (v: unknown) => T }): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new BidError("bad_input", "Expected JSON", 400);
  }
  return schema.parse(raw);
}

export function csvResponse(name: string, csv: string): Response {
  return new Response("﻿" + csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name.replace(/[^\w.-]+/g, "_")}"`,
      "cache-control": "no-store",
    },
  });
}
