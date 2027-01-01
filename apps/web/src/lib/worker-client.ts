import {
  runMonteCarloBatch,
  type CorridorRequest,
  type MonteCarloResult,
} from "@simforge/sim-core-ts";
import type {
  SimWorkerRequestMessage,
  SimWorkerResponseMessage,
} from "@/workers/sim.worker";

interface PendingRequest {
  resolve: (result: MonteCarloResult) => void;
  reject: (reason: Error) => void;
}

let workerInstance: Worker | null = null;
let workerFailed = false;
let nextRequestId = 1;
const pendingRequests = new Map<number, PendingRequest>();

function rejectAllPending(error: Error): void {
  for (const [, pending] of pendingRequests) {
    pending.reject(error);
  }
  pendingRequests.clear();
}

function getOrCreateWorker(): Worker | null {
  if (workerFailed) return null;
  if (typeof window === "undefined" || typeof Worker === "undefined") {
    return null;
  }

  if (workerInstance) {
    return workerInstance;
  }

  try {
    const worker = new Worker(
      new URL("../workers/sim.worker.ts", import.meta.url),
      { type: "module" },
    );

    worker.addEventListener(
      "message",
      (event: MessageEvent<SimWorkerResponseMessage>) => {
        const msg = event.data;
        const pending = pendingRequests.get(msg.id);
        if (!pending) return;
        pendingRequests.delete(msg.id);

        if (msg.ok) {
          pending.resolve(msg.result);
        } else {
          pending.reject(new Error(msg.error));
        }
      },
    );

    worker.addEventListener("error", (event: ErrorEvent) => {
      workerFailed = true;
      worker.terminate();
      workerInstance = null;
      rejectAllPending(
        new Error(event.message || "Simulation Web Worker crashed"),
      );
    });

    workerInstance = worker;
    return workerInstance;
  } catch {
    workerFailed = true;
    return null;
  }
}

/**
 * Execute a Monte Carlo SDF simulation batch off the main thread in a singleton
 * Web Worker with zero-copy ArrayBuffer transfer for 60fps Three.js rendering.
 * Falls back cleanly to synchronous execution when Web Workers are unavailable.
 */
export function runMonteCarloInWorker(
  request: CorridorRequest,
): Promise<MonteCarloResult> {
  const worker = getOrCreateWorker();

  if (!worker) {
    return Promise.resolve().then(() => runMonteCarloBatch(request));
  }

  return new Promise<MonteCarloResult>((resolve, reject) => {
    const id = nextRequestId++;
    pendingRequests.set(id, { resolve, reject });

    const payload: SimWorkerRequestMessage = { id, request };
    try {
      worker.postMessage(payload);
    } catch {
      pendingRequests.delete(id);
      workerFailed = true;
      try {
        worker.terminate();
      } catch {
        // Ignore termination cleanup errors
      }
      workerInstance = null;
      Promise.resolve()
        .then(() => runMonteCarloBatch(request))
        .then(resolve, reject);
    }
  });
}

/**
 * Terminate the singleton simulation worker and reject any in-flight jobs.
 */
export function terminateSimWorker(): void {
  if (workerInstance) {
    workerInstance.terminate();
    workerInstance = null;
  }
  rejectAllPending(new Error("Simulation worker terminated"));
}
