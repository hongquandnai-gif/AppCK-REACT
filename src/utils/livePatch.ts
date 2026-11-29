export interface OrderBookLevelDto {
  price: number;
  vol: number;
}

export interface LiveTickDto {
  symbol: string;
  last: number;
  open?: number;
  high?: number;
  low?: number;
  avg?: number;
  ceil?: number;
  floor?: number;
  ref: number | null;
  delta: number;
  pct: number;
  volume: number;
  lastVol?: number;
  value_bil?: number;
  time: string;
  tradeDate?: string;
  exchange?: 'HOSE' | 'HNX' | 'UPCOM' | 'DER';
  liveSource?: 'SSI_WS' | 'BOARD';
  side?: 'B' | 'S' | 'M';
  bids?: OrderBookLevelDto[];
  asks?: OrderBookLevelDto[];
  fBuyVol?: number;
  fBuyValBil?: number;
  fSellVol?: number;
  fSellValBil?: number;
  fCurrentRoom?: number;
}

export interface PatchOhlcOptions {
  isIntraday?: boolean;
  tfMinutes?: number;
  activeMas?: number[];
  showMaVol?: boolean;
  fallbackToDaily?: boolean;
}

/**
 * Patches live index cards and their last chart point in-place from WS ticks.
 * Returns the original array reference if nothing actually changed.
 */
export function patchIndicesWithTicks(
  indices: any[],
  ticks: Record<string, LiveTickDto>
): any[] {
  if (!indices.length) return indices;
  let changed = false;

  const next = indices.map((item) => {
    const tick = ticks[item.symbol];
    if (!tick || !Number.isFinite(tick.last) || tick.last <= 0) return item;

    const prevClose = item.prevClose && item.prevClose > 0 ? item.prevClose : tick.ref;
    const delta = prevClose && prevClose > 0 ? tick.last - prevClose : tick.delta;
    const pct = prevClose && prevClose > 0 ? (delta / prevClose) * 100 : tick.pct;
    const nextValBil =
      tick.value_bil && tick.value_bil > 0 ? Number(tick.value_bil.toFixed(2)) : item.totalValBil;
    const nextVolMil =
      tick.volume > 0 ? Number((tick.volume / 1e6).toFixed(2)) : item.totalVolMil;

    const samePx = Math.abs((item.lastPx ?? 0) - tick.last) < 1e-6;
    const sameVal = Math.abs((item.totalValBil ?? 0) - (nextValBil ?? 0)) < 1e-6;
    const sameVol = Math.abs((item.totalVolMil ?? 0) - (nextVolMil ?? 0)) < 1e-6;
    if (samePx && sameVal && sameVol) return item;

    changed = true;
    let nextPoints = item.points;
    if (Array.isArray(item.points) && item.points.length > 0) {
      const lastIdx = item.points.length - 1;
      const lastPt = item.points[lastIdx];
      nextPoints = item.points.slice();
      nextPoints[lastIdx] = {
        ...lastPt,
        close: tick.last,
      };
    }

    const prevTotalValBil = item.prevTotalValBil ?? 0;
    const valDeltaPct =
      prevTotalValBil > 0 && nextValBil > 0
        ? Number((((nextValBil - prevTotalValBil) / prevTotalValBil) * 100).toFixed(2))
        : item.valDeltaPct;

    return {
      ...item,
      lastPx: tick.last,
      delta,
      pct,
      totalValBil: nextValBil,
      totalVolMil: nextVolMil,
      valDeltaPct,
      points: nextPoints,
    };
  });

  return changed ? next : indices;
}

/**
 * Patches Treemap rows and up/down/ref counts in-place from WS ticks.
 * Switches status metadata to `mode: 'live', source: 'SSI WS'` whenever live SSI WS ticks update tiles.
 */
export function patchTreemapWithTicks(
  tmResp: any,
  ticks: Record<string, LiveTickDto>,
  sizeMode: 'value' | 'volume'
): any {
  if (!tmResp || !Array.isArray(tmResp.rows) || !tmResp.rows.length) return tmResp;
  let changed = false;
  let hasSsiWsTick = false;
  let up = 0;
  let down = 0;
  let ref = 0;
  let latestTime = tmResp.syncTime;

  const nextRows = tmResp.rows.map((r: any) => {
    const tick = ticks[r.symbol];
    if (!tick || !Number.isFinite(tick.last) || tick.last <= 0) {
      if (r.pct > 0) up++;
      else if (r.pct < 0) down++;
      else ref++;
      return r;
    }

    if (tick.liveSource === 'SSI_WS') hasSsiWsTick = true;

    const nextPrice = Number(tick.last.toFixed(2));
    const nextPct = Number(tick.pct.toFixed(2));
    const vol = tick.volume > 0 ? tick.volume : 0;
    const valBil =
      tick.value_bil && tick.value_bil > 0
        ? tick.value_bil
        : vol > 0
        ? (tick.last * vol) / 1e6
        : r.sizeVal;
    const nextSizeVal =
      sizeMode === 'value'
        ? Number(valBil.toFixed(2))
        : vol > 0
        ? Math.round(vol)
        : r.sizeVal;

    if (nextPct > 0) up++;
    else if (nextPct < 0) down++;
    else ref++;

    if (
      Math.abs(r.price - nextPrice) >= 1e-6 ||
      Math.abs(r.pct - nextPct) >= 1e-6 ||
      Math.abs(r.sizeVal - nextSizeVal) >= 1e-6
    ) {
      changed = true;
      if (tick.time) latestTime = tick.time;
      return {
        ...r,
        price: nextPrice,
        pct: nextPct,
        sizeVal: nextSizeVal > 0 ? nextSizeVal : r.sizeVal,
      };
    }
    return r;
  });

  if (!changed) {
    if (hasSsiWsTick && tmResp.source !== 'SSI WS') {
      return {
        ...tmResp,
        mode: 'live',
        source: 'SSI WS',
        syncTime: latestTime,
      };
    }
    return tmResp;
  }

  return {
    ...tmResp,
    mode: hasSsiWsTick ? 'live' : tmResp.mode,
    source: hasSsiWsTick ? 'SSI WS' : tmResp.source,
    syncTime: latestTime,
    counts: { up, down, ref },
    rows: nextRows,
  };
}

