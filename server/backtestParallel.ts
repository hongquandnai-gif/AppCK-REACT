import os from 'node:os';
import { Worker } from 'node:worker_threads';
import {
  buildOptimizePlan,
  runBacktestGridOptimizePrepared,
  serializeBacktestContext,
  type BacktestOptimizeCombo,
  type BacktestOptimizeObjective,
  type BacktestOptimizeResult,
  type BacktestOptimizeRow,
  type BacktestOptimizeSpec,
  type BacktestParams,
  type BacktestPreparedContext,
  type SerializedBacktestContext,
} from './quantEngine.ts';
import type { BacktestWorkerRequest, BacktestWorkerResponse } from './backtestWorker.ts';

interface PooledWorker {
  worker: Worker;
  busy: boolean;
  lastCtxKey: string;
  idleTimer: NodeJS.Timeout | null;
}

const WORKER_IDLE_TTL_MS = 120_000;
const WORKER_URL = new URL('./backtestWorker.ts', import.meta.url);
const MAX_POOL_SIZE = Math.max(1, Math.min(4, os.cpus().length || 1));

const ctxIds = new WeakMap<BacktestPreparedContext, number>();
let nextCtxId = 1;
let nextJobId = 1;

const pool: PooledWorker[] = [];
let workerUnavailable = false;

function getCtxId(ctx: BacktestPreparedContext): number {
  let id = ctxIds.get(ctx);
  if (!id) {
    id = nextCtxId++;
    ctxIds.set(ctx, id);
  }
  return id;
}

function removeFromPool(entry: PooledWorker) {
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
  const idx = pool.indexOf(entry);
  if (idx >= 0) pool.splice(idx, 1);
}

function scheduleIdleShutdown(entry: PooledWorker) {
  if (entry.idleTimer) clearTimeout(entry.idleTimer);
  entry.worker.unref();
  entry.idleTimer = setTimeout(() => {
    if (!entry.busy) {
      removeFromPool(entry);
      void entry.worker.terminate();
    }
  }, WORKER_IDLE_TTL_MS);
  entry.idleTimer.unref();
}

function getWorkerExecArgv(): string[] {
  const out: string[] = [];
  const argv = process.execArgv;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input-type' || arg === '-e' || arg === '--eval' || arg === '-p' || arg === '--print') {
      i++; // skip value
      continue;
    }
    if (arg.startsWith('--input-type=')) continue;
    out.push(arg);
  }
  return out;
}

function acquireWorker(): PooledWorker {
  for (let i = 0; i < pool.length; i++) {
    const entry = pool[i];
    if (!entry.busy) {
      entry.busy = true;
      if (entry.idleTimer) {
        clearTimeout(entry.idleTimer);
        entry.idleTimer = null;
      }
      entry.worker.ref();
      return entry;
    }
  }

  const worker = new Worker(WORKER_URL, { execArgv: getWorkerExecArgv() });
  const entry: PooledWorker = {
    worker,
    busy: true,
    lastCtxKey: '',
    idleTimer: null,
  };
  worker.on('exit', () => {
    removeFromPool(entry);
  });
  pool.push(entry);
  return entry;
}

function dispatchToWorker(
  entry: PooledWorker,
  ctxKey: string,
  serializedCtx: SerializedBacktestContext,
  baseParams: BacktestParams,
  combos: BacktestOptimizeCombo[],
  isStart: string,
  isEnd: string,
  oosStart: string,
  oosEnd: string,
  objective: BacktestOptimizeObjective
): Promise<BacktestOptimizeRow[]> {
  return new Promise((resolve, reject) => {
    const jobId = nextJobId++;
    const needFullCtx = entry.lastCtxKey !== ctxKey;

    const cleanup = () => {
      entry.worker.off('message', onMessage);
      entry.worker.off('error', onError);
      entry.worker.off('exit', onExit);
    };

    const onMessage = (resp: BacktestWorkerResponse) => {
      if (resp.jobId !== jobId) return;
      cleanup();
      entry.busy = false;
      if (resp.error) {
        entry.lastCtxKey = '';
        scheduleIdleShutdown(entry);
        reject(new Error(resp.error));
        return;
      }
      entry.lastCtxKey = ctxKey;
      scheduleIdleShutdown(entry);
      resolve(resp.rows ?? []);
    };

    const onError = (err: Error) => {
      cleanup();
      removeFromPool(entry);
      void entry.worker.terminate();
      reject(err);
    };

    const onExit = (code: number) => {
      cleanup();
      removeFromPool(entry);
      reject(new Error(`Backtest worker exited unexpectedly with code ${code}`));
    };

    entry.worker.on('message', onMessage);
    entry.worker.on('error', onError);
    entry.worker.on('exit', onExit);

    const req: BacktestWorkerRequest = {
      jobId,
      ctxKey,
      serializedCtx: needFullCtx ? serializedCtx : undefined,
      baseParams,
      combos,
      isStart,
      isEnd,
      oosStart,
      oosEnd,
      objective,
    };
    entry.worker.postMessage(req);
  });
}

