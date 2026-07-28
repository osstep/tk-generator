import { EventEmitter } from "node:events";
import type { ProgressEvent } from "@tk/shared";

type JobEmitter = EventEmitter & {
  events: ProgressEvent[];
  closed: boolean;
};

const emitters = new Map<string, JobEmitter>();

export function createJobChannel(jobId: string): JobEmitter {
  const emitter = new EventEmitter() as JobEmitter;
  emitter.events = [];
  emitter.closed = false;
  emitter.setMaxListeners(50);
  emitters.set(jobId, emitter);
  return emitter;
}

export function getJobChannel(jobId: string): JobEmitter | undefined {
  return emitters.get(jobId);
}

/**
 * Get an existing channel for the job, or create a fresh one. Used by the
 * Phase 2 (generate-cases) endpoint — by the time the user triggers it the
 * Phase 1 channel may have been closed and GC'd (it lingers ~5 min after
 * `done`/`error`). Resubscribing without this would silently drop SSE
 * events.
 */
export function ensureJobChannel(jobId: string): JobEmitter {
  const existing = emitters.get(jobId);
  if (existing) {
    existing.closed = false;
    // Phase 2 is a fresh event sequence — drop Phase 1's buffered events so a
    // late subscriber doesn't replay the old (stream-terminal) `plan_ready`
    // and immediately close its connection.
    existing.events = [];
    return existing;
  }
  return createJobChannel(jobId);
}

export function publish(jobId: string, event: ProgressEvent): void {
  const ch = emitters.get(jobId);
  if (!ch) return;
  ch.events.push(event);
  ch.emit("event", event);
  if (event.type === "done" || event.type === "error") {
    ch.closed = true;
    // Keep events buffer for late subscribers, drop after 5 min.
    setTimeout(() => emitters.delete(jobId), 5 * 60 * 1000).unref();
  }
}
