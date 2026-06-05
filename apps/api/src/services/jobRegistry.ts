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
