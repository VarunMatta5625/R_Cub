// Main-thread side of the TeX worker: one job at a time, a watchdog for runaway input, and a cache.

import { hash } from "./engine";
import type { TexOptions } from "./prep";
import type { TexOutcome } from "./pipeline";
import type { TexJob, TexReply } from "./tex.worker";

const FIRST_JOB_MS = 60_000; // includes loading the engine
const JOB_MS = 15_000;
const CACHE_MAX = 300;

interface Waiting {
  job: TexJob;
  key: string;
  resolve: (o: TexOutcome) => void;
}

interface Inflight {
  promise: Promise<TexOutcome>;
  /** Callers still interested; a queued job nobody wants any more is dropped. */
  waiters: number;
  item: Waiting;
}

let worker: Worker | null = null;
let warm = false;
let seq = 0;
let current: (Waiting & { timer: ReturnType<typeof setTimeout> }) | null = null;
const queue: Waiting[] = [];
const cache = new Map<string, TexOutcome>();
const inflight = new Map<string, Inflight>();
const CANCELLED: TexOutcome = { ok: false, message: "cancelled", context: "" };

const keyOf = (src: string, opts: TexOptions) => hash(src + "\x00" + JSON.stringify(opts));

function spawn(): Worker {
  const w = new Worker(new URL("./tex.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<TexReply>) => {
    if (!current || current.job.id !== e.data.id) return;
    clearTimeout(current.timer);
    const done = current;
    current = null;
    warm = true;
    done.resolve(e.data.outcome);
    pump();
  };
  w.onerror = (e) => {
    if (!current) return;
    clearTimeout(current.timer);
    const done = current;
    current = null;
    killWorker();
    done.resolve({ ok: false, message: "TeX worker crashed: " + (e.message || "unknown error"), context: "" });
    pump();
  };
  return w;
}

function killWorker() {
  worker?.terminate();
  worker = null;
  warm = false;
}

function pump() {
  if (current) return;
  const next = queue.shift();
  if (!next) return;
  worker ??= spawn();
  const timer = setTimeout(() => {
    // Only killing the worker stops a runaway TeX loop.
    const stuck = current;
    current = null;
    killWorker();
    stuck?.resolve({ ok: false, message: "TeX took too long and was stopped (possible infinite loop)", context: "" });
    pump();
  }, warm ? JOB_MS : FIRST_JOB_MS);
  current = { ...next, timer };
  worker.postMessage(next.job);
}

/**
 * Compiles a snippet with the real TeX engine. Results are cached by content. Aborting the signal drops
 * the job if it has not started, so widgets scrolled out of view do not hold up the visible ones.
 */
export function compileTex(src: string, opts: TexOptions = {}, signal?: AbortSignal): Promise<TexOutcome> {
  if (signal?.aborted) return Promise.resolve(CANCELLED);
  const key = keyOf(src, opts);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  let entry = inflight.get(key);
  if (!entry) {
    const item = { job: { id: ++seq, src, opts }, key } as Waiting;
    const promise = new Promise<TexOutcome>((resolve) => {
      item.resolve = resolve;
      queue.push(item);
      pump();
    }).then((o) => {
      if (inflight.get(key)?.item === item) inflight.delete(key);
      // Timeouts and crashes may be transient; only real results are remembered.
      if (o.ok || !/took too long|crashed|missing TeX asset|cancelled/.test(o.message)) {
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
        cache.set(key, o);
      }
      return o;
    });
    entry = { promise, waiters: 0, item };
    inflight.set(key, entry);
  }
  entry.waiters++;
  const e = entry;
  signal?.addEventListener(
    "abort",
    () => {
      if (--e.waiters > 0) return;
      const at = queue.indexOf(e.item);
      if (at >= 0) {
        queue.splice(at, 1);
        inflight.delete(key);
        e.item.resolve(CANCELLED);
      }
    },
    { once: true },
  );
  return entry.promise;
}

export function cachedTex(src: string, opts: TexOptions = {}): TexOutcome | undefined {
  return cache.get(keyOf(src, opts));
}
