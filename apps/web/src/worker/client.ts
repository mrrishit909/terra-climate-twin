// Promise wrapper around the climate worker.
import type { FromWorker, ToWorker } from "./protocol.ts";

type Req = ToWorker extends infer T ? (T extends { id: number } ? Omit<T, "id"> : never) : never;

export class ClimateClient {
  private w: Worker;
  private seq = 0;
  private waiting = new Map<number, { ok: (m: FromWorker) => void; err: (e: Error) => void }>();
  ready: Promise<{ ms: number }>;
  constructor(land: number[]) {
    this.w = new Worker(new URL("./climate.worker.ts", import.meta.url), { type: "module" });
    let done!: (v: { ms: number }) => void;
    this.ready = new Promise((r) => (done = r));
    this.w.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === "ready") return done(m);
      const h = this.waiting.get(m.id);
      if (!h) return;
      this.waiting.delete(m.id);
      if (m.type === "error") h.err(new Error(m.message)); else h.ok(m);
    };
    this.w.postMessage({ type: "init", land });
  }
  call<T extends FromWorker["type"]>(req: Req): Promise<Extract<FromWorker, { type: T }>> {
    const id = ++this.seq;
    return new Promise((ok, err) => { this.waiting.set(id, { ok: ok as (m: FromWorker) => void, err }); this.w.postMessage({ ...req, id }); });
  }
  terminate() { this.w.terminate(); }
}
