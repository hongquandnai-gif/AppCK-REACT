import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKTEST_LOT_SIZE,
  floorToLot,
  runHybridBacktest,
  type BacktestParams,
} from './quantEngine.ts';
import {
  floorToLot as sharedFloorToLot,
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

  const params: BacktestParams = {
    symbols: ['AAA', 'BBB', 'CCC', 'DDD'],
    initial_capital: 1_000_000_000,
    fee_rate: 0.0015,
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
  };

  const serverRes = runHybridBacktest(rawMap, params, industryMap);
  const sharedRes = runSharedHybridBacktest(rawMap, params);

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
