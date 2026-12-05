import { parentPort } from 'node:worker_threads';
import {
  evaluateOptimizeComboSlice,
  hydrateBacktestContext,
  type BacktestOptimizeCombo,
  type BacktestOptimizeObjective,
  type BacktestOptimizeRow,
  type BacktestParams,
  type BacktestPreparedContext,
  type SerializedBacktestContext,
} from './quantEngine.ts';

export interface BacktestWorkerRequest {
  jobId: number;
  ctxKey: string;
  serializedCtx?: SerializedBacktestContext;
  baseParams: BacktestParams;
  combos: BacktestOptimizeCombo[];
  isStart: string;
  isEnd: string;
  oosStart: string;
  oosEnd: string;
  objective: BacktestOptimizeObjective;
}

export interface BacktestWorkerResponse {
  jobId: number;
  rows?: BacktestOptimizeRow[];
  error?: string;
}

let cachedCtxKey = '';
let cachedCtx: BacktestPreparedContext | null = null;

if (parentPort) {
  const port = parentPort;
  port.on('message', (msg: BacktestWorkerRequest) => {
    try {
      if (msg.serializedCtx) {
        cachedCtx = hydrateBacktestContext(msg.serializedCtx);
        cachedCtxKey = msg.ctxKey;
      } else if (!cachedCtx || cachedCtxKey !== msg.ctxKey) {
        throw new Error('Worker context cache miss');
      }

      const rows = evaluateOptimizeComboSlice(
        cachedCtx,
        msg.baseParams,
        msg.combos,
        msg.isStart,
        msg.isEnd,
        msg.oosStart,
        msg.oosEnd,
        msg.objective
      );

      const resp: BacktestWorkerResponse = { jobId: msg.jobId, rows };
      port.postMessage(resp);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const resp: BacktestWorkerResponse = { jobId: msg.jobId, error: message };
      port.postMessage(resp);
    }
  });
}