export async function shutdownBacktestWorkerPool(): Promise<void> {
  const entries = pool.splice(0, pool.length);
  await Promise.all(
    entries.map((entry) => {
      if (entry.idleTimer) {
        clearTimeout(entry.idleTimer);
        entry.idleTimer = null;
      }
      return entry.worker.terminate();
    })
  );
}

export async function runBacktestGridOptimizeParallel(
  ctx: BacktestPreparedContext,
  baseParams: BacktestParams,
  spec: BacktestOptimizeSpec = {}
): Promise<BacktestOptimizeResult> {
  const t0 = Date.now();
  const plan = buildOptimizePlan(ctx, baseParams, spec);
  if (!plan.valid) {
    return {
      splitDate: '',
      isStart: baseParams.start_date,
      isEnd: baseParams.end_date,
      oosStart: '',
      oosEnd: '',
      isDays: plan.fullDays,
      oosDays: 0,
      inSamplePct: plan.inSamplePct,
      objective: plan.objective,
      totalCombos: 0,
      elapsedMs: Date.now() - t0,
      results: [],
      error:
        'Cần tối thiểu 40 phiên giao dịch trong khoảng thời gian để chia kiểm định In-Sample / Out-of-Sample.',
    };
  }

  // For tiny grids (< 4 combos) or single-core hosts, run inline without thread dispatch overhead
  if (workerUnavailable || MAX_POOL_SIZE <= 1 || plan.combos.length < 4) {
    return runBacktestGridOptimizePrepared(ctx, baseParams, spec);
  }

  try {
    const serializedCtx = serializeBacktestContext(ctx, baseParams);
    const ctxId = getCtxId(ctx);
    const ctxKey = `${ctxId}|${serializedCtx.ddKey}|${serializedCtx.topSectorsKey ?? 'none'}`;

    const workerCount = Math.min(MAX_POOL_SIZE, Math.ceil(plan.combos.length / 2));
    const chunks: BacktestOptimizeCombo[][] = Array.from({ length: workerCount }, () => []);
    // Interleaved round-robin distribution balances heavy/light parameter combos across threads
    for (let i = 0; i < plan.combos.length; i++) {
      chunks[i % workerCount].push(plan.combos[i]);
    }

    const activeChunks = chunks.filter((c) => c.length > 0);
    const workers = activeChunks.map(() => acquireWorker());

    const sliceResults = await Promise.all(
      activeChunks.map((combos, idx) =>
        dispatchToWorker(
          workers[idx],
          ctxKey,
          serializedCtx,
          baseParams,
          combos,
          plan.isStart,
          plan.isEnd,
          plan.oosStart,
          plan.oosEnd,
          plan.objective
        )
      )
    );

    const allRows: BacktestOptimizeRow[] = new Array(plan.combos.length);
    const activeCount = activeChunks.length;
    for (let w = 0; w < activeCount; w++) {
      const part = sliceResults[w];
      for (let j = 0; j < part.length; j++) {
        allRows[j * activeCount + w] = part[j];
      }
    }

    allRows.sort((a, b) => b.score - a.score);
    const topRows = allRows.slice(0, 25).map((r, idx) => ({ ...r, rank: idx + 1 }));

    return {
      splitDate: plan.oosStart,
      isStart: plan.isStart,
      isEnd: plan.isEnd,
      oosStart: plan.oosStart,
      oosEnd: plan.oosEnd,
      isDays: plan.isDays,
      oosDays: plan.oosDays,
      inSamplePct: plan.inSamplePct,
      objective: plan.objective,
      totalCombos: plan.combos.length,
      elapsedMs: Date.now() - t0,
      results: topRows,
    };
  } catch (err) {
    // Graceful fallback to single-threaded execution if worker_threads fails in a restricted runtime
    console.warn('[backtestParallel] Worker execution failed, falling back to single-thread:', err);
    workerUnavailable = true;
    return runBacktestGridOptimizePrepared(ctx, baseParams, spec);
  }
}
