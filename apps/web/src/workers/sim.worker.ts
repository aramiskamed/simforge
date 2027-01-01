import {
  runMonteCarloBatch,
  type CorridorRequest,
  type MonteCarloResult,
} from "@simforge/sim-core-ts";

export interface SimWorkerRequestMessage {
  id: number;
  request: CorridorRequest;
}

export type SimWorkerResponseMessage =
  | {
      id: number;
      ok: true;
      result: MonteCarloResult;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

interface MinimalWorkerScope {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<SimWorkerRequestMessage>) => void,
  ) => void;
  postMessage: (
    message: SimWorkerResponseMessage,
    transfer?: Transferable[],
  ) => void;
}

const workerScope = self as unknown as MinimalWorkerScope;

workerScope.addEventListener(
  "message",
  (event: MessageEvent<SimWorkerRequestMessage>) => {
    const { id, request } = event.data;

    try {
      const result = runMonteCarloBatch(request);

      const transferables: Transferable[] = [];
      const safeBuf = result.safeLinePositions.buffer;
      const collidingBuf = result.collidingLinePositions.buffer;

      if (safeBuf instanceof ArrayBuffer) {
        transferables.push(safeBuf);
      }
      if (collidingBuf instanceof ArrayBuffer && collidingBuf !== safeBuf) {
        transferables.push(collidingBuf);
      }

      workerScope.postMessage(
        {
          id,
          ok: true,
          result,
        },
        transferables,
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unknown Monte Carlo worker error";
      workerScope.postMessage({
        id,
        ok: false,
        error: message,
      });
    }
  },
);