function formatDdMmYyyy(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

function formatDdMmYy(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return y && m && d ? `${d}/${m}/${y.slice(2)}` : isoDate;
}

function bucketHm(hms: string, tfMinutes: number): string | null {
  const parts = String(hms || '').split(':');
  if (parts.length < 2) return null;
  const hh = Number(parts[0]);
  const mm = Number(parts[1]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  const step = Math.max(1, Math.round(tfMinutes));
  const totalMin = hh * 60 + mm;
  const floored = Math.floor(totalMin / step) * step;
  const fh = String(Math.floor(floored / 60)).padStart(2, '0');
  const fm = String(floored % 60).padStart(2, '0');
  return `${fh}:${fm}`;
}

function computeLastMas(
  bars: any[],
  activeMas?: number[],
  showMaVol?: boolean,
  existingMas?: Record<string, number | null>
): Record<string, number | null> | undefined {
  if (!existingMas && (!activeMas || !activeMas.length)) return existingMas;
  const out: Record<string, number | null> = { ...(existingMas || {}) };
  const keys = activeMas && activeMas.length
    ? activeMas
    : Object.keys(out)
        .filter((k) => /^MA\d+$/.test(k))
        .map((k) => Number(k.slice(2)))
        .filter((n) => Number.isFinite(n) && n > 1);

  for (const w of keys) {
    const slice = bars.slice(-w);
    if (slice.length > 0) {
      const avg = slice.reduce((acc, b) => acc + Number(b.close || 0), 0) / slice.length;
      out[`MA${w}`] = Number(avg.toFixed(4));
    }
  }
  if (showMaVol || (existingMas && 'MA20_Vol' in existingMas)) {
    const slice = bars.slice(-20);
    if (slice.length > 0) {
      const avgV = slice.reduce((acc, b) => acc + Number(b.volume || 0), 0) / slice.length;
      out.MA20_Vol = Math.round(avgV);
    }
  }
  return out;
}

/**
 * Patches EOD or Intraday OHLC candlestick bars in-place from a live WS tick:
 * - For EOD: appends a new daily bar if `tick.tradeDate > last.date`, or updates today's bar OHLCV & MAs in-place.
 * - For Intraday: updates the current timeframe bucket bar or appends a new bucket bar when `tick.time` advances.
 */
export function patchOhlcBarsWithTick(
  bars: any[],
  tick: LiveTickDto | undefined,
  isIntradayOrOpts: boolean | PatchOhlcOptions = false
): any[] {
  if (!bars.length || !tick || !Number.isFinite(tick.last) || tick.last <= 0) return bars;
  const opts: PatchOhlcOptions =
    typeof isIntradayOrOpts === 'boolean' ? { isIntraday: isIntradayOrOpts } : isIntradayOrOpts;
  const isIntraday = Boolean(opts.isIntraday && !opts.fallbackToDaily);

  const lastIdx = bars.length - 1;
  const last = bars[lastIdx];

  // --- INTRADAY MODE (1m / 5m / 15m / 30m / 60m) ---
  if (isIntraday) {
    const tfMin = opts.tfMinutes ?? 1;
    const tickHm = bucketHm(tick.time, tfMin);
    const tickDate = tick.tradeDate || last.date;

    // If chart is still showing an older session and a live tick for today arrives, append/switch bucket
    const isSameSession = !tickDate || !last.date || last.date === tickDate;
    const isNewBucket =
      tickHm !== null &&
      ((tickDate && last.date && tickDate > last.date) ||
        (isSameSession && typeof last.time === 'string' && tickHm > last.time));

    if (isNewBucket && tickHm) {
      const dStr = tickDate || last.date || '';
      const [y, m, d] = dStr.split('-');
      const prevClose = last.close;
      const pct =
        prevClose && prevClose > 0
          ? Number((((tick.last - prevClose) / prevClose) * 100).toFixed(2))
          : 0;
      const newBar = {
        date: dStr,
        time: tickHm,
        dtDisplay: dStr ? `${formatDdMmYyyy(dStr)} ${tickHm}` : tickHm,
        label: tickHm,
        open: tick.last,
        high: tick.last,
        low: tick.last,
        close: tick.last,
        volume: tick.lastVol && tick.lastVol > 0 ? tick.lastVol : 0,
        prevClose,
        pct,
        _cumVol: tick.volume > 0 ? tick.volume : undefined,
      };
      // If switching from yesterday's session to today's live session, keep label clear
      if (dStr && last.date && dStr > last.date && y && m && d) {
        newBar.label = `${d}/${m} ${tickHm}`;
      }
      return [...bars, newBar];
    }

    const nextClose = tick.last;
    const nextHigh = Math.max(last.high, nextClose);
    const nextLow = Math.min(last.low, nextClose);
    let nextVol = last.volume || 0;
    if (tick.volume > 0 && typeof last._cumVol === 'number' && tick.volume > last._cumVol) {
      nextVol = nextVol + (tick.volume - last._cumVol);
    } else if (tick.lastVol && tick.lastVol > 0 && Math.abs(last.close - nextClose) >= 1e-6) {
      nextVol = nextVol + tick.lastVol;
    }

    const nextPct =
      last.prevClose && last.prevClose > 0
        ? Number((((nextClose - last.prevClose) / last.prevClose) * 100).toFixed(2))
        : last.pct;

    if (
      Math.abs(last.close - nextClose) < 1e-6 &&
      Math.abs(last.high - nextHigh) < 1e-6 &&
      Math.abs(last.low - nextLow) < 1e-6 &&
      Math.abs((last.volume ?? 0) - nextVol) < 1e-6
    ) {
      return bars;
    }

    const next = bars.slice();
    next[lastIdx] = {
      ...last,
      high: nextHigh,
      low: nextLow,
      close: nextClose,
      volume: nextVol,
      pct: nextPct,
      _cumVol: tick.volume > 0 ? tick.volume : last._cumVol,
    };
    return next;
  }

  // --- EOD / DAILY MODE ---
  const tickDate = tick.tradeDate;
  if (tickDate && typeof last.date === 'string' && tickDate > last.date) {
    // Append today's brand-new live daily candle from SSI WS!
    const open = tick.open && tick.open > 0 ? tick.open : tick.last;
    const high = Math.max(open, tick.high && tick.high > 0 ? tick.high : tick.last, tick.last);
    const low = Math.min(open, tick.low && tick.low > 0 ? tick.low : tick.last, tick.last);
    const prevClose = tick.ref && tick.ref > 0 ? tick.ref : last.close;
    const pct =
      prevClose && prevClose > 0
        ? Number((((tick.last - prevClose) / prevClose) * 100).toFixed(2))
        : tick.pct;
    const newBar: any = {
      date: tickDate,
      time: formatDdMmYyyy(tickDate),
      dtDisplay: formatDdMmYyyy(tickDate),
      label: formatDdMmYy(tickDate),
      open,
      high,
      low,
      close: tick.last,
      volume: tick.volume > 0 ? tick.volume : 0,
      prevClose,
      pct,
    };
    const appended = [...bars, newBar];
    if (last.mas || opts.activeMas?.length) {
      newBar.mas = computeLastMas(appended, opts.activeMas, opts.showMaVol, last.mas);
    }
    return appended;
  }

  const nextClose = tick.last;
  const nextOpen = last.open > 0 ? last.open : tick.open || nextClose;
  const nextHigh = Math.max(last.high, tick.high && tick.high > 0 ? tick.high : nextClose, nextClose);
  const nextLow = Math.min(last.low, tick.low && tick.low > 0 ? tick.low : nextClose, nextClose);
  const nextVol = tick.volume > 0 ? Math.max(last.volume || 0, tick.volume) : last.volume;
  const nextPct =
    last.prevClose && last.prevClose > 0
      ? Number((((nextClose - last.prevClose) / last.prevClose) * 100).toFixed(2))
      : last.pct;

  if (
    Math.abs(last.close - nextClose) < 1e-6 &&
    Math.abs(last.high - nextHigh) < 1e-6 &&
    Math.abs(last.low - nextLow) < 1e-6 &&
    Math.abs((last.volume ?? 0) - (nextVol ?? 0)) < 1e-6
  ) {
    return bars;
  }

  const next = bars.slice();
  const updatedLast: any = {
    ...last,
    open: nextOpen,
    high: nextHigh,
    low: nextLow,
    close: nextClose,
    volume: nextVol,
    pct: nextPct,
  };
  next[lastIdx] = updatedLast;
  if (last.mas || opts.activeMas?.length) {
    updatedLast.mas = computeLastMas(next, opts.activeMas, opts.showMaVol, last.mas);
  }
  return next;
}

/**
 * Patches portfolio rows and KPI totals instantaneously from WS ticks.
 */
export function patchPortfolioWithTicks(
  portEval: any,
  ticks: Record<string, LiveTickDto>,
  cashVnd: number
): any {
  if (!portEval || !Array.isArray(portEval.rows) || !portEval.rows.length) return portEval;
  let changed = false;

  let totCost = 0;
  let totVal = 0;
  let totTodayPl = 0;

  const updated = portEval.rows.map((r: any) => {
    const tick = ticks[r.symbol];
    const bp = Number(r.buyPrice);
    const qty = Number(r.qty);
    let curPx = Number(r.currentPrice);
    let todayPl = Number(r.todayPl);

    if (tick && Number.isFinite(tick.last) && tick.last > 0) {
      const nextPx = Number(tick.last.toFixed(2));
      const nextTodayPl =
        tick.ref && tick.ref > 0
          ? Math.round((tick.last - tick.ref) * qty * 1000)
          : Math.round(tick.delta * qty * 1000);
      if (Math.abs(nextPx - curPx) >= 1e-6 || nextTodayPl !== todayPl) {
        changed = true;
        curPx = nextPx;
        todayPl = nextTodayPl;
      }
    }

    const plVnd = Math.round((curPx - bp) * qty * 1000);
    const plPct = bp > 0 ? Number(((curPx / bp - 1) * 100).toFixed(2)) : 0;
    const rowVal = curPx * qty * 1000;
    totCost += bp * qty * 1000;
    totVal += rowVal;
    totTodayPl += todayPl;

    return {
      ...r,
      currentPrice: curPx,
      plVnd,
      plPct,
      todayPl,
      _rowVal: rowVal,
    };
  });

  if (!changed) return portEval;

  const navAll = totVal + cashVnd;
  const denom = navAll > 0 ? navAll : 1;
  const rows = updated.map(({ _rowVal, ...rest }: any) => ({
    ...rest,
    weightPct: Number(((_rowVal / denom) * 100).toFixed(2)),
  }));
  const totPl = totVal - totCost;

  return {
    ...portEval,
    kpis: {
      totalPl: Math.round(totPl),
      totalPlPct: totCost > 0 ? Number(((totPl / totCost) * 100).toFixed(2)) : 0,
      todayPl: Math.round(totTodayPl),
      stockVal: Math.round(totVal),
      nav: Math.round(navAll),
    },
    rows,
  };
}

/**
 * Patches generic screener / sector stock table rows (`price`, `changePct`, `volume`)
 * cleanly in-place from WS ticks.
 */
export function patchStockRowsWithTicks<
  T extends { symbol: string; price?: number; changePct?: number; volume?: number }
>(rows: T[], ticks: Record<string, LiveTickDto>): T[] {
  if (!rows.length) return rows;
  let changed = false;

  const next = rows.map((r) => {
    const tick = ticks[r.symbol];
    if (!tick || !Number.isFinite(tick.last) || tick.last <= 0) return r;
    const nextPrice = Number(tick.last.toFixed(2));
    const nextPct =
      typeof r.changePct === 'number' ? Number(tick.pct.toFixed(2)) : r.changePct;
    const nextVol =
      typeof r.volume === 'number' && tick.volume > 0 ? Math.round(tick.volume) : r.volume;

    if (
      (typeof r.price === 'number' && Math.abs(r.price - nextPrice) >= 1e-6) ||
      (typeof r.changePct === 'number' &&
        typeof nextPct === 'number' &&
        Math.abs(r.changePct - nextPct) >= 1e-6) ||
      (typeof r.volume === 'number' && typeof nextVol === 'number' && r.volume !== nextVol)
    ) {
      changed = true;
      return {
        ...r,
        ...(typeof r.price === 'number' ? { price: nextPrice } : {}),
        ...(typeof r.changePct === 'number' ? { changePct: nextPct } : {}),
        ...(typeof r.volume === 'number' ? { volume: nextVol } : {}),
      };
    }
    return r;
  });

  return changed ? next : rows;
}

function maStatusLabel(px: number, mv: number | null | undefined): string {
  if (mv === null || mv === undefined || !Number.isFinite(mv)) return '—';
  const stt = Math.abs(px - mv) <= 0.001 * px ? 'CHẠM' : px > mv ? 'TRÊN' : 'DƯỚI';
  return `${stt} (${mv.toFixed(2)})`;
}

/**
 * Patches Sector MA Trend results in-place from real-time SSI WebSocket ticks for BOTH modes:
 * - `mode: 'all'`: updates underlying stock snapshots & recomputes every sector's `% Mạnh (>MA20)`,
 *   `% Yếu (<MA50)`, `Phân loại`, `Mã nổi bật`, and `Δ (%)` live without re-fetching!
 * - `mode: 'group'`: updates `price`, `changePct`, AND recomputes `TRÊN / DƯỚI / CHẠM` for MA10..MA200!
 */
export function patchSectorMaWithTicks(
  secMaRes: any,
  ticks: Record<string, LiveTickDto>
): any {
  if (!secMaRes || !Array.isArray(secMaRes.rows) || !secMaRes.rows.length) return secMaRes;

  if (secMaRes.mode === 'group') {
    let changed = false;
    let latestTime = secMaRes.syncTime;
    const nextRows = secMaRes.rows.map((r: any) => {
      const tick = ticks[r.symbol];
      if (!tick || !Number.isFinite(tick.last) || tick.last <= 0) return r;
      const nextPrice = Number(tick.last.toFixed(2));
      const nextPct = Number(tick.pct.toFixed(2));
      if (Math.abs(r.price - nextPrice) < 1e-6 && Math.abs(r.changePct - nextPct) < 1e-6) {
        return r;
      }
      changed = true;
      if (tick.time) latestTime = tick.time;

      let nextMas = r.mas;
      if (r.maValues && typeof r.maValues === 'object') {
        nextMas = { ...r.mas };
        for (const [k, mv] of Object.entries(r.maValues as Record<string, number | null>)) {
          nextMas[k] = maStatusLabel(nextPrice, mv);
        }
      }
      return {
        ...r,
        price: nextPrice,
        changePct: nextPct,
        mas: nextMas,
      };
    });

    if (!changed) return secMaRes;
    return {
      ...secMaRes,
      syncTime: latestTime,
      liveUpdated: true,
      rows: nextRows,
    };
  }

  if (secMaRes.mode === 'all' && Array.isArray(secMaRes.stockSnapshots) && secMaRes.stockSnapshots.length) {
    let anyPriceChanged = false;
    let latestTime = secMaRes.syncTime;

    const nextSnapshots = secMaRes.stockSnapshots.map((s: any) => {
      const tick = ticks[s.symbol];
      if (!tick || !Number.isFinite(tick.last) || tick.last <= 0) return s;
      const nextPrice = Number(tick.last.toFixed(2));
      if (Math.abs(s.price - nextPrice) < 1e-6) return s;
      anyPriceChanged = true;
      if (tick.time) latestTime = tick.time;
      return { ...s, price: nextPrice };
    });

    if (!anyPriceChanged) return secMaRes;

    const groups = new Map<
      string,
      { tot: number; a20: number; b50: number; bestD: number; hl: string }
    >();

    for (const s of nextSnapshots) {
      const ind = s.industry || 'Khác';
      const g = groups.get(ind) || { tot: 0, a20: 0, b50: 0, bestD: -1e9, hl: '' };
      g.tot += 1;
      const cNow = s.price;
      const m20 = s.ma20;
      const m50 = s.ma50;
      if (typeof m20 === 'number' && Number.isFinite(m20) && m20 > 0) {
        if (Math.abs(cNow - m20) > 0.001 * cNow && cNow > m20) g.a20 += 1;
        const dPct = ((cNow - m20) / m20) * 100;
        if (dPct > g.bestD) {
          g.bestD = dPct;
          g.hl = s.symbol;
        }
      }
      if (typeof m50 === 'number' && Number.isFinite(m50) && m50 > 0) {
        if (Math.abs(cNow - m50) > 0.001 * cNow && cNow < m50) g.b50 += 1;
      }
      groups.set(ind, g);
    }

    const nextRows = [...groups.entries()].map(([ind, g]) => {
      const pctS = Number(((g.a20 / g.tot) * 100).toFixed(1));
      const pctW = Number(((g.b50 / g.tot) * 100).toFixed(1));
      const lbl = pctS >= 50 ? 'DẪN DẮT' : pctW >= 50 ? 'YẾU' : 'TRUNG LẬP';
      return {
        industry: ind,
        classification: lbl,
        pctStrong: pctS,
        pctWeak: pctW,
        total: g.tot,
        highlight: g.hl,
        refMa: 'MA20',
        deltaPct: g.hl ? Number(g.bestD.toFixed(1)) : null,
      };
    });

    nextRows.sort((a, b) => b.pctStrong - a.pctStrong || a.pctWeak - b.pctWeak);

    return {
      ...secMaRes,
      syncTime: latestTime,
      liveUpdated: true,
      stockSnapshots: nextSnapshots,
      rows: nextRows,
    };
  }

  return secMaRes;
}

/**
 * Patches Foreign Trading (Giao dịch khối ngoại) stocks, topBuy/topSell, and SSI ICB sectors
 * in-place from live SSI WebSocket ticks without flickering or resetting chart zoom.
 */
export function patchForeignTradingWithTicks(
  foreignResp: any,
  ticks: Record<string, LiveTickDto>
): any {
  if (!foreignResp || !Array.isArray(foreignResp.stocks) || !foreignResp.stocks.length) {
    return foreignResp;
  }

  let changed = false;
  let foreignFlowChanged = false;
  let hasSsiWs = false;
  let latestTime = foreignResp.syncTime;

  const nextStocks = foreignResp.stocks.map((row: any) => {
    const tick = ticks[row.symbol];
    if (!tick || !Number.isFinite(tick.last) || tick.last <= 0) return row;
    if (tick.liveSource === 'SSI_WS') hasSsiWs = true;

    const nextPrice = Number(tick.last.toFixed(2));
    const nextPct = Number(tick.pct.toFixed(2));

    let nextBuyVol = row.buyVol;
    let nextSellVol = row.sellVol;
    let nextBuyValBil = row.buyValBil;
    let nextSellValBil = row.sellValBil;
    let nextCurrentRoom = row.currentRoom;
    let nextRoomPct = row.roomPct;

    if (tick.fCurrentRoom !== undefined && tick.fCurrentRoom >= 0) {
      nextCurrentRoom = tick.fCurrentRoom;
      if (row.totalRoom > 0) {
        nextRoomPct = Number(((nextCurrentRoom / row.totalRoom) * 100).toFixed(1));
      }
    }

    const wsBuyVol = tick.fBuyVol ?? 0;
    const wsSellVol = tick.fSellVol ?? 0;
    const wsBuyValBil = tick.fBuyValBil ?? 0;
    const wsSellValBil = tick.fSellValBil ?? 0;

    if (wsBuyVol > nextBuyVol || wsSellVol > nextSellVol) {
      nextBuyVol = Math.max(nextBuyVol, wsBuyVol);
      nextSellVol = Math.max(nextSellVol, wsSellVol);
      nextBuyValBil = Number(Math.max(nextBuyValBil, wsBuyValBil).toFixed(2));
      nextSellValBil = Number(Math.max(nextSellValBil, wsSellValBil).toFixed(2));
    }

    const nextNetVol = nextBuyVol - nextSellVol;
    const nextNetValBil = Number((nextBuyValBil - nextSellValBil).toFixed(2));

    const flowDiff =
      nextBuyVol !== row.buyVol ||
      nextSellVol !== row.sellVol ||
      Math.abs(nextBuyValBil - row.buyValBil) >= 1e-6 ||
      Math.abs(nextSellValBil - row.sellValBil) >= 1e-6;
    const pxDiff =
      Math.abs(row.price - nextPrice) >= 1e-6 ||
      Math.abs(row.pct - nextPct) >= 1e-6 ||
      nextCurrentRoom !== row.currentRoom;

    if (!flowDiff && !pxDiff) return row;
    changed = true;
    if (flowDiff) foreignFlowChanged = true;
    if (tick.time) latestTime = tick.time;

    return {
      ...row,
      price: nextPrice,
      pct: nextPct,
      buyVol: nextBuyVol,
      sellVol: nextSellVol,
      netVol: nextNetVol,
      buyValBil: nextBuyValBil,
      sellValBil: nextSellValBil,
      netValBil: nextNetValBil,
      currentRoom: nextCurrentRoom,
      roomPct: nextRoomPct,
    };
  });

  if (!changed) return foreignResp;

  let nextTopBuy = foreignResp.topBuy;
  let nextTopSell = foreignResp.topSell;
  let nextSectors = foreignResp.sectors;
  let nextSummary = foreignResp.summary;

  if (foreignFlowChanged) {
    nextTopBuy = nextStocks
      .filter((s: any) => s.netValBil > 0)
      .sort((a: any, b: any) => b.netValBil - a.netValBil)
      .slice(0, 10);
    nextTopSell = nextStocks
      .filter((s: any) => s.netValBil < 0)
      .sort((a: any, b: any) => a.netValBil - b.netValBil)
      .slice(0, 10);

    const sectorAgg = new Map<string, any>();
    for (const s of nextStocks) {
      const g = sectorAgg.get(s.industry) || {
        industry: s.industry,
        buyValBil: 0,
        sellValBil: 0,
        netValBil: 0,
        buyVol: 0,
        sellVol: 0,
        netVol: 0,
        stockCount: 0,
        topSymbol: s.symbol,
        topAbsNet: -1,
      };
      g.buyValBil += s.buyValBil;
      g.sellValBil += s.sellValBil;
      g.netValBil += s.netValBil;
      g.buyVol += s.buyVol;
      g.sellVol += s.sellVol;
      g.netVol += s.netVol;
      g.stockCount += 1;
      if (Math.abs(s.netValBil) > g.topAbsNet) {
        g.topAbsNet = Math.abs(s.netValBil);
        g.topSymbol = s.symbol;
      }
      sectorAgg.set(s.industry, g);
    }

    nextSectors = [...sectorAgg.values()]
      .map((g) => ({
        industry: g.industry,
        buyValBil: Number(g.buyValBil.toFixed(2)),
        sellValBil: Number(g.sellValBil.toFixed(2)),
        netValBil: Number(g.netValBil.toFixed(2)),
        buyVol: g.buyVol,
        sellVol: g.sellVol,
        netVol: g.netVol,
        stockCount: g.stockCount,
        topSymbol: g.topSymbol,
      }))
      .sort((a, b) => b.netValBil - a.netValBil);

    if (foreignResp.summary) {
      nextSummary = {
        ...foreignResp.summary,
        buyStocksCount: nextStocks.filter((s: any) => s.netValBil > 0).length,
        sellStocksCount: nextStocks.filter((s: any) => s.netValBil < 0).length,
        activeStocksCount: nextStocks.length,
      };
    }
  }

  return {
    ...foreignResp,
    isLiveWs: hasSsiWs || foreignResp.isLiveWs,
    source:
      hasSsiWs && foreignResp.source && !String(foreignResp.source).includes('SSI WS')
        ? `${foreignResp.source} + SSI WS`
        : foreignResp.source,
    syncTime: latestTime,
    summary: nextSummary,
    sectors: nextSectors,
    topBuy: nextTopBuy,
    topSell: nextTopSell,
    stocks: nextStocks,
  };
}

/**
 * Patches VNINDEX per-stock index impact (contributionScore) in-place from live SSI WS ticks
 * using the exact HOSE divisor formula: impact = (last * 1000 * outstandingShares - prevCmv) / bmv.
 */
export function patchVnIndexImpactWithTicks(
  impactResp: any,
  ticks: Record<string, LiveTickDto>
): any {
  if (!impactResp || !Array.isArray(impactResp.stocks) || !impactResp.stocks.length) {
    return impactResp;
  }

  let changed = false;
  let hasSsiWs = false;
  let latestTime = impactResp.syncTime || '';

  const nextStocks = impactResp.stocks.map((s: any) => {
    const tick = ticks[s.symbol];
    if (!tick || !Number.isFinite(tick.last) || tick.last <= 0) return s;

    if (tick.liveSource === 'SSI_WS') hasSsiWs = true;

    const nextPrice = Number(tick.last.toFixed(2));
    const prevPrice = s.prevPrice > 0 ? s.prevPrice : tick.ref || nextPrice;
    const prevCmv =
      s.prevCmv > 0
        ? s.prevCmv
        : prevPrice > 0 && s.outstandingShares > 0
        ? prevPrice * 1000 * s.outstandingShares
        : 0;

    const nextImpact =
      s.bmv > 0 && s.outstandingShares > 0
        ? Number(((tick.last * 1000 * s.outstandingShares - prevCmv) / s.bmv).toFixed(4))
        : s.impact;

    const nextDelta = Number((nextPrice - prevPrice).toFixed(2));
    const nextPct =
      prevPrice > 0 ? Number((((nextPrice - prevPrice) / prevPrice) * 100).toFixed(2)) : s.pct;
    const nextValBil =
      tick.value_bil && tick.value_bil > 0
        ? Number(tick.value_bil.toFixed(2))
        : tick.volume > 0
        ? Number(((tick.last * tick.volume) / 1e6).toFixed(2))
        : s.valueBil;

    if (
      Math.abs((s.price ?? 0) - nextPrice) < 1e-6 &&
      Math.abs((s.impact ?? 0) - nextImpact) < 1e-6 &&
      Math.abs((s.valueBil ?? 0) - (nextValBil ?? 0)) < 1e-4
    ) {
      return s;
    }

    changed = true;
    if (tick.time && tick.time > latestTime) latestTime = tick.time;

    return {
      ...s,
      price: nextPrice,
      delta: nextDelta,
      pct: nextPct,
      impact: nextImpact,
      valueBil: nextValBil,
    };
  });

  if (!changed) return impactResp;

  let positiveImpact = 0;
  let negativeImpact = 0;
  let positiveCount = 0;
  let negativeCount = 0;
  let flatCount = 0;

  for (const s of nextStocks) {
    if (s.impact > 0.0005) {
      positiveImpact += s.impact;
      positiveCount++;
    } else if (s.impact < -0.0005) {
      negativeImpact += s.impact;
      negativeCount++;
    } else {
      flatCount++;
    }
  }

  const sortedStocks = [...nextStocks].sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
  const topPositive = sortedStocks
    .filter((s) => s.impact > 0)
    .sort((a, b) => b.impact - a.impact)
    .slice(0, 15);
  const topNegative = sortedStocks
    .filter((s) => s.impact < 0)
    .sort((a, b) => a.impact - b.impact)
    .slice(0, 15);

  return {
    ...impactResp,
    isLiveWs: hasSsiWs || impactResp.isLiveWs,
    source:
      hasSsiWs && impactResp.source && !String(impactResp.source).includes('SSI WS')
        ? `${impactResp.source} + SSI WS`
        : impactResp.source,
    syncTime: latestTime,
    summary: {
      netImpact: Number((positiveImpact + negativeImpact).toFixed(2)),
      positiveImpact: Number(positiveImpact.toFixed(2)),
      negativeImpact: Number(negativeImpact.toFixed(2)),
      positiveCount,
      negativeCount,
      flatCount,
    },
    topPositive,
    topNegative,
    stocks: sortedStocks,
  };
}

function sameBookLevels(
  a?: OrderBookLevelDto[],
  b?: OrderBookLevelDto[]
): boolean {
  const al = a || [];
  const bl = b || [];
  if (al.length !== bl.length) return false;
  for (let i = 0; i < al.length; i++) {
    if (Math.abs(al[i].price - bl[i].price) >= 1e-6 || al[i].vol !== bl[i].vol) {
      return false;
    }
  }
  return true;
}

/**
 * Patches the Intraday workspace state instantaneously on EVERY real matched tick:
 * - Prepends a real tick-by-tick trade row (`HH:MM:SS`, price, delta, pct, vol, aggressive side M/B)
 * - Updates Buy/Sell active volumes and Volume-by-Price profile
 * - Updates the 3-step Bid/Ask orderbook & live quote snapshot
 * - Updates the OHLC candlestick bar in-place
 */
export function patchIntradayWithLiveTick(
  prev: any,
  tick: LiveTickDto | undefined,
  tfMinutes = 1
): any {
  if (!prev || prev.empty || !tick || !Number.isFinite(tick.last) || tick.last <= 0) {
    return prev;
  }
  if (prev.symbol && tick.symbol && prev.symbol !== tick.symbol) {
    return prev;
  }

  const nextBars = Array.isArray(prev.bars) && prev.bars.length
    ? patchOhlcBarsWithTick(prev.bars, tick, {
        isIntraday: true,
        tfMinutes: Math.max(1, tfMinutes),
        fallbackToDaily: Boolean(prev.fallbackToDaily),
      })
    : prev.bars;

  const prevQuote = prev.quote || null;
  const refPx = tick.ref && tick.ref > 0 ? tick.ref : prevQuote?.ref ?? null;
  const nextLast = Number(tick.last.toFixed(2));
  const nextDelta =
    refPx && refPx > 0 ? Number((nextLast - refPx).toFixed(2)) : Number((tick.delta ?? 0).toFixed(2));
  const nextPct =
    refPx && refPx > 0
      ? Number((((nextLast - refPx) / refPx) * 100).toFixed(2))
      : Number((tick.pct ?? 0).toFixed(2));
  const prevVol = prevQuote?.volume || 0;
  const nextVol = Math.max(prevVol, Math.round(tick.volume || 0));
  const nextBids = tick.bids?.length ? tick.bids : prevQuote?.bids || [];
  const nextAsks = tick.asks?.length ? tick.asks : prevQuote?.asks || [];
  const nextHigh = Math.max(prevQuote?.high || 0, tick.high || 0, nextLast) || null;
  const nextLowCandidate = Math.min(
    prevQuote?.low && prevQuote.low > 0 ? prevQuote.low : Number.POSITIVE_INFINITY,
    tick.low && tick.low > 0 ? tick.low : Number.POSITIVE_INFINITY,
    nextLast
  );
  const nextLow = Number.isFinite(nextLowCandidate) ? nextLowCandidate : null;
  const nextAvg = tick.avg && tick.avg > 0 ? Number(tick.avg.toFixed(2)) : prevQuote?.avg ?? null;
  const nextCeil = tick.ceil && tick.ceil > 0 ? Number(tick.ceil.toFixed(2)) : prevQuote?.ceil ?? null;
  const nextFloor =
    tick.floor && tick.floor > 0 ? Number(tick.floor.toFixed(2)) : prevQuote?.floor ?? null;
  const nextOpen = tick.open && tick.open > 0 ? Number(tick.open.toFixed(2)) : prevQuote?.open ?? null;
  const nextFBuy = Math.max(prevQuote?.fBuyVol || 0, Math.round(tick.fBuyVol || 0));
  const nextFSell = Math.max(prevQuote?.fSellVol || 0, Math.round(tick.fSellVol || 0));
  const nextFRoom = tick.fCurrentRoom ?? prevQuote?.fRoom ?? null;
  const nextValBil =
    tick.value_bil && tick.value_bil > 0
      ? Number(tick.value_bil.toFixed(3))
      : prevQuote?.valueBil ?? null;

  const quoteChanged =
    !prevQuote ||
    Math.abs((prevQuote.last ?? 0) - nextLast) >= 1e-6 ||
    prevVol !== nextVol ||
    prevQuote.fBuyVol !== nextFBuy ||
    prevQuote.fSellVol !== nextFSell ||
    !sameBookLevels(prevQuote.bids, nextBids) ||
    !sameBookLevels(prevQuote.asks, nextAsks);

  const nextQuote = quoteChanged
    ? {
        symbol: prev.symbol || tick.symbol,
        last: nextLast,
        ref: refPx,
        ceil: nextCeil,
        floor: nextFloor,
        open: nextOpen,
        high: nextHigh,
        low: nextLow,
        avg: nextAvg,
        delta: nextDelta,
        pct: nextPct,
        volume: nextVol,
        valueBil: nextValBil,
        fBuyVol: nextFBuy,
        fSellVol: nextFSell,
        fRoom: nextFRoom,
        bids: nextBids,
        asks: nextAsks,
        source: tick.liveSource === 'SSI_WS' ? 'SSI WS' : prevQuote?.source || 'Live',
      }
    : prevQuote;

  // Real-time tick-by-tick trade append
  const prevTrades: any[] = Array.isArray(prev.trades) ? prev.trades : [];
  const head = prevTrades[0];
  let tradeVol = 0;
  if (tick.lastVol && tick.lastVol > 0) {
    tradeVol = Math.round(tick.lastVol);
  } else if (nextVol > prevVol) {
    tradeVol = nextVol - prevVol;
  }

  const isDuplicateTrade =
    head &&
    head.time === tick.time &&
    Math.abs(head.price - nextLast) < 1e-6 &&
    head.vol === tradeVol &&
    head.cumVol === nextVol;

  const canAppendTrade =
    tick.liveSource === 'SSI_WS' &&
    tradeVol > 0 &&
    !isDuplicateTrade &&
    (!head || nextVol > (head.cumVol || 0) || tick.time > (head.time || ''));

  let nextTrades = prevTrades;
  let nextTotalTradeCount = prev.totalTradeCount || prevTrades.length;
  let nextBuyActiveVol = prev.buyActiveVol || 0;
  let nextSellActiveVol = prev.sellActiveVol || 0;
  let nextNeutralVol = prev.neutralVol || 0;
  let nextPriceLevels: any[] = Array.isArray(prev.priceLevels) ? prev.priceLevels : [];

  if (canAppendTrade) {
    let side: 'B' | 'S' | 'M' = tick.side || 'M';
    if (side === 'M') {
      const topAsk = nextAsks[0]?.price;
      const topBid = nextBids[0]?.price;
      if (topAsk && nextLast >= topAsk - 1e-6) side = 'B';
      else if (topBid && nextLast <= topBid + 1e-6) side = 'S';
    }

    const newTrade = {
      id: `ws_${tick.time}_${nextVol}_${nextLast}`,
      time: tick.time || '',
      price: nextLast,
      delta: nextDelta,
      pct: nextPct,
      vol: tradeVol,
      cumVol: nextVol,
      side,
      source: 'SSI_WS',
    };
    nextTrades = [newTrade, ...prevTrades].slice(0, 350);
    nextTotalTradeCount += 1;
    if (side === 'B') nextBuyActiveVol += tradeVol;
    else if (side === 'S') nextSellActiveVol += tradeVol;
    else nextNeutralVol += tradeVol;

    const lvlMap = new Map<number, any>();
    for (const lvl of nextPriceLevels) {
      lvlMap.set(lvl.price, { ...lvl });
    }
    const existing = lvlMap.get(nextLast) || {
      price: nextLast,
      totalVol: 0,
      buyVol: 0,
      sellVol: 0,
      neutralVol: 0,
    };
    existing.totalVol += tradeVol;
    if (side === 'B') existing.buyVol += tradeVol;
    else if (side === 'S') existing.sellVol += tradeVol;
    else existing.neutralVol += tradeVol;
    lvlMap.set(nextLast, existing);
    nextPriceLevels = [...lvlMap.values()].sort((a, b) => b.price - a.price);
  }

  const isWsTick = tick.liveSource === 'SSI_WS';
  if (
    nextBars === prev.bars &&
    !quoteChanged &&
    !canAppendTrade &&
    (!isWsTick || prev.liveWsActive)
  ) {
    return prev;
  }

  const lastBar = Array.isArray(nextBars) && nextBars.length ? nextBars[nextBars.length - 1] : null;
  const nextSource =
    isWsTick && prev.source && !String(prev.source).includes('SSI WS')
      ? `${prev.source} + SSI WS`
      : prev.source;
  const nextTapeSource =
    isWsTick && prev.tapeSource && !String(prev.tapeSource).includes('SSI WS')
      ? `${prev.tapeSource} + SSI WS`
      : prev.tapeSource;

  return {
    ...prev,
    bars: nextBars,
    quote: nextQuote,
    trades: nextTrades,
    totalTradeCount: nextTotalTradeCount,
    buyActiveVol: nextBuyActiveVol,
    sellActiveVol: nextSellActiveVol,
    neutralVol: nextNeutralVol,
    priceLevels: nextPriceLevels,
    resolvedDate: lastBar?.date || prev.resolvedDate,
    source: nextSource,
    tapeSource: nextTapeSource,
    liveWsActive: isWsTick || prev.liveWsActive,
    liveTime: tick.time || prev.liveTime,
  };
}

/**
 * Patches the Derivatives Overview contract board in-place from live SSI WS ticks
 * for both futures contracts (41I1GC000, etc.) and underlyings (VN30, VN100),
 * dynamically recomputing live Basis (`contract.close - underlying.close`).
 */
export function patchDerivativesOverviewWithTicks(
  overview: any,
  ticks: Record<string, LiveTickDto>
): any {
  if (!overview || !Array.isArray(overview.contracts) || !overview.contracts.length) {
    return overview;
  }

  let changed = false;
  let hasSsiWs = Boolean(overview.liveWsActive);
  let latestTime = overview.liveTime || '';

  const nextUnderlyings = {
    VN30: overview.underlyings?.VN30 ? { ...overview.underlyings.VN30 } : null,
    VN100: overview.underlyings?.VN100 ? { ...overview.underlyings.VN100 } : null,
  };

  for (const key of ['VN30', 'VN100'] as const) {
    const ut = ticks[key];
    const cur = nextUnderlyings[key];
    if (ut && Number.isFinite(ut.last) && ut.last > 0 && cur) {
      if (ut.liveSource === 'SSI_WS') hasSsiWs = true;
      const nextClose = Number(ut.last.toFixed(2));
      const nextDelta = Number(ut.delta.toFixed(2));
      const nextPct = Number(ut.pct.toFixed(2));
      if (Math.abs(cur.close - nextClose) >= 1e-6 || Math.abs(cur.delta - nextDelta) >= 1e-6) {
        changed = true;
        if (ut.time && ut.time > latestTime) latestTime = ut.time;
        nextUnderlyings[key] = {
          ...cur,
          close: nextClose,
          delta: nextDelta,
          pct: nextPct,
        };
      }
    }
  }

  const nextContracts = overview.contracts.map((c: any) => {
    const tick = ticks[c.code];
    const uPx =
      c.underlyingSymbol === 'VN30'
        ? nextUnderlyings.VN30?.close ?? c.underlyingPrice
        : c.underlyingSymbol === 'VN100'
        ? nextUnderlyings.VN100?.close ?? c.underlyingPrice
        : c.underlyingPrice;

    const hasValidTick = tick && Number.isFinite(tick.last) && tick.last > 0;
    if (hasValidTick && tick.liveSource === 'SSI_WS') hasSsiWs = true;

    const nextClose = hasValidTick ? Number(tick.last.toFixed(2)) : c.close;
    const nextRef =
      hasValidTick && tick.ref && tick.ref > 0 ? Number(tick.ref.toFixed(2)) : c.ref;
    const nextDelta = hasValidTick
      ? nextRef > 0
        ? Number((nextClose - nextRef).toFixed(2))
        : Number(tick.delta.toFixed(2))
      : c.delta;
    const nextPct = hasValidTick
      ? nextRef > 0
        ? Number(((nextDelta / nextRef) * 100).toFixed(2))
        : Number(tick.pct.toFixed(2))
      : c.pct;
    const nextVol = hasValidTick ? Math.max(c.volume || 0, Math.round(tick.volume || 0)) : c.volume;
    const nextHigh = hasValidTick ? Math.max(c.high || 0, tick.high || 0, nextClose) : c.high;
    const nextLow = hasValidTick
      ? Math.min(
          c.low > 0 ? c.low : Number.POSITIVE_INFINITY,
          tick.low && tick.low > 0 ? tick.low : Number.POSITIVE_INFINITY,
          nextClose
        )
      : c.low;
    const nextBids = hasValidTick && tick.bids?.length ? tick.bids : c.bids || [];
    const nextAsks = hasValidTick && tick.asks?.length ? tick.asks : c.asks || [];
    const nextBasis =
      uPx !== null && nextClose > 0 ? Number((nextClose - uPx).toFixed(2)) : c.basis;
    const nextBasisPct =
      nextBasis !== null && uPx && uPx > 0
        ? Number(((nextBasis / uPx) * 100).toFixed(2))
        : c.basisPct;

    const rowChanged =
      Math.abs((c.close ?? 0) - nextClose) >= 1e-6 ||
      (c.volume ?? 0) !== nextVol ||
      (c.basis ?? null) !== nextBasis ||
      (c.underlyingPrice ?? null) !== uPx ||
      !sameBookLevels(c.bids, nextBids) ||
      !sameBookLevels(c.asks, nextAsks);

    if (!rowChanged) return c;
    changed = true;
    if (hasValidTick && tick.time && tick.time > latestTime) latestTime = tick.time;

    return {
      ...c,
      close: nextClose,
      ref: nextRef,
      open: hasValidTick && tick.open && tick.open > 0 ? Number(tick.open.toFixed(2)) : c.open,
      high: nextHigh,
      low: Number.isFinite(nextLow) ? nextLow : c.low,
      delta: nextDelta,
      pct: nextPct,
      volume: nextVol,
      underlyingPrice: uPx,
      basis: nextBasis,
      basisPct: nextBasisPct,
      ceil: hasValidTick && tick.ceil ? tick.ceil : c.ceil ?? null,
      floor: hasValidTick && tick.floor ? tick.floor : c.floor ?? null,
      avg: hasValidTick && tick.avg ? tick.avg : c.avg ?? null,
      bids: nextBids,
      asks: nextAsks,
      liveWsActive: hasValidTick && tick.liveSource === 'SSI_WS' ? true : c.liveWsActive,
      liveTime: hasValidTick && tick.time ? tick.time : c.liveTime,
    };
  });

  if (!changed) return overview;

  return {
    ...overview,
    liveWsActive: hasSsiWs,
    liveTime: latestTime || overview.liveTime,
    source:
      hasSsiWs && overview.source && !String(overview.source).includes('SSI WS')
        ? `${overview.source} + SSI WS`
        : overview.source,
    underlyings: nextUnderlyings,
    contracts: nextContracts,
    totals: {
      ...(overview.totals || {}),
      totalVolume: nextContracts.reduce((s: number, c: any) => s + (c.volume || 0), 0),
    },
  };
}

/**
 * Patches the selected Derivative contract chart, live orderbook, and tick-by-tick trade tape.
 */
export function patchDerivativeContractWithTick(
  prev: any,
  tick: LiveTickDto | undefined
): any {
  if (!prev || !tick || !Number.isFinite(tick.last) || tick.last <= 0) return prev;
  if (prev.code && tick.symbol && prev.code !== tick.symbol) return prev;

  const isDaily = Boolean(prev.isDaily);
  const tfMinutes = isDaily ? 1440 : Math.max(1, Number(prev.tf) || 5);
  const nextBars = Array.isArray(prev.bars) && prev.bars.length
    ? patchOhlcBarsWithTick(prev.bars, tick, {
        isIntraday: !isDaily,
        tfMinutes,
        activeMas: isDaily ? [10, 20, 50] : undefined,
        showMaVol: isDaily,
      })
    : prev.bars;

  const prevQ = prev.liveQuote || null;
  const nextLast = Number(tick.last.toFixed(2));
  const refPx = tick.ref && tick.ref > 0 ? tick.ref : prevQ?.ref ?? null;
  const nextDelta =
    refPx && refPx > 0 ? Number((nextLast - refPx).toFixed(2)) : Number((tick.delta ?? 0).toFixed(2));
  const nextPct =
    refPx && refPx > 0
      ? Number((((nextLast - refPx) / refPx) * 100).toFixed(2))
      : Number((tick.pct ?? 0).toFixed(2));
  const prevVol = prevQ?.volume || 0;
  const nextVol = Math.max(prevVol, Math.round(tick.volume || 0));
  const nextBids = tick.bids?.length ? tick.bids : prevQ?.bids || [];
  const nextAsks = tick.asks?.length ? tick.asks : prevQ?.asks || [];

  const quoteChanged =
    !prevQ ||
    Math.abs((prevQ.last ?? 0) - nextLast) >= 1e-6 ||
    prevVol !== nextVol ||
    !sameBookLevels(prevQ.bids, nextBids) ||
    !sameBookLevels(prevQ.asks, nextAsks);

  const nextLiveQuote = quoteChanged
    ? {
        last: nextLast,
        ref: refPx,
        ceil: tick.ceil ?? prevQ?.ceil ?? null,
        floor: tick.floor ?? prevQ?.floor ?? null,
        open: tick.open ?? prevQ?.open ?? null,
        high: Math.max(prevQ?.high || 0, tick.high || 0, nextLast) || null,
        low:
          Math.min(
            prevQ?.low && prevQ.low > 0 ? prevQ.low : Number.POSITIVE_INFINITY,
            tick.low && tick.low > 0 ? tick.low : Number.POSITIVE_INFINITY,
            nextLast
          ) || null,
        avg: tick.avg ?? prevQ?.avg ?? null,
        delta: nextDelta,
        pct: nextPct,
        volume: nextVol,
        bids: nextBids,
        asks: nextAsks,
        time: tick.time || prevQ?.time || null,
      }
    : prevQ;

  const prevTrades: any[] = Array.isArray(prev.trades) ? prev.trades : [];
  const head = prevTrades[0];
  let tradeVol = 0;
  if (tick.lastVol && tick.lastVol > 0) tradeVol = Math.round(tick.lastVol);
  else if (nextVol > prevVol) tradeVol = nextVol - prevVol;

  const isDup =
    head &&
    head.time === tick.time &&
    Math.abs(head.price - nextLast) < 1e-6 &&
    head.vol === tradeVol &&
    head.cumVol === nextVol;

  const canAppend =
    tick.liveSource === 'SSI_WS' &&
    tradeVol > 0 &&
    !isDup &&
    (!head || nextVol > (head.cumVol || 0) || tick.time > (head.time || ''));

  let nextTrades = prevTrades;
  if (canAppend) {
    let side: 'B' | 'S' | 'M' = tick.side || 'M';
    if (side === 'M') {
      const topAsk = nextAsks[0]?.price;
      const topBid = nextBids[0]?.price;
      if (topAsk && nextLast >= topAsk - 1e-6) side = 'B';
      else if (topBid && nextLast <= topBid + 1e-6) side = 'S';
    }
    nextTrades = [
      {
        id: `ws_${tick.time}_${nextVol}_${nextLast}`,
        time: tick.time || '',
        price: nextLast,
        delta: nextDelta,
        pct: nextPct,
        vol: tradeVol,
        cumVol: nextVol,
        side,
        source: 'SSI_WS',
      },
      ...prevTrades,
    ].slice(0, 250);
  }

  const isWsTick = tick.liveSource === 'SSI_WS';
  if (nextBars === prev.bars && !quoteChanged && !canAppend && (!isWsTick || prev.liveWsActive)) {
    return prev;
  }

  return {
    ...prev,
    bars: nextBars,
    liveQuote: nextLiveQuote,
    trades: nextTrades,
    liveWsActive: isWsTick || prev.liveWsActive,
    liveTime: tick.time || prev.liveTime,
    source:
      isWsTick && prev.source && !String(prev.source).includes('SSI WS')
        ? `${prev.source} + SSI WS`
        : prev.source,
  };
}


