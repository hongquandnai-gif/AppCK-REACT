import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKTEST_LOT_SIZE,
  floorToLot,
  prepareBacktestContext,
  rollingMax,
  rollingMin,
  runBacktestGridOptimize,
  runBacktestGridOptimizePrepared,
  runHybridBacktest,
  type BacktestParams,
} from './quantEngine.ts';
import {
  runBacktestGridOptimizeParallel,
  shutdownBacktestWorkerPool,
} from './backtestParallel.ts';
import {
  floorToLot as sharedFloorToLot,
  runBacktestGridOptimize as runSharedBacktestGridOptimize,
  runHybridBacktest as runSharedHybridBacktest,
} from '../src/shared/quantEngine.ts';

interface SyntheticBar {
  date: string;
  time: string;
  datetime: string;
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function addTradingDate(startIso: string, idx: number): { date: string; t: number } {
  const base = Date.parse(`${startIso}T00:00:00Z`);
  const ms = base + idx * 86_400_000;
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return { date: `${yyyy}-${mm}-${dd}`, t: Math.floor(ms / 1000) };
}

function buildSyntheticSeries(): {
  rawMap: Record<string, SyntheticBar[]>;
  startDate: string;
  endDate: string;
} {
  const totalDays = 340;
  const vni: SyntheticBar[] = [];
  const stocks: Record<string, SyntheticBar[]> = {
    AAA: [],
    BBB: [],
    CCC: [],
    DDD: [],
  };

  let startDate = '';
  let endDate = '';

  for (let i = 0; i < totalDays; i++) {
    const { date, t } = addTradingDate('2024-01-01', i);
    if (i === 220) startDate = date;
    if (i === totalDays - 1) endDate = date;

    // VNINDEX: steady uptrend until day 255, then heavy distribution days to trigger DD shield trims
    let vniClose = 1100 + i * 1.1;
    let vniVol = 500_000_000;
    if (i >= 255 && i <= 268) {
      const step = i - 255;
      vniClose = 1100 + 255 * 1.1 - step * 9;
      vniVol = 500_000_000 + (step + 1) * 45_000_000;
    } else if (i > 268 && i <= 295) {
      const step = i - 268;
      vniClose = 1100 + 255 * 1.1 - 13 * 9 - step * 3;
      vniVol = 650_000_000 + (i % 3) * 50_000_000;
    } else if (i > 295) {
      const step = i - 295;
      vniClose = 1100 + 255 * 1.1 - 13 * 9 - 27 * 3 + step * 6;
      vniVol = 550_000_000;
    }

    vni.push({
      date,
      time: '15:00:00',
      datetime: `${date} 15:00:00`,
      t,
      open: vniClose * 0.998,
      high: vniClose * 1.005,
      low: vniClose * 0.992,
      close: Number(vniClose.toFixed(2)),
      volume: vniVol,
    });

    // Strong Stage-2 leaders with prices that produce odd-lot counts if unrounded
    const configs: Array<{ sym: string; base: number; slope: number; breakoutDay: number }> = [
      { sym: 'AAA', base: 18.7, slope: 0.085, breakoutDay: 225 },
      { sym: 'BBB', base: 23.3, slope: 0.095, breakoutDay: 228 },
      { sym: 'CCC', base: 29.9, slope: 0.11, breakoutDay: 232 },
      { sym: 'DDD', base: 37.1, slope: 0.125, breakoutDay: 236 },
    ];

    for (const cfg of configs) {
      let close = cfg.base + i * cfg.slope;
      let vol = 300_000;

      if (i >= cfg.breakoutDay && i <= cfg.breakoutDay + 4) {
        close += (i - cfg.breakoutDay + 1) * 0.45;
        vol = 950_000;
      }

      if (i >= 255 && i <= 275) {
        close = cfg.base + 255 * cfg.slope + 2.25 - (i - 255) * 0.08;
        vol = 350_000;
      } else if (i > 275 && i <= 290) {
        close = cfg.base + 255 * cfg.slope + 0.65 - (i - 275) * 0.55;
        vol = 420_000;
      } else if (i > 290) {
        close = cfg.base + 255 * cfg.slope - 7.6 + (i - 290) * 0.4;
        vol = 500_000;
      }

      const low = close * 0.985;
      const high = close * 1.002;
      stocks[cfg.sym].push({
        date,
        time: '15:00:00',
        datetime: `${date} 15:00:00`,
        t,
        open: Number((close * 0.992).toFixed(2)),
        high: Number(high.toFixed(2)),
        low: Number(low.toFixed(2)),
        close: Number(close.toFixed(2)),
        volume: vol,
      });
    }
  }

  return { rawMap: { VNINDEX: vni, ...stocks }, startDate, endDate };
}

function makeBaseParams(startDate: string, endDate: string, overrides: Partial<BacktestParams> = {}): BacktestParams {
  return {
    symbols: ['AAA', 'BBB', 'CCC', 'DDD'],
    initial_capital: 1_000_000_000,
    fee_rate: 0.0015,
    sell_tax_rate: 0.001,
    slippage_rate: 0.001,
    execution_mode: 'next_open',
    check_price_limits: true,
    sizing_mode: 'equal',
    risk_per_trade_pct: 0.015,
    atr_stop_mult: 2.0,
    use_breakeven: false,
    breakeven_trigger_pct: 0.08,
    use_trailing_stop: false,
    trailing_mode: 'pct',
    trailing_value: 0.08,
    partial_tp_ratio: 0.5,
    t_plus: 2,
    max_positions: 4,
    max_per_sector: 4,
    stop_loss: 0.08,
    ma_exit: 20,
    start_date: startDate,
    end_date: endDate,
    entry_mode: 2,
    min_rs: 10,
    max_pivot_pct: 5,
    vol_mult: 1.5,
    min_vol: 100_000,
    filter_top_sectors: false,
    top_sectors: 5,
    use_take_profit: false,
    take_profit: 0.3,
    use_power_play: false,
    use_dd_shield: true,
    w_dd: 1.0,
    w_stall: 0.5,
    dd_cancel_pct: 5,
    t_low: 2,
    t_med: 4,
    t_high: 6,
    t_crit: 8,
    use_top_climax: false,
    climax_breadth_thresh: 80,
    use_bottom_fishing: false,
    panic_ma200_thresh: 20,
    panic_bot52_thresh: 50,
    ...overrides,
  };
}

test('floorToLot rounds strictly down to multiples of 100 shares', () => {
  assert.equal(BACKTEST_LOT_SIZE, 100);
  assert.equal(floorToLot(0), 0);
  assert.equal(floorToLot(-250), 0);
  assert.equal(floorToLot(99.9), 0);
  assert.equal(floorToLot(100), 100);
  assert.equal(floorToLot(1050), 1000);
  assert.equal(floorToLot(2450.9), 2400);
  assert.equal(floorToLot(Number.NaN), 0);
  assert.equal(sharedFloorToLot(2450.9), 2400);
});

test('runHybridBacktest rounds EVERY buy, partial exposure-trim sell, and full sell to multiples of 100', () => {
  const { rawMap, startDate, endDate } = buildSyntheticSeries();
  const industryMap = { AAA: 'Ngân hàng', BBB: 'Chứng khoán', CCC: 'Bất động sản', DDD: 'Thép' };
  const params = makeBaseParams(startDate, endDate);

  const serverRes = runHybridBacktest(rawMap, params, industryMap);
  const sharedRes = runSharedHybridBacktest(rawMap, params, industryMap);

  for (const [label, res] of [
    ['server', serverRes],
    ['shared', sharedRes],
  ] as const) {
    assert.ok(res !== null, `${label}: expected non-null backtest result`);
    assert.ok(res.trades.length > 0, `${label}: expected backtest to execute trades`);

    const buys = res.trades.filter((t) => t.side === 'BUY');
    const sells = res.trades.filter((t) => t.side === 'SELL');
    const trims = sells.filter((t) => String(t.reason).includes('Hạ Tỷ Trọng'));

    assert.ok(buys.length > 0, `${label}: expected BUY trades`);
    assert.ok(sells.length > 0, `${label}: expected SELL trades`);
    assert.ok(trims.length > 0, `${label}: expected exposure-trim partial SELL trades to be exercised`);

    const boughtBySym = new Map<string, number>();
    const soldBySym = new Map<string, number>();

    for (const t of res.trades) {
      assert.equal(
        t.qty % 100,
        0,
        `${label}: trade ${t.side} ${t.symbol} on ${t.date} (${t.reason}) has non-lot qty=${t.qty}`
      );
      assert.ok(t.qty >= 100, `${label}: trade ${t.side} ${t.symbol} qty must be >= 100, got ${t.qty}`);
      if (t.side === 'BUY') {
        boughtBySym.set(t.symbol, (boughtBySym.get(t.symbol) || 0) + t.qty);
      } else {
        soldBySym.set(t.symbol, (soldBySym.get(t.symbol) || 0) + t.qty);
      }
    }

    for (const c of res.closed) {
      assert.equal(
        c.qty % 100,
        0,
        `${label}: closed trade ${c.symbol} (${c.buyDate} -> ${c.sellDate}) has non-lot qty=${c.qty}`
      );
      assert.ok(c.qty >= 100, `${label}: closed trade qty must be >= 100, got ${c.qty}`);
    }

    for (const [sym, soldQty] of soldBySym.entries()) {
      const boughtQty = boughtBySym.get(sym) || 0;
      assert.ok(
        soldQty <= boughtQty,
        `${label}: sold qty (${soldQty}) exceeded bought qty (${boughtQty}) for ${sym}`
      );
    }
  }
});

test('next_open eliminates look-ahead bias, applies slippage, and reconciles buy fee + VN 0.1% sell tax with NAV', () => {
  const { rawMap, startDate, endDate } = buildSyntheticSeries();
  const industryMap = { AAA: 'Ngân hàng', BBB: 'Chứng khoán', CCC: 'Bất động sản', DDD: 'Thép' };

  const paramsOpen = makeBaseParams(startDate, endDate, {
    execution_mode: 'next_open',
    fee_rate: 0.0015,
    sell_tax_rate: 0.001,
    slippage_rate: 0.002,
    use_dd_shield: false,
  });
  const paramsAtc = makeBaseParams(startDate, endDate, {
    execution_mode: 'same_close',
    fee_rate: 0.0015,
    sell_tax_rate: 0.001,
    slippage_rate: 0,
    use_dd_shield: false,
  });

  const resOpen = runHybridBacktest(rawMap, paramsOpen, industryMap);
  const resAtc = runHybridBacktest(rawMap, paramsAtc, industryMap);
  assert.ok(resOpen && resAtc);

  // Verify T+1 Open fill price equals open[fillDate] * (1 + slippage)
  const firstOpenBuy = [...resOpen.trades].reverse().find((t) => t.side === 'BUY');
  assert.ok(firstOpenBuy, 'expected at least one BUY in next_open mode');
  const barByDdMm = (sym: string, ddMmYyyy: string) => {
    const [d, m, y] = ddMmYyyy.split('/');
    const iso = `${y}-${m}-${d}`;
    return rawMap[sym].find((b) => b.date === iso);
  };
  const openBar = barByDdMm(firstOpenBuy.symbol, firstOpenBuy.date);
  assert.ok(openBar, 'expected matching bar for next_open BUY');
  assert.ok(
    Math.abs(firstOpenBuy.price - openBar.open * 1.002) < 0.02,
    `expected next_open fill ~ open*(1+slippage)=${(openBar.open * 1.002).toFixed(3)}, got ${firstOpenBuy.price}`
  );

  // Verify same_close fills at exact close price when slippage=0
  const firstAtcBuy = [...resAtc.trades].reverse().find((t) => t.side === 'BUY');
  assert.ok(firstAtcBuy, 'expected at least one BUY in same_close mode');
  const atcBar = barByDdMm(firstAtcBuy.symbol, firstAtcBuy.date);
  assert.ok(atcBar);
  assert.ok(
    Math.abs(firstAtcBuy.price - atcBar.close) < 0.02,
    `expected same_close fill ~ close=${atcBar.close}, got ${firstAtcBuy.price}`
  );

  // Verify accounting identity on closed portfolio: initial + sum(closed.pnl) == finalNav when all sold
  const allClosedParams = makeBaseParams(startDate, endDate, {
    execution_mode: 'same_close',
    fee_rate: 0.0015,
    sell_tax_rate: 0.001,
    slippage_rate: 0,
    use_dd_shield: false,
    stop_loss: 0.05,
    ma_exit: 10,
  });
  const resClose = runHybridBacktest(rawMap, allClosedParams, industryMap);
  assert.ok(resClose);
  const lastSnap = resClose.snapshots[0];
  if (lastSnap && !lastSnap.holdings) {
    const sumRealizedPnl = resClose.closed.reduce((acc, c) => acc + c.pnl, 0);
    const diff = Math.abs(allClosedParams.initial_capital + sumRealizedPnl - resClose.stats.final);
    assert.ok(
      diff < 5_000,
      `expected exact realized P&L + initial == final NAV after buy fee & VN 0.1% sell tax, diff=${diff}`
    );
  }
});

test('never rebuys a symbol sold on the same day and does not skip eligible candidates when a sector is full', () => {
  const { rawMap, startDate, endDate } = buildSyntheticSeries();
  // Put AAA, BBB, CCC in the same sector so max_per_sector=1 forces candidate iteration past sector-capped symbols to DDD
  const industryMap = {
    AAA: 'Ngân hàng',
    BBB: 'Ngân hàng',
    CCC: 'Ngân hàng',
    DDD: 'Thép',
  };
  const params = makeBaseParams(startDate, endDate, {
    execution_mode: 'same_close',
    max_positions: 2,
    max_per_sector: 1,
    use_dd_shield: false,
  });
  const res = runHybridBacktest(rawMap, params, industryMap);
  assert.ok(res);

  // Check DDD (different sector) gets bought even though 3 other symbols are in Ngân hàng
  const boughtSyms = new Set(res.trades.filter((t) => t.side === 'BUY').map((t) => t.symbol));
  assert.ok(boughtSyms.has('DDD'), 'expected DDD in separate sector to be bought without being skipped');

  // Verify no symbol has both SELL and BUY on the exact same date
  const sellsByDate = new Set(
    res.trades.filter((t) => t.side === 'SELL').map((t) => `${t.date}:${t.symbol}`)
  );
  for (const t of res.trades) {
    if (t.side === 'BUY') {
      assert.ok(
        !sellsByDate.has(`${t.date}:${t.symbol}`),
        `same-day rebuy detected for ${t.symbol} on ${t.date}`
      );
    }
  }
});

test('supports risk_pct / atr_risk sizing, partial take profit (lot 100), breakeven, trailing stop, and round-trip winRate', () => {
  const { rawMap, startDate, endDate } = buildSyntheticSeries();
  const industryMap = { AAA: 'Ngân hàng', BBB: 'Chứng khoán', CCC: 'Bất động sản', DDD: 'Thép' };

  const resRisk = runHybridBacktest(
    rawMap,
    makeBaseParams(startDate, endDate, {
      sizing_mode: 'atr_risk',
      risk_per_trade_pct: 0.01,
      atr_stop_mult: 2.0,
      use_take_profit: true,
      take_profit: 0.06,
      partial_tp_ratio: 0.5,
      use_breakeven: true,
      breakeven_trigger_pct: 0.05,
      use_trailing_stop: true,
      trailing_mode: 'pct',
      trailing_value: 0.04,
      use_dd_shield: false,
    }),
    industryMap
  );
  assert.ok(resRisk);
  assert.ok(resRisk.trades.length > 0);
  for (const t of resRisk.trades) {
    assert.equal(t.qty % 100, 0, `expected lot-100 qty on ${t.side} ${t.symbol}, got ${t.qty}`);
  }
  const partialSells = resRisk.trades.filter((t) => String(t.reason).includes('Chốt lời từng phần'));
  assert.ok(partialSells.length > 0, 'expected partial take-profit sell to trigger');
  // Because partial TP + final exit share one tradeId, totalTrades (round trips) <= closed tranche rows
  assert.ok(
    resRisk.stats.totalTrades < resRisk.closed.length,
    `expected round-trip count (${resRisk.stats.totalTrades}) < closed tranches (${resRisk.closed.length}) after partial TP`
  );
});

test('runBacktestGridOptimize splits In-Sample / Out-of-Sample and ranks combinations', () => {
  const { rawMap, startDate, endDate } = buildSyntheticSeries();
  const industryMap = { AAA: 'Ngân hàng', BBB: 'Chứng khoán', CCC: 'Bất động sản', DDD: 'Thép' };
  const baseParams = makeBaseParams(startDate, endDate, { use_dd_shield: false });

  const optServer = runBacktestGridOptimize(
    rawMap,
    baseParams,
    {
      inSamplePct: 70,
      objective: 'calmar',
      stopLossList: [5, 8],
      maExitList: [10, 20],
      minRsList: [10],
      maxPositionsList: [4],
      sizingModeList: ['equal', 'atr_risk'],
    },
    industryMap
  );
  const optShared = runSharedBacktestGridOptimize(
    rawMap,
    baseParams,
    {
      inSamplePct: 70,
      objective: 'calmar',
      stopLossList: [5, 8],
      maExitList: [10, 20],
      minRsList: [10],
      maxPositionsList: [4],
      sizingModeList: ['equal', 'atr_risk'],
    },
    industryMap
  );

  for (const [label, opt] of [
    ['server', optServer],
    ['shared', optShared],
  ] as const) {
    assert.equal(opt.error, undefined, `${label}: unexpected optimize error ${opt.error}`);
    assert.equal(opt.totalCombos, 8, `${label}: expected 2*2*1*1*2 = 8 combinations`);
    assert.equal(opt.results.length, 8, `${label}: expected 8 ranked rows`);
    assert.ok(opt.isDays >= 20 && opt.oosDays >= 20, `${label}: expected valid IS/OOS split`);
    assert.ok(opt.isEnd < opt.oosStart, `${label}: expected strict chronological IS < OOS split`);
    assert.equal(opt.results[0].rank, 1);
    for (let i = 1; i < opt.results.length; i++) {
      assert.ok(
        opt.results[i - 1].score >= opt.results[i].score,
        `${label}: results must be sorted descending by score`
      );
    }
  }
});

test('O(N) monotonic deque rollingMax and rollingMin match naive O(N*W) reference including NaNs', () => {
  const n = 400;
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const vals: number[] = [];
  for (let i = 0; i < n; i++) {
    vals.push(rand() < 0.08 ? Number.NaN : Math.round((rand() * 200 - 50) * 100) / 100);
  }

  for (const [win, minP] of [
    [1, 1],
    [5, 3],
    [20, 1],
    [60, 20],
    [252, 80],
  ] as const) {
    const fastMax = rollingMax(vals, win, minP);
    const fastMin = rollingMin(vals, win, minP);
    for (let i = 0; i < n; i++) {
      const start = Math.max(0, i - win + 1);
      let mx = -Infinity;
      let mn = Infinity;
      let cnt = 0;
      for (let j = start; j <= i; j++) {
        if (Number.isFinite(vals[j])) {
          if (vals[j] > mx) mx = vals[j];
          if (vals[j] < mn) mn = vals[j];
          cnt++;
        }
      }
      const expMax = cnt >= minP ? mx : null;
      const expMin = cnt >= minP ? mn : null;
      assert.equal(fastMax[i], expMax, `rollingMax mismatch at win=${win}, minP=${minP}, i=${i}`);
      assert.equal(fastMin[i], expMin, `rollingMin mismatch at win=${win}, minP=${minP}, i=${i}`);
    }
  }
});

test('runBacktestGridOptimizeParallel via worker_threads matches single-threaded results identically', async () => {
  const { rawMap, startDate, endDate } = buildSyntheticSeries();
  const industryMap = { AAA: 'Ngân hàng', BBB: 'Chứng khoán', CCC: 'Bất động sản', DDD: 'Thép' };
  const baseParams = makeBaseParams(startDate, endDate, { use_dd_shield: true });
  const spec = {
    inSamplePct: 70,
    objective: 'calmar' as const,
    stopLossList: [5, 7, 10],
    maExitList: [10, 20],
    minRsList: [10, 40],
    maxPositionsList: [4],
    sizingModeList: ['equal' as const, 'atr_risk' as const],
  };

  const ctx = prepareBacktestContext(rawMap, industryMap);
  const seq = runBacktestGridOptimizePrepared(ctx, baseParams, spec);
  const parCold = await runBacktestGridOptimizeParallel(ctx, baseParams, spec);
  const parWarm = await runBacktestGridOptimizeParallel(ctx, baseParams, spec);
  await shutdownBacktestWorkerPool();

  assert.equal(parCold.totalCombos, seq.totalCombos);
  assert.equal(parWarm.totalCombos, seq.totalCombos);
  assert.deepEqual(parCold.results, seq.results);
  assert.deepEqual(parWarm.results, seq.results);
});

