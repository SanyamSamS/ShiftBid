import { EventEmitter } from "node:events";
import { Client } from "pg";

/**
 * One LISTEN connection per server process, shared by every open page. Each
 * change to a bid sends that bid's id; pages then fetch what changed. If the
 * connection drops it reconnects, and pages also poll as a fallback.
 */
declare global {
  var __shiftbidBus: { emitter: EventEmitter; started: boolean } | undefined;
}

function bus() {
  if (!globalThis.__shiftbidBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    globalThis.__shiftbidBus = { emitter, started: false };
  }
  return globalThis.__shiftbidBus;
}

async function listen() {
  const b = bus();
  if (b.started) return;
  b.started = true;
  const connect = async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    client.on("notification", (m) => {
      if (m.channel === "bid_events" && m.payload) b.emitter.emit(m.payload);
    });
    client.on("error", () => {
      client.end().catch(() => {});
      setTimeout(connect, 2000);
    });
    try {
      await client.connect();
      await client.query("listen bid_events");
    } catch {
      setTimeout(connect, 2000);
    }
  };
  await connect();
}

export function sseStream(bidId: string, signal: AbortSignal): Response {
  void listen();
  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (s: string) => {
        try {
          controller.enqueue(enc.encode(s));
        } catch {
          cleanup();
        }
      };
      const onEvent = () => send(`data: changed\n\n`);
      const ping = setInterval(() => send(`: ping\n\n`), 20_000);
      bus().emitter.on(bidId, onEvent);
      cleanup = () => {
        clearInterval(ping);
        bus().emitter.off(bidId, onEvent);
      };
      signal.addEventListener("abort", () => {
        cleanup();
        try { controller.close(); } catch {}
      });
      send(`retry: 3000\ndata: hello\n\n`);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform", connection: "keep-alive", "x-accel-buffering": "no" },
  });
}
