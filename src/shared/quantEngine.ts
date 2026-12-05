import { HARDCODED_HOSE_INDUSTRIES_MAPPING, isPennyStock } from './constants.ts';
import { addDaysToDateStr, formatDdMmYyyy, type OhlcvBar } from './types.ts';

// Helper O(N) TypedArray rolling calculations
export function rollingMeanF64(
  values: ArrayLike<number>,
  window: number,
  minPeriods = window,
  out?: Float64Array
): Float64Array {
  const n = values.length;
  const res = out ?? new Float64Array(n);
  res.fill(Number.NaN);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (Number.isFinite(v)) {
      sum += v;
      count++;
    }
    if (i >= window) {
      const old = values[i - window];
      if (Number.isFinite(old)) {
        sum -= old;
        count--;
      }
    }
    if (count >= minPeriods) {
      res[i] = sum / count;
    }
  }
  return res;
}

export function rollingMaxF64(
  values: ArrayLike<number>,
  window: number,
  minPeriods = window,
  out?: Float64Array
): Float64Array {
  const n = values.length;
  const res = out ?? new Float64Array(n);
  res.fill(Number.NaN);
  if (n === 0 || window <= 0) return res;

  const dq = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let validCount = 0;

  for (let i = 0; i < n; i++) {
    if (i >= window && Number.isFinite(values[i - window])) {
      validCount--;
    }
    const v = values[i];
    if (Number.isFinite(v)) {
      validCount++;
      while (tail > head && values[dq[tail - 1]] <= v) {
        tail--;
      }
      dq[tail++] = i;
    }
    const minIdx = i - window;
    while (tail > head && dq[head] <= minIdx) {
      head++;
    }
    if (validCount >= minPeriods && tail > head) {
      res[i] = values[dq[head]];
    }
  }
  return res;
}

export function rollingMinF64(
  values: ArrayLike<number>,
  window: number,
  minPeriods = window,
  out?: Float64Array
): Float64Array {
  const n = values.length;
  const res = out ?? new Float64Array(n);
  res.fill(Number.NaN);
  if (n === 0 || window <= 0) return res;

  const dq = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let validCount = 0;

  for (let i = 0; i < n; i++) {
    if (i >= window && Number.isFinite(values[i - window])) {
      validCount--;
    }
    const v = values[i];
    if (Number.isFinite(v)) {
      validCount++;
      while (tail > head && values[dq[tail - 1]] >= v) {
        tail--;
      }
      dq[tail++] = i;
    }
    const minIdx = i - window;
    while (tail > head && dq[head] <= minIdx) {
      head++;
    }
    if (validCount >= minPeriods && tail > head) {
      res[i] = values[dq[head]];
    }
  }
  return res;
}

export function rollingMean(values: number[], window: number, minPeriods = window): (number | null)[] {
  const f64 = rollingMeanF64(values, window, minPeriods);
  const n = f64.length;
  const out: (number | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const v = f64[i];
    out[i] = Number.isNaN(v) ? null : v;
  }
  return out;
}

export function rollingMax(values: number[], window: number, minPeriods = window): (number | null)[] {
  const f64 = rollingMaxF64(values, window, minPeriods);
  const n = f64.length;
  const out: (number | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const v = f64[i];
    out[i] = Number.isNaN(v) ? null : v;
  }
  return out;
}

export function rollingMin(values: number[], window: number, minPeriods = window): (number | null)[] {
  const f64 = rollingMinF64(values, window, minPeriods);
  const n = f64.length;
  const out: (number | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const v = f64[i];
    out[i] = Number.isNaN(v) ? null : v;
  }
  return out;
}

// ==============================================================================
// 1. VCP PATTERN & MINERVINI STAGE EVALUATION
// ==============================================================================
export interface VcpResult {
  is_vcp: boolean;
  buy_point: number;
  ranges: number[];
  pct_from_pivot: number;
  status: string;
  num_contractions: number;
}

export function detectVcpFromArrays(
  highs: ArrayLike<number>,
  lows: ArrayLike<number>,
  closes: ArrayLike<number>,
  startIdx: number,
  endIdx: number
): VcpResult | null {
  const len = endIdx - startIdx + 1;
  if (len < 35) return null;

  const reversalPct = 0.03;
  const swingKind = new Uint8Array(len + 1);
  const swingVal = new Float64Array(len + 1);
  let sLen = 0;

  let currentMode = 1;
  let extremeVal = highs[startIdx];

  for (let i = startIdx + 1; i <= endIdx; i++) {
    const hi = highs[i];
    const lo = lows[i];
    if (currentMode === 1) {
      if (hi >= extremeVal) {
        extremeVal = hi;
      } else if (extremeVal > 0 && (extremeVal - lo) / extremeVal >= reversalPct) {
        swingKind[sLen] = 1;
        swingVal[sLen] = extremeVal;
        sLen++;
        currentMode = 0;
        extremeVal = lo;
      }
    } else {
      if (lo <= extremeVal) {
        extremeVal = lo;
      } else if (extremeVal > 0 && (hi - extremeVal) / extremeVal >= reversalPct) {
        swingKind[sLen] = 0;
        swingVal[sLen] = extremeVal;
        sLen++;
        currentMode = 1;
        extremeVal = hi;
      }
    }
  }
  swingKind[sLen] = currentMode;
  swingVal[sLen] = extremeVal;
  sLen++;

  const cleanKind = new Uint8Array(sLen);
  const cleanVal = new Float64Array(sLen);
  let cLen = 0;
  for (let i = 0; i < sLen; i++) {
    const k = swingKind[i];
    const v = swingVal[i];
    if (cLen === 0) {
      cleanKind[0] = k;
      cleanVal[0] = v;
      cLen = 1;
    } else if (cleanKind[cLen - 1] === k) {
      if (k === 1 && v > cleanVal[cLen - 1]) cleanVal[cLen - 1] = v;
      else if (k === 0 && v < cleanVal[cLen - 1]) cleanVal[cLen - 1] = v;
    } else {
      cleanKind[cLen] = k;
      cleanVal[cLen] = v;
      cLen++;
    }
  }

  const peakVals = new Float64Array(cLen);
  const valleyVals = new Float64Array(cLen);
  const depths = new Float64Array(cLen);
  let nContr = 0;
  for (let i = 0; i < cLen - 1; i++) {
    if (cleanKind[i] === 1 && cleanKind[i + 1] === 0) {
      const pVal = cleanVal[i];
      const vVal = cleanVal[i + 1];
      if (pVal > 0) {
        peakVals[nContr] = pVal;
        valleyVals[nContr] = vVal;
        depths[nContr] = ((pVal - vVal) / pVal) * 100;
        nContr++;
      }
    }
  }

  if (nContr < 2) return null;

  for (let numC = 4; numC >= 2; numC--) {
    if (nContr >= numC) {
      const base = nContr - numC;
      let isContracting = true;
      for (let i = 0; i < numC - 1; i++) {
        if (!(depths[base + i] > depths[base + i + 1])) {
          isContracting = false;
          break;
        }
      }
      if (!isContracting) continue;

      let higherLows = true;
      for (let i = 0; i < numC - 1; i++) {
        if (!(valleyVals[base + i] <= valleyVals[base + i + 1] * 1.015)) {
          higherLows = false;
          break;
        }
      }
      if (!higherLows) continue;

      if (depths[nContr - 1] <= 8.5) {
        const pivot = peakVals[nContr - 1];
        const currPrice = closes[endIdx];
        const pctFromPivot = pivot > 0 ? ((currPrice - pivot) / pivot) * 100 : 0;

        let status = '';
        if (pctFromPivot >= 0 && pctFromPivot <= 5.0) {
          status = 'Điểm Mua Chuẩn (<= 5%)';
        } else if (pctFromPivot > 5.0) {
          status = `Quá Điểm Mua (+${pctFromPivot.toFixed(1)}%)`;
        } else {
          status = `Chờ Pivot (${pctFromPivot.toFixed(1)}%)`;
        }

        const ranges: number[] = new Array(numC);
        for (let i = 0; i < numC; i++) {
          ranges[i] = Number(depths[base + i].toFixed(1));
        }

        return {
          is_vcp: true,
          buy_point: pivot,
          ranges,
          pct_from_pivot: pctFromPivot,
          status,
          num_contractions: numC,
        };
      }
    }
  }

  return null;
}

export function detectVcpPattern(
  bars: OhlcvBar[],
  currentDate: string,
  lookbackDays = 150
): VcpResult | null {
  const n = bars.length;
  if (n < 35) return null;
  const minDate = addDaysToDateStr(currentDate, -lookbackDays);

  let lo = 0;
  let hi = n - 1;
  let endIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].date <= currentDate) {
      endIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (endIdx < 34) return null;

  let startIdx = endIdx;
  while (startIdx > 0 && bars[startIdx - 1].date >= minDate) {
    startIdx--;
  }
  const len = endIdx - startIdx + 1;
  if (len < 35) return null;

  const highs = new Float64Array(len);
  const lows = new Float64Array(len);
  const closes = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    const b = bars[startIdx + i];
    highs[i] = b.high;
    lows[i] = b.low;
    closes[i] = b.close;
  }
  return detectVcpFromArrays(highs, lows, closes, 0, len - 1);
}

export function evaluateStockPhase(tk: {
  close: number;
  ma50: number | null;
  ma200: number | null;
  ma200_20d: number | null;
  pctFromPeak: number;
  pctFromBottom: number;
}): { title: string; color: string; desc: string } {
  const { close, ma50, ma200, ma200_20d, pctFromPeak, pctFromBottom } = tk;
  const ma200Slope =
    ma200 !== null && ma200_20d !== null && ma200_20d > 0
      ? ((ma200 - ma200_20d) / ma200_20d) * 100
      : 0;

  if (ma50 === null || ma200 === null) {
    return {
      title: 'CHƯA ĐỦ DỮ LIỆU MA200',
      color: '#64748b',
      desc: 'Cổ phiếu chưa có đủ lịch sử 200 phiên để phân loại chu kỳ.',
    };
  }

  if (close > ma50 && ma50 > ma200 && close > ma200 && ma200Slope >= 0) {
    if (pctFromBottom >= 25 && pctFromPeak >= -25) {
      return {
        title: 'GIAI ĐOẠN 2 (TĂNG TỐC - UPTREND MẠNH)',
        color: '#059669',
        desc: 'Đạt chuẩn Stage 2 Minervini: Cấu trúc xu hướng hoàn hảo, MA dốc lên, sát đỉnh 52 tuần. Ưu tiên MUA.',
      };
    }
    return {
      title: 'GIAI ĐOẠN 2 (ĐANG TRONG XU HƯỚNG TĂNG)',
      color: '#10b981',
      desc: 'Nằm trên MA50 & MA200 dốc lên. Cổ phiếu đang trong chu kỳ tăng giá.',
    };
  }

  if (close < ma200 && ma50 < ma200) {
    return {
      title: 'GIAI ĐOẠN 4 (SUY THOÁI - DOWNTREND)',
      color: '#dc2626',
      desc: 'Xu hướng giảm dài hạn (Stage 4). TUYỆT ĐỐI KHÔNG BẮT ĐÁY!',
    };
  }

  if (close < ma200 && close < ma50) {
    return {
      title: 'CHUYỂN GIAO SANG GIAI ĐOẠN 4',
      color: '#ea580c',
      desc: 'Giá xuyên thủng MA200 và MA50, cảnh báo rủi ro cao rơi vào chu kỳ giảm.',
    };
  }

  if (pctFromPeak >= -25 && (close < ma50 || Math.abs(ma200Slope) < 0.5)) {
    return {
      title: 'GIAI ĐOẠN 3 (PHÂN PHỐI - TẠO ĐỈNH)',
      color: '#d97706',
      desc: 'Biến động lỏng lẻo gần đỉnh, mất mốc MA50, MA200 phẳng ra. Ưu tiên chốt lời.',
    };
  }

  if (Math.abs(ma200Slope) <= 1.0 && Math.abs(close - ma200) / (ma200 > 0 ? ma200 : 1) <= 0.15) {
    return {
      title: 'GIAI ĐOẠN 1 (TÍCH LŨY - TẠO ĐÁY)',
      color: '#2563eb',
      desc: 'Giá dao động biên hẹp quanh MA200 đang phẳng. Đưa vào danh sách theo dõi.',
    };
  }

  if (close > ma200) {
    return {
      title: 'CHUYỂN GIAO (GIAI ĐOẠN 1 SANG 2)',
      color: '#7c3aed',
      desc: 'Giá bứt lên trên MA200, các đường trung bình ngắn hạn đang chuẩn bị Golden Cross.',
    };
  }

  return {
    title: 'GIAI ĐOẠN 4 (SUY THOÁI)',
    color: '#dc2626',
    desc: 'Xu hướng giảm chi phối, giá nằm dưới MA200.',
  };
}

// ==============================================================================
// 2. DISTRIBUTION DAYS (DD / STALL / CHURN) & FTD STATE MACHINE
// ==============================================================================
export interface DistributionResult {
  dd: number;
  stall: number;
  churn: number;
  riskScore: number;
  details: { date: string; type: 'DD' | 'STALL' | 'CHURN' }[];
}

export function computeDistributionDaysCore(
  bars: OhlcvBar[],
  opts?: {
    window?: number;
    cancelReboundPct?: number;
    nearHighLookback?: number;
    wDd?: number;
    wStall?: number;
    wChurn?: number;
    includeChurn?: boolean;
  }
): DistributionResult {
  const window = opts?.window ?? 25;
  const cancelReboundPct = opts?.cancelReboundPct ?? 5.0;
  const nearHighLookback = opts?.nearHighLookback ?? 25;
  const wDd = opts?.wDd ?? 1.0;
  const wStall = opts?.wStall ?? 0.7;
  const wChurn = opts?.wChurn ?? 0.5;
  const includeChurn = opts?.includeChurn ?? true;

  if (!bars || bars.length < 2) {
    return { dd: 0, stall: 0, churn: 0, riskScore: 0, details: [] };
  }

  const nAll = bars.length;
  const lookback = Math.max(window, nearHighLookback);
  const startIdx = Math.max(0, nAll - window);
  const sliceStart = Math.max(0, startIdx - Math.max(lookback, 10) - 1);
  const sliceLen = nAll - sliceStart;

  const closesSlice = new Float64Array(sliceLen);
  const volsSlice = new Float64Array(sliceLen);
  for (let k = 0; k < sliceLen; k++) {
    const b = bars[sliceStart + k];
    closesSlice[k] = b.close;
    volsSlice[k] = b.volume;
  }
  const rollMaxClose = rollingMaxF64(closesSlice, lookback, 1);
  const volMa10 = rollingMeanF64(volsSlice, 10, 2);

  const tailLen = nAll - startIdx;
  const futMaxArr = new Float64Array(tailLen);
  let runMax = -Infinity;
  for (let offset = tailLen - 1; offset >= 0; offset--) {
    const c = bars[startIdx + offset].close;
    if (c > runMax) runMax = c;
    futMaxArr[offset] = runMax;
  }

  const reboundMult =
    1 + (cancelReboundPct > 0 && cancelReboundPct < 1 ? cancelReboundPct : cancelReboundPct / 100);

  const details: { date: string; type: 'DD' | 'STALL' | 'CHURN' }[] = [];
  let dd = 0;
  let stall = 0;
  let churn = 0;

  for (let offset = 0; offset < tailLen; offset++) {
    const i = startIdx + offset;
    if (i === 0) continue;

    const b = bars[i];
    const prev = bars[i - 1];
    const pct = prev.close > 0 ? ((b.close - prev.close) / prev.close) * 100 : 0;
    const volUp = b.volume > prev.volume;
    const rng = b.high - b.low;
    const closePos = rng > 0 ? (b.close - b.low) / rng : Number.NaN;
    const localIdx = i - sliceStart;
    const rMaxVal = rollMaxClose[localIdx];
    const rMax = Number.isNaN(rMaxVal) ? b.close : rMaxVal;
    const pctBelowHigh = rMax > 0 ? ((rMax - b.close) / rMax) * 100 : 100;
    const vMa = volMa10[localIdx];
    const volSurge = !Number.isNaN(vMa) && b.volume >= vMa * 1.3;

    const isM = pct <= -0.2 && volUp;
    const isS = pct >= 0.0 && pct <= 0.4 && volUp && Number.isFinite(closePos) && closePos <= 0.5;
    const isC = pct >= -0.1 && pct <= 0.5 && volUp && volSurge && pctBelowHigh <= 2.0;

    if (!(isM || isS || (includeChurn && isC))) continue;
    if (futMaxArr[offset] >= b.close * reboundMult) continue;

    if (isM) {
      dd++;
      details.push({ date: b.date, type: 'DD' });
    } else if (isS) {
      stall++;
      details.push({ date: b.date, type: 'STALL' });
    } else if (includeChurn && isC) {
      churn++;
      details.push({ date: b.date, type: 'CHURN' });
    }
  }

  const riskScore = dd * wDd + stall * wStall + (includeChurn ? churn * wChurn : 0);
  return { dd, stall, churn, riskScore, details };
}

export function getTargetExposureFromRisk(
  riskScore: number,
  tLow = 3.0,
  tMed = 5.0,
  tHigh = 7.0,
  tCrit = 9.0
): number {
  if (riskScore < tLow) return 1.0;
  if (riskScore < tMed) return 0.7;
  if (riskScore < tHigh) return 0.5;
  if (riskScore < tCrit) return 0.3;
  return 0.0;
}

export interface FtdState {
  historical_peak: number;
  reference_peak: number;
  is_confirmed_uptrend: boolean;
  rally_attempt_count: number;
  rally_low: number;
  market_phase: string;
  actual_drawdown: number;
}

export function evaluateMarketFtdStep(
  state: FtdState,
  closeIdx: number,
  lowIdx: number,
  volIdx: number,
  prevClose: number,
  prevVol: number,
  volMa20: number,
  useFtd = true,
  ftdMode = 0
): FtdState {
  let histPeak = state.historical_peak;
  let refPeak = state.reference_peak;
  let isConfirmedUptrend = state.is_confirmed_uptrend;
  let rallyAttemptCount = state.rally_attempt_count;
  let rallyLow = state.rally_low;
  let marketPhase = state.market_phase;

  const pctChange = prevClose > 0 ? (closeIdx - prevClose) / prevClose : 0;

  if (closeIdx > histPeak) histPeak = closeIdx;
  if (closeIdx > refPeak) {
    refPeak = closeIdx;
    isConfirmedUptrend = true;
    rallyAttemptCount = 0;
  }

  const actualDrawdown = histPeak > 0 ? (closeIdx - histPeak) / histPeak : 0;
  const refDrawdown = refPeak > 0 ? (closeIdx - refPeak) / refPeak : 0;

  if (isConfirmedUptrend) {
    if ((rallyLow < Infinity && closeIdx < rallyLow) || refDrawdown <= -0.08) {
      isConfirmedUptrend = false;
      marketPhase = actualDrawdown > -0.15 ? 'Correction' : 'Bear Market';
      rallyAttemptCount = 0;
      rallyLow = lowIdx;
    } else if (refDrawdown > -0.05) {
      if (marketPhase !== 'Confirmed Uptrend (FTD)' || actualDrawdown >= -0.02) {
        marketPhase = 'Uptrend';
      }
    } else {
      marketPhase = 'Pullback';
    }
  } else {
    marketPhase = actualDrawdown > -0.15 ? 'Correction' : 'Bear Market';
    if (lowIdx < rallyLow) {
      rallyLow = lowIdx;
      rallyAttemptCount = 0;
    }

    if (rallyAttemptCount === 0) {
      if (closeIdx > prevClose) rallyAttemptCount = 1;
    } else {
      rallyAttemptCount += 1;
      if (useFtd && rallyAttemptCount >= 4 && pctChange >= 0.012) {
        const isAdvanced = ftdMode === 0;
        const volOk = isAdvanced ? volIdx > prevVol && volIdx > volMa20 : volIdx > prevVol;
        if (volOk) {
          isConfirmedUptrend = true;
          marketPhase = 'Confirmed Uptrend (FTD)';
          refPeak = closeIdx;
        }
      }
    }
  }

  return {
    historical_peak: histPeak,
    reference_peak: refPeak,
    is_confirmed_uptrend: isConfirmedUptrend,
    rally_attempt_count: rallyAttemptCount,
    rally_low: rallyLow,
    market_phase: marketPhase,
    actual_drawdown: actualDrawdown,
  };
}

// ==============================================================================
// 3. MINERVINI SCREENER & RS RATING
// ==============================================================================
function percentileRanks(values: (number | null)[]): number[] {
  const n = values.length;
  const vals = new Float64Array(n);
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    vals[i] = v !== null && Number.isFinite(v) ? v : -Infinity;
    order[i] = i;
  }
  order.sort((a, b) => vals[a] - vals[b]);

  const ranks = new Array<number>(n).fill(1);
  let idx = 0;
  while (idx < n) {
    let end = idx;
    const v0 = vals[order[idx]];
    while (end + 1 < n && vals[order[end + 1]] === v0) end++;
    const avgRank1Based = (idx + 1 + (end + 1)) / 2;
    const pct = avgRank1Based / n;
    let rs = Math.floor(pct * 99) + 1;
    if (rs > 99) rs = 99;
    else if (rs < 1) rs = 1;
    for (let k = idx; k <= end; k++) {
      ranks[order[k]] = rs;
    }
    idx = end + 1;
  }
  return ranks;
}

export interface ScreenedStock {
  symbol: string;
  industry: string;
  price: number;
  rsRating: number;
  phase: string;
  pctFromPeak: number;
  vcpPattern: string;
  pivot: number | null;
  pivotStatus: string;
}

export interface StockDiagnostic {
  symbol: string;
  phaseTitle: string;
  phaseColor: string;
  phaseDesc: string;
  vcp: VcpResult | null;
  close: number;
  ma50: number | null;
  ma150: number | null;
  ma200: number | null;
  peak52w: number | null;
  bottom52w: number | null;
  pctFromPeak: number;
  pctFromBottom: number;
  rsRating: number;
  chartBars: {
    date: string;
    label: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    prevClose: number | null;
    ma50: number | null;
    ma150: number | null;
    ma200: number | null;
  }[];
}

export interface BreadthPoint {
  date: string;
  label: string;
  avgPrice: number;
  pctAboveMa200: number;
  pctBottoming: number;
}

export function runMinerviniScreener(
  rawMap: Record<string, OhlcvBar[]>,
  startDate: string,
  endDate: string,
  minRs = 70
) {
  interface ProcEntry {
    bars: OhlcvBar[];
    ma50: (number | null)[];
    ma150: (number | null)[];
    ma200: (number | null)[];
    ma200_20d: (number | null)[];
    peak52w: (number | null)[];
    bottom52w: (number | null)[];
    pctFromPeak: (number | null)[];
    pctFromBottom: (number | null)[];
    isBottoming: number[];
    momentum: number[];
    dateToIdx: Map<string, number>;
    rsRating: number;
  }

  const procMap = new Map<string, ProcEntry>();
  const latestRows: {
    symbol: string;
    idx: number;
    close: number;
    ma50: number | null;
    ma150: number | null;
    ma200: number | null;
    ma200_20d: number | null;
    peak52w: number | null;
    bottom52w: number | null;
    pctFromPeak: number;
    pctFromBottom: number;
    momentum: number;
  }[] = [];

  for (const [sym, barsRaw] of Object.entries(rawMap)) {
    if (sym === 'VNINDEX' || barsRaw.length < 60) continue;
    const bars = [...barsRaw].sort((a, b) => a.t - b.t);
    const closes = bars.map((b) => b.close);
    const ma50 = rollingMean(closes, 50, 30);
    const ma150 = rollingMean(closes, 150, 80);
    const ma200 = rollingMean(closes, 200, 100);
    const ma200_20d = ma200.map((_, i) => (i >= 20 ? ma200[i - 20] : null));
    const peak52w = rollingMax(closes, 252, 80);
    const bottom52w = rollingMin(closes, 252, 80);

    const pctFromPeak = closes.map((c, i) => {
      const pk = peak52w[i];
      return pk && pk > 0 ? ((c - pk) / pk) * 100 : null;
    });
    const pctFromBottom = closes.map((c, i) => {
      const bt = bottom52w[i];
      return bt && bt > 0 ? ((c - bt) / bt) * 100 : null;
    });
    const isBottoming = pctFromBottom.map((p) => (p !== null && p <= 10 ? 1 : 0));
    const momentum = closes.map((c, i) => {
      const r63 = i >= 63 && closes[i - 63] > 0 ? c / closes[i - 63] - 1 : 0;
      const r126 = i >= 126 && closes[i - 126] > 0 ? c / closes[i - 126] - 1 : 0;
      const r252 = i >= 252 && closes[i - 252] > 0 ? c / closes[i - 252] - 1 : 0;
      return (r63 * 0.4 + r126 * 0.3 + r252 * 0.3) * 100;
    });

    const dateToIdx = new Map<string, number>();
    let lastValidIdx = -1;
    for (let i = 0; i < bars.length; i++) {
      dateToIdx.set(bars[i].date, i);
      if (bars[i].date <= endDate) lastValidIdx = i;
    }

    procMap.set(sym, {
      bars,
      ma50,
      ma150,
      ma200,
      ma200_20d,
      peak52w,
      bottom52w,
      pctFromPeak,
      pctFromBottom,
      isBottoming,
      momentum,
      dateToIdx,
      rsRating: 0,
    });

    if (lastValidIdx >= 0) {
      latestRows.push({
        symbol: sym,
        idx: lastValidIdx,
        close: closes[lastValidIdx],
        ma50: ma50[lastValidIdx],
        ma150: ma150[lastValidIdx],
        ma200: ma200[lastValidIdx],
        ma200_20d: ma200_20d[lastValidIdx],
        peak52w: peak52w[lastValidIdx],
        bottom52w: bottom52w[lastValidIdx],
        pctFromPeak: pctFromPeak[lastValidIdx] ?? -100,
        pctFromBottom: pctFromBottom[lastValidIdx] ?? 0,
        momentum: momentum[lastValidIdx],
      });
    }
  }

  if (!latestRows.length) {
    return {
      screened: [] as ScreenedStock[],
      breadth: [] as BreadthPoint[],
      stats: { peakPrice: 0, peakDate: null as string | null, pctDrop: 0 },
      allSymbols: [] as string[],
      diagnostics: {} as Record<string, StockDiagnostic>,
    };
  }

  const rsRatings = percentileRanks(latestRows.map((r) => r.momentum));
  const screened: ScreenedStock[] = [];
  const diagnostics: Record<string, StockDiagnostic> = {};

  for (let i = 0; i < latestRows.length; i++) {
    const r = latestRows[i];
    const rs = rsRatings[i];
    const entry = procMap.get(r.symbol)!;
    entry.rsRating = rs;

    const vcpRes = detectVcpPattern(entry.bars, endDate, 150);
    const phase = evaluateStockPhase({
      close: r.close,
      ma50: r.ma50,
      ma200: r.ma200,
      ma200_20d: r.ma200_20d,
      pctFromPeak: r.pctFromPeak,
      pctFromBottom: r.pctFromBottom,
    });

    if (
      r.ma50 !== null &&
      r.ma150 !== null &&
      r.ma200 !== null &&
      r.ma200_20d !== null &&
      r.close > r.ma50 &&
      r.ma50 > r.ma150 &&
      r.ma150 > r.ma200 &&
      r.ma200 > r.ma200_20d &&
      r.pctFromBottom >= 25 &&
      r.pctFromPeak >= -25 &&
      rs >= minRs
    ) {
      screened.push({
        symbol: r.symbol,
        industry: HARDCODED_HOSE_INDUSTRIES_MAPPING[r.symbol] || 'Khác',
        price: Number(r.close.toFixed(2)),
        rsRating: rs,
        phase: phase.title.split('(')[0].trim(),
        pctFromPeak: Number(r.pctFromPeak.toFixed(1)),
        vcpPattern: vcpRes
          ? `${vcpRes.num_contractions}T (${vcpRes.ranges.map((x) => `${x}%`).join(' -> ')})`
          : '—',
        pivot: vcpRes ? Number(vcpRes.buy_point.toFixed(2)) : null,
        pivotStatus: vcpRes ? vcpRes.status : 'Chưa hình thành',
      });
    }

    const sliceStart = Math.max(0, entry.bars.length - 150);
    const chartBars = [];
    for (let k = sliceStart; k < entry.bars.length; k++) {
      const b = entry.bars[k];
      const [y, m, d] = b.date.split('-');
      chartBars.push({
        date: b.date,
        label: `${d}/${m}/${y.slice(2)}`,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
        prevClose: k > 0 ? entry.bars[k - 1].close : null,
        ma50: entry.ma50[k],
        ma150: entry.ma150[k],
        ma200: entry.ma200[k],
      });
    }

    diagnostics[r.symbol] = {
      symbol: r.symbol,
      phaseTitle: phase.title,
      phaseColor: phase.color,
      phaseDesc: phase.desc,
      vcp: vcpRes,
      close: r.close,
      ma50: r.ma50,
      ma150: r.ma150,
      ma200: r.ma200,
      peak52w: r.peak52w,
      bottom52w: r.bottom52w,
      pctFromPeak: r.pctFromPeak,
      pctFromBottom: r.pctFromBottom,
      rsRating: rs,
      chartBars,
    };
  }

  screened.sort((a, b) => b.rsRating - a.rsRating);

  const dateSet = new Set<string>();
  for (const entry of procMap.values()) {
    for (const b of entry.bars) {
      if (b.date >= startDate && b.date <= endDate) dateSet.add(b.date);
    }
  }
  const commonDates = [...dateSet].sort();
  const breadth: BreadthPoint[] = [];

  for (const d of commonDates) {
    let nTot = 0;
    let nAbove200 = 0;
    let nBot = 0;
    let sumPrices = 0;
    for (const entry of procMap.values()) {
      const idx = entry.dateToIdx.get(d);
      if (idx === undefined) continue;
      nTot++;
      const c = entry.bars[idx].close;
      sumPrices += c;
      const m200 = entry.ma200[idx];
      if (m200 !== null && c > m200) nAbove200++;
      if (entry.isBottoming[idx] === 1) nBot++;
    }
    if (nTot > 0) {
      const [y, m, day] = d.split('-');
      breadth.push({
        date: d,
        label: `${day}/${m}/${y.slice(2)}`,
        avgPrice: sumPrices / nTot,
        pctAboveMa200: (nAbove200 / nTot) * 100,
        pctBottoming: (nBot / nTot) * 100,
      });
    }
  }

  let peakPrice = 0;
  let peakDate: string | null = null;
  let pctDrop = 0;
  if (breadth.length) {
    for (const bp of breadth) {
      if (bp.avgPrice > peakPrice) {
        peakPrice = bp.avgPrice;
        peakDate = bp.date;
      }
    }
    const lastVal = breadth[breadth.length - 1].avgPrice;
    pctDrop = peakPrice > 0 ? ((peakPrice - lastVal) / peakPrice) * 100 : 0;
  }

  return {
    screened,
    breadth,
    stats: { peakPrice, peakDate, pctDrop },
    allSymbols: [...procMap.keys()].sort(),
    diagnostics,
  };
}

// ==============================================================================
// 4. HYBRID BACKTEST ENGINE & GRID SEARCH (OUT-OF-SAMPLE) OPTIMIZER
// ==============================================================================
export type BacktestExecutionMode = 'next_open' | 'same_close';
export type BacktestSizingMode = 'equal' | 'risk_pct' | 'atr_risk';
export type BacktestTrailingMode = 'pct' | 'atr';
export type BacktestOptimizeObjective = 'calmar' | 'cagr' | 'profit';

export interface BacktestParams {
  symbols: string[];
  initial_capital: number;
  fee_rate: number;
  t_plus: number;
  max_positions: number;
  max_per_sector: number;
  stop_loss: number;
  ma_exit: number;
  start_date: string;
  end_date: string;
  entry_mode: number;
  min_rs: number;
  max_pivot_pct: number;
  vol_mult: number;
  min_vol: number;
  filter_top_sectors: boolean;
  top_sectors: number;
  use_take_profit: boolean;
  take_profit: number;
  use_power_play: boolean;
  use_dd_shield: boolean;
  w_dd: number;
  w_stall: number;
  dd_cancel_pct: number;
  t_low: number;
  t_med: number;
  t_high: number;
  t_crit: number;
  use_top_climax: boolean;
  climax_breadth_thresh: number;
  use_bottom_fishing: boolean;
  panic_ma200_thresh: number;
  panic_bot52_thresh: number;

  execution_mode?: BacktestExecutionMode;
  sell_tax_rate?: number;
  slippage_rate?: number;
  check_price_limits?: boolean;
  sizing_mode?: BacktestSizingMode;
  risk_per_trade_pct?: number;
  atr_stop_mult?: number;
  use_breakeven?: boolean;
  breakeven_trigger_pct?: number;
  use_trailing_stop?: boolean;
  trailing_mode?: BacktestTrailingMode;
  trailing_value?: number;
  partial_tp_ratio?: number;
}

export interface BacktestOptimizeSpec {
  inSamplePct?: number;
  objective?: BacktestOptimizeObjective;
  stopLossList?: number[];
  maExitList?: number[];
  minRsList?: number[];
  maxPositionsList?: number[];
  sizingModeList?: BacktestSizingMode[];
  maxCombos?: number;
}

export interface BacktestOptimizeMetrics {
  profit: number;
  profitPct: number;
  cagr: number;
  maxDd: number;
  winRate: number;
  totalTrades: number;
  calmar: number;
}

export interface BacktestOptimizeRow {
  rank: number;
  params: {
    stopLossPct: number;
    maExit: number;
    minRs: number;
    maxPositions: number;
    sizingMode: BacktestSizingMode;
  };
  inSample: BacktestOptimizeMetrics;
  outOfSample: BacktestOptimizeMetrics;
  stability: 'Bền vững' | 'Trung bình' | 'Nguy cơ quá khớp' | 'Ít lệnh';
  score: number;
}

export interface BacktestOptimizeResult {
  splitDate: string;
  isStart: string;
  isEnd: string;
  oosStart: string;
  oosEnd: string;
  isDays: number;
  oosDays: number;
  inSamplePct: number;
  objective: BacktestOptimizeObjective;
  totalCombos: number;
  elapsedMs: number;
  results: BacktestOptimizeRow[];
  error?: string;
}

export const BACKTEST_LOT_SIZE = 100;

export function floorToLot(qty: number, lotSize = BACKTEST_LOT_SIZE): number {
  if (!Number.isFinite(qty) || qty <= 0 || lotSize <= 0) return 0;
  return Math.floor(Math.floor(qty) / lotSize) * lotSize;
}

function diffCalendarDays(d1: string, d2: string): number {
  const t1 = Date.parse(`${d1}T00:00:00Z`);
  const t2 = Date.parse(`${d2}T00:00:00Z`);
  return Math.round((t2 - t1) / 86_400_000);
}

function computeAtrSeries(bars: OhlcvBar[], period = 14): (number | null)[] {
  const n = bars.length;
  const tr: number[] = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const h = bars[i].high;
    const l = bars[i].low;
    if (i === 0) {
      tr[i] = Math.max(0, h - l);
    } else {
      const pc = bars[i - 1].close;
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
  }
  return rollingMean(tr, period, Math.min(period, 5));
}

function isLockedCeiling(bar: OhlcvBar, prevClose: number): boolean {
  if (prevClose <= 0 || bar.open <= 0) return false;
  const openGapPct = (bar.open - prevClose) / prevClose;
  return openGapPct >= 0.065 && bar.low >= bar.open * 0.999;
}

function isLockedFloor(bar: OhlcvBar, prevClose: number): boolean {
  if (prevClose <= 0 || bar.open <= 0) return false;
  const openGapPct = (bar.open - prevClose) / prevClose;
  return openGapPct <= -0.065 && bar.high <= bar.open * 1.001;
}

interface BtStockData {
  bars: OhlcvBar[];
  closes: number[];
  dateToIdx: Map<string, number>;
  pct: number[];
  ma10: (number | null)[];
  ma20: (number | null)[];
  ma50: (number | null)[];
  ma150: (number | null)[];
  ma200: (number | null)[];
  ma200_20d: (number | null)[];
  atr14: (number | null)[];
  volMa10: (number | null)[];
  volMa20: (number | null)[];
  closePos: number[];
  pctFromPeak: (number | null)[];
  pctFromBottom: (number | null)[];
  isBottoming: number[];
  momentum: number[];
  rsByDate: Map<string, number>;
  maCache: Map<number, (number | null)[]>;
}

interface BacktestPreparedContext {
  dataMap: Map<string, BtStockData>;
  allDatesAll: string[];
  nonIndexSyms: string[];
  breadthMap: Map<string, { pctAbove200: number; pctBottoming: number; peak10: number; prevPctAbove200: number }>;
  industryMap: Record<string, string>;
  pennySet?: Set<string>;
  ddCache: Map<string, Map<string, { dd: number; riskScore: number }>>;
  topSectorsCache: Map<number, Map<string, Set<string>>>;
  vcpCache: Map<string, ReturnType<typeof detectVcpPattern>>;
}

function getStockMa(sd: BtStockData, period: number): (number | null)[] {
  const cleanP = Math.max(2, Math.round(period));
  if (cleanP === 10) return sd.ma10;
  if (cleanP === 20) return sd.ma20;
  if (cleanP === 50) return sd.ma50;
  if (cleanP === 150) return sd.ma150;
  if (cleanP === 200) return sd.ma200;
  let cached = sd.maCache.get(cleanP);
  if (!cached) {
    cached = rollingMean(sd.closes, cleanP, Math.min(cleanP, 10));
    sd.maCache.set(cleanP, cached);
  }
  return cached;
}

export function prepareBacktestContext(
  rawMap: Record<string, OhlcvBar[]>,
  industryMap: Record<string, string> = HARDCODED_HOSE_INDUSTRIES_MAPPING,
  pennySet?: Set<string>
): BacktestPreparedContext {
  const dataMap = new Map<string, BtStockData>();
  const allDateSet = new Set<string>();
  const nonIndexSyms: string[] = [];

  for (const [sym, rawBars] of Object.entries(rawMap)) {
    if (rawBars.length < 60) continue;
    const bars = [...rawBars].sort((a, b) => a.t - b.t);
    const closes = bars.map((b) => b.close);
    const vols = bars.map((b) => b.volume);
    const pct = closes.map((c, i) => (i > 0 && closes[i - 1] > 0 ? ((c - closes[i - 1]) / closes[i - 1]) * 100 : 0));
    const ma10 = rollingMean(closes, 10, 5);
    const ma20 = rollingMean(closes, 20, 15);
    const ma50 = rollingMean(closes, 50, 30);
    const ma150 = rollingMean(closes, 150, 80);
    const ma200 = rollingMean(closes, 200, 100);
    const ma200_20d = ma200.map((_, i) => (i >= 20 ? ma200[i - 20] : null));
    const atr14 = computeAtrSeries(bars, 14);
    const volMa10 = rollingMean(vols, 10, 5);
    const volMa20 = rollingMean(vols, 20, 10);

    const closePos = bars.map((b) => {
      const r = b.high - b.low;
      return r > 0 ? (b.close - b.low) / r : 0.5;
    });
    const peak52 = rollingMax(closes, 252, 80);
    const bot52 = rollingMin(closes, 252, 80);
    const pctFromPeak = closes.map((c, i) => (peak52[i] && peak52[i]! > 0 ? ((c - peak52[i]!) / peak52[i]!) * 100 : null));
    const pctFromBottom = closes.map((c, i) => (bot52[i] && bot52[i]! > 0 ? ((c - bot52[i]!) / bot52[i]!) * 100 : null));
    const isBottoming = pctFromBottom.map((v) => (v !== null && v <= 12.0 ? 1 : 0));
    const momentum = closes.map((c, i) => {
      const r63 = i >= 63 && closes[i - 63] > 0 ? c / closes[i - 63] - 1 : 0;
      const r126 = i >= 126 && closes[i - 126] > 0 ? c / closes[i - 126] - 1 : 0;
      const r252 = i >= 252 && closes[i - 252] > 0 ? c / closes[i - 252] - 1 : 0;
      return (r63 * 0.4 + r126 * 0.3 + r252 * 0.3) * 100;
    });

    const dateToIdx = new Map<string, number>();
    for (let i = 0; i < bars.length; i++) {
      dateToIdx.set(bars[i].date, i);
      allDateSet.add(bars[i].date);
    }

    dataMap.set(sym, {
      bars,
      closes,
      dateToIdx,
      pct,
      ma10,
      ma20,
      ma50,
      ma150,
      ma200,
      ma200_20d,
      atr14,
      volMa10,
      volMa20,
      closePos,
      pctFromPeak,
      pctFromBottom,
      isBottoming,
      momentum,
      rsByDate: new Map(),
      maCache: new Map(),
    });
    if (sym !== 'VNINDEX') nonIndexSyms.push(sym);
  }

  const allDatesAll = [...allDateSet].sort();
  const breadthMap = new Map<string, { pctAbove200: number; pctBottoming: number; peak10: number; prevPctAbove200: number }>();
  const pctAboveSeries: number[] = [];

  for (const d of allDatesAll) {
    const symsOnDate: string[] = [];
    const momsOnDate: number[] = [];
    let cntMa200 = 0;
    let cntAbove = 0;
    let cntBotTot = 0;
    let cntBot = 0;

    for (const sym of nonIndexSyms) {
      const sd = dataMap.get(sym)!;
      const idx = sd.dateToIdx.get(d);
      if (idx === undefined) continue;
      symsOnDate.push(sym);
      momsOnDate.push(sd.momentum[idx]);
      const m200 = sd.ma200[idx];
      if (m200 !== null) {
        cntMa200++;
        if (sd.bars[idx].close > m200) cntAbove++;
      }
      cntBotTot++;
      if (sd.isBottoming[idx] === 1) cntBot++;
    }

    if (symsOnDate.length) {
      const rsArr = percentileRanks(momsOnDate);
      for (let i = 0; i < symsOnDate.length; i++) {
        dataMap.get(symsOnDate[i])!.rsByDate.set(d, rsArr[i]);
      }
    }

    const p200 = cntMa200 > 0 ? (cntAbove / cntMa200) * 100 : 50;
    const pBot = cntBotTot > 0 ? (cntBot / cntBotTot) * 100 : 0;
    const prevP200 = pctAboveSeries.length > 0 ? pctAboveSeries[pctAboveSeries.length - 1] : p200;
    pctAboveSeries.push(p200);

    let peak10 = p200;
    const wStart = Math.max(0, pctAboveSeries.length - 10);
    for (let k = wStart; k < pctAboveSeries.length; k++) {
      if (pctAboveSeries[k] > peak10) peak10 = pctAboveSeries[k];
    }

    breadthMap.set(d, { pctAbove200: p200, pctBottoming: pBot, peak10, prevPctAbove200: prevP200 });
  }

  return {
    dataMap,
    allDatesAll,
    nonIndexSyms,
    breadthMap,
    industryMap,
    pennySet,
    ddCache: new Map(),
    topSectorsCache: new Map(),
    vcpCache: new Map(),
  };
}

function getOrComputeDdByDate(
  ctx: BacktestPreparedContext,
  ddCancelPct: number,
  wDd: number,
  wStall: number
): Map<string, { dd: number; riskScore: number }> {
  const key = `${ddCancelPct}_${wDd}_${wStall}`;
  const existing = ctx.ddCache.get(key);
  if (existing) return existing;

  const map = new Map<string, { dd: number; riskScore: number }>();
  const vnindex = ctx.dataMap.get('VNINDEX');
  if (vnindex) {
    let vniPtr = -1;
    for (const d of ctx.allDatesAll) {
      while (vniPtr + 1 < vnindex.bars.length && vnindex.bars[vniPtr + 1].date <= d) {
        vniPtr++;
      }
      if (vniPtr >= 25) {
        const ddRes = computeDistributionDaysCore(vnindex.bars.slice(0, vniPtr + 1), {
          window: 25,
          cancelReboundPct: ddCancelPct,
          wDd,
          wStall,
          includeChurn: true,
        });
        map.set(d, { dd: ddRes.dd, riskScore: ddRes.riskScore });
      }
    }
  }
  ctx.ddCache.set(key, map);
  return map;
}

function getOrComputeTopSectors(
  ctx: BacktestPreparedContext,
  topSectors: number
): Map<string, Set<string>> {
  const existing = ctx.topSectorsCache.get(topSectors);
  if (existing) return existing;

  const secToSyms = new Map<string, string[]>();
  for (const [sym, sec] of Object.entries(ctx.industryMap)) {
    const symIsPenny = ctx.pennySet ? ctx.pennySet.has(sym) : isPennyStock(sym);
    if (!['Chỉ số', 'Penny', 'Khác'].includes(sec) && !symIsPenny && ctx.dataMap.has(sym)) {
      const arr = secToSyms.get(sec) || [];
      arr.push(sym);
      secToSyms.set(sec, arr);
    }
  }

  const dailyTop = new Map<string, Set<string>>();
  for (const d of ctx.allDatesAll) {
    const scores: [string, number][] = [];
    for (const [sec, syms] of secToSyms.entries()) {
      let up = 0;
      for (const s of syms) {
        const sd = ctx.dataMap.get(s)!;
        const idx = sd.dateToIdx.get(d);
        if (idx !== undefined && sd.ma20[idx] !== null && sd.ma50[idx] !== null) {
          const c = sd.bars[idx].close;
          if (c > sd.ma20[idx]! && c > sd.ma50[idx]!) up++;
        }
      }
      scores.push([sec, up / syms.length]);
    }
    scores.sort((a, b) => b[1] - a[1]);
    dailyTop.set(d, new Set(scores.slice(0, topSectors).map((x) => x[0])));
  }

  ctx.topSectorsCache.set(topSectors, dailyTop);
  return dailyTop;
}

function getCachedVcp(
  ctx: BacktestPreparedContext,
  sym: string,
  sd: BtStockData,
  idx: number,
  currentDate: string
): ReturnType<typeof detectVcpPattern> {
  const key = `${sym}_${currentDate}`;
  if (ctx.vcpCache.has(key)) return ctx.vcpCache.get(key) ?? null;
  const res = detectVcpPattern(sd.bars.slice(0, idx + 1), currentDate, 150);
  ctx.vcpCache.set(key, res);
  return res;
}

function computeSizedBuyQty(params: {
  sizingMode: BacktestSizingMode;
  cash: number;
  totalNav: number;
  buyPow: number;
  maxPositions: number;
  fillBuyPrice: number;
  buyFeeRate: number;
  stopLossPct: number;
  riskPerTradePct: number;
  atrStopMult: number;
  atr14: number | null;
}): number {
  const unitPriceVnd = params.fillBuyPrice * 1000;
  const unitCostVnd = unitPriceVnd * (1 + params.buyFeeRate);
  if (unitCostVnd <= 0) return 0;

  const equalCapVnd = Math.min(params.cash, params.totalNav / Math.max(1, params.maxPositions), params.buyPow);
  if (equalCapVnd <= 0) return 0;

  let targetBudgetVnd = equalCapVnd;
  if (params.sizingMode === 'risk_pct') {
    const riskVnd = params.totalNav * Math.max(0.002, Math.min(0.1, params.riskPerTradePct));
    const stopDistVnd = Math.max(0.01, params.stopLossPct) * unitPriceVnd;
    const riskShares = riskVnd / stopDistVnd;
    targetBudgetVnd = Math.min(equalCapVnd, riskShares * unitCostVnd);
  } else if (params.sizingMode === 'atr_risk') {
    const riskVnd = params.totalNav * Math.max(0.002, Math.min(0.1, params.riskPerTradePct));
    const atrVal = params.atr14 && params.atr14 > 0 ? params.atr14 : params.fillBuyPrice * params.stopLossPct;
    const stopDistVnd = Math.max(atrVal * Math.max(0.5, params.atrStopMult), params.fillBuyPrice * 0.02) * 1000;
    const riskShares = riskVnd / stopDistVnd;
    targetBudgetVnd = Math.min(equalCapVnd, riskShares * unitCostVnd);
  }

  return floorToLot(targetBudgetVnd / unitCostVnd);
}

interface Holding {
  tradeId: number;
  qty: number;
  fillPrice: number;
  effectiveCostPrice: number;
  lastPrice: number;
  highestClose: number;
  activeStopPrice: number;
  stopLabel: string;
  date: string;
  buyDayIdx: number;
  isPowerPlay: boolean;
  vcpTag: string;
  isBottomBet: boolean;
  partialTpDone: boolean;
}

interface PendingStock {
  tradeId: number;
  arrivalIdx: number;
  sym: string;
  qty: number;
  fillPrice: number;
  effectiveCostPrice: number;
  activeStopPrice: number;
  buyDate: string;
  buyDayIdx: number;
  sec: string;
  tradeTag: string;
  isBottomBet: boolean;
}

interface QueuedSellOrder {
  sym: string;
  qty: number;
  isFullExit: boolean;
  isPartialTp: boolean;
  reason: string;
  notePrefix: string;
}

interface QueuedBuyOrder {
  sym: string;
  sec: string;
  score: number;
  rs: number;
  tradeTag: string;
  isBotBet: boolean;
  signalAtr14: number | null;
}

interface RoundTripTracker {
  tradeId: number;
  symbol: string;
  boughtQty: number;
  soldQty: number;
  realizedPnl: number;
  realizedCostBasis: number;
}

function runHybridBacktestPrepared(
  ctx: BacktestPreparedContext,
  p: BacktestParams,
  options?: { includeHistory?: boolean }
) {
  const includeHistory = options?.includeHistory ?? true;
  const allDates = ctx.allDatesAll.filter((d) => d >= p.start_date && d <= p.end_date);
  if (!allDates.length) return null;

  const executionMode: BacktestExecutionMode = p.execution_mode ?? 'next_open';
  const buyFeeRate = Math.max(0, Number(p.fee_rate ?? 0.0015));
  const sellTaxRate = Math.max(0, Number(p.sell_tax_rate ?? 0.001));
  const sellTotalCostRate = buyFeeRate + sellTaxRate;
  const slippageRate = Math.max(0, Number(p.slippage_rate ?? 0.001));
  const checkPriceLimits = p.check_price_limits ?? true;
  const sizingMode: BacktestSizingMode = p.sizing_mode ?? 'equal';
  const riskPerTradePct = Number(p.risk_per_trade_pct ?? 0.015);
  const atrStopMult = Number(p.atr_stop_mult ?? 2.0);
  const useBreakeven = Boolean(p.use_breakeven ?? false);
  const breakevenTriggerPct = Math.max(0.01, Number(p.breakeven_trigger_pct ?? 0.08));
  const useTrailingStop = Boolean(p.use_trailing_stop ?? false);
  const trailingMode: BacktestTrailingMode = p.trailing_mode ?? 'pct';
  const trailingValue = Math.max(0.01, Number(p.trailing_value ?? (trailingMode === 'atr' ? 2.5 : 0.08)));
  const partialTpRatio = Math.max(0.1, Math.min(1.0, Number(p.partial_tp_ratio ?? 0.5)));

  const ddByDate = getOrComputeDdByDate(ctx, p.dd_cancel_pct, p.w_dd, p.w_stall);
  const dailyTopSectors = p.filter_top_sectors ? getOrComputeTopSectors(ctx, p.top_sectors) : null;

  let cash = Number(p.initial_capital);
  const initialCapital = cash;
  const tPlus = Math.max(0, Math.ceil(p.t_plus));
  const vnindex = ctx.dataMap.get('VNINDEX') || null;
  const tradableSymbols = p.symbols.filter((s) => s !== 'VNINDEX' && ctx.dataMap.has(s));

  const holdings = new Map<string, Holding>();
  let pendingStocks: PendingStock[] = [];
  let pendingCash: { settleIdx: number; amount: number }[] = [];
  let queuedSells: QueuedSellOrder[] = [];
  let queuedBuys: QueuedBuyOrder[] = [];
  let queuedBuyTargetExposure = 1.0;
  let nextTradeId = 1;
  const roundTrips = new Map<number, RoundTripTracker>();

  const tradesHistory: any[] = [];
  const closedTrades: any[] = [];
  const equityHistory: any[] = [];
  const dailySnapshots: any[] = [];

  const totalDays = allDates.length;
  let wasInPanicZone = false;
  let panicCooldownDays = 0;

  let peakNav = -Infinity;
  let maxDd = 0;
  let lastNav = initialCapital;

  const execSell = (
    sym: string,
    pos: Holding,
    rawSellQty: number,
    isFullExit: boolean,
    isPartialTp: boolean,
    fillPrice: number,
    reason: string,
    notePrefix: string,
    dayIdx: number,
    fmtDate: string
  ): number => {
    const prevQty = pos.qty;
    const sellQty = isFullExit ? prevQty : Math.min(prevQty, floorToLot(rawSellQty));
    if (sellQty <= 0) return 0;

    const netProceeds = sellQty * fillPrice * 1000 * (1 - sellTotalCostRate);
    const costBasis = sellQty * pos.effectiveCostPrice * 1000;
    const realizedPnl = netProceeds - costBasis;
    const pnlPct = costBasis > 0 ? (realizedPnl / costBasis) * 100 : 0;

    if (tPlus === 0) {
      cash += netProceeds;
    } else {
      pendingCash.push({ settleIdx: dayIdx + tPlus, amount: netProceeds });
    }

    const remainingQty = prevQty - sellQty;
    const tracker = roundTrips.get(pos.tradeId);
    if (tracker) {
      tracker.soldQty += sellQty;
      tracker.realizedPnl += realizedPnl;
      tracker.realizedCostBasis += costBasis;
    }

    let noteTxt = notePrefix;
    if (remainingQty > 0) {
      pos.qty = remainingQty;
      if (isPartialTp) {
        pos.partialTpDone = true;
        if (pos.activeStopPrice < pos.effectiveCostPrice) {
          pos.activeStopPrice = pos.effectiveCostPrice;
          pos.stopLabel = 'Dừng lỗ hòa vốn (sau chốt lời)';
        }
      }
      const actualTrimPct = prevQty > 0 ? Math.round((sellQty / prevQty) * 100) : 100;
      noteTxt = notePrefix
        ? `${notePrefix} (${actualTrimPct}%, T+${tPlus})`
        : `Hạ ${actualTrimPct}% (T+${tPlus})`;
    } else {
      holdings.delete(sym);
      noteTxt = notePrefix ? `${notePrefix} (T+${tPlus})` : `Thoát hết (T+${tPlus})`;
    }

    if (includeHistory) {
      tradesHistory.push({
        date: fmtDate,
        symbol: sym,
        side: 'SELL',
        price: Number(fillPrice.toFixed(2)),
        qty: sellQty,
        pnl: Math.round(realizedPnl),
        note: noteTxt.trim(),
        reason,
      });
      closedTrades.push({
        symbol: sym,
        buyDate: formatDdMmYyyy(pos.date),
        sellDate: fmtDate,
        buyPrice: Number(pos.fillPrice.toFixed(2)),
        sellPrice: Number(fillPrice.toFixed(2)),
        qty: sellQty,
        pnl: Math.round(realizedPnl),
        pnlPct: Number(pnlPct.toFixed(2)),
        reason: remainingQty > 0 ? `${reason} [Chốt từng phần]` : reason,
      });
    }
    return sellQty;
  };

  const execBuy = (
    cand: {
      sym: string;
      sec: string;
      rs: number;
      tradeTag: string;
      isBotBet: boolean;
      atr14: number | null;
    },
    fillPrice: number,
    totalNav: number,
    buyPow: number,
    dayIdx: number,
    currentDate: string,
    fmtDate: string,
    execTag: string
  ): { qty: number; notional: number } => {
    const qty = computeSizedBuyQty({
      sizingMode,
      cash,
      totalNav,
      buyPow,
      maxPositions: p.max_positions,
      fillBuyPrice: fillPrice,
      buyFeeRate,
      stopLossPct: p.stop_loss,
      riskPerTradePct,
      atrStopMult,
      atr14: cand.atr14,
    });
    const effectiveCostPrice = fillPrice * (1 + buyFeeRate);
    const totalCost = qty * effectiveCostPrice * 1000;
    const minOrderVnd = Math.min(10_000_000, Math.max(1_000_000, totalNav * 0.02));

    if (qty < BACKTEST_LOT_SIZE || totalCost < minOrderVnd || cash < totalCost) {
      return { qty: 0, notional: 0 };
    }

    cash -= totalCost;
    const tradeId = nextTradeId++;
    roundTrips.set(tradeId, {
      tradeId,
      symbol: cand.sym,
      boughtQty: qty,
      soldQty: 0,
      realizedPnl: 0,
      realizedCostBasis: 0,
    });

    const initialStopPrice = cand.isBotBet
      ? effectiveCostPrice * (1 - 0.05)
      : effectiveCostPrice * (1 - p.stop_loss);

    if (tPlus === 0) {
      holdings.set(cand.sym, {
        tradeId,
        qty,
        fillPrice,
        effectiveCostPrice,
        lastPrice: fillPrice,
        highestClose: fillPrice,
        activeStopPrice: initialStopPrice,
        stopLabel: 'Cắt lỗ',
        date: currentDate,
        buyDayIdx: dayIdx,
        isPowerPlay: false,
        vcpTag: cand.tradeTag,
        isBottomBet: cand.isBotBet,
        partialTpDone: false,
      });
    } else {
      pendingStocks.push({
        tradeId,
        arrivalIdx: dayIdx + tPlus,
        sym: cand.sym,
        qty,
        fillPrice,
        effectiveCostPrice,
        activeStopPrice: initialStopPrice,
        buyDate: currentDate,
        buyDayIdx: dayIdx,
        sec: cand.sec,
        tradeTag: cand.tradeTag,
        isBottomBet: cand.isBotBet,
      });
    }

    if (includeHistory) {
      tradesHistory.push({
        date: fmtDate,
        symbol: cand.sym,
        side: 'BUY',
        price: Number(fillPrice.toFixed(2)),
        qty,
        pnl: 0,
        note: `${execTag} | Hàng về T+${tPlus}`,
        reason: `${cand.tradeTag} | RS=${cand.rs}`,
      });
    }

    return { qty, notional: qty * fillPrice * 1000 };
  };

  for (let dayIdx = 0; dayIdx < totalDays; dayIdx++) {
    const currentDate = allDates[dayIdx];
    const fmtDate = formatDdMmYyyy(currentDate);
    const soldOrTrimmedToday = new Set<string>();

    // 1. Settle cash
    const remCash: typeof pendingCash = [];
    for (const item of pendingCash) {
      if (dayIdx >= item.settleIdx) cash += item.amount;
      else remCash.push(item);
    }
    pendingCash = remCash;

    // 2. Settle stocks
    const remStocks: PendingStock[] = [];
    for (const item of pendingStocks) {
      if (dayIdx >= item.arrivalIdx) {
        const existing = holdings.get(item.sym);
        if (existing) {
          const newQty = existing.qty + item.qty;
          existing.fillPrice = (existing.qty * existing.fillPrice + item.qty * item.fillPrice) / newQty;
          existing.effectiveCostPrice =
            (existing.qty * existing.effectiveCostPrice + item.qty * item.effectiveCostPrice) / newQty;
          existing.qty = newQty;
          existing.lastPrice = item.fillPrice;
        } else {
          holdings.set(item.sym, {
            tradeId: item.tradeId,
            qty: item.qty,
            fillPrice: item.fillPrice,
            effectiveCostPrice: item.effectiveCostPrice,
            lastPrice: item.fillPrice,
            highestClose: item.fillPrice,
            activeStopPrice: item.activeStopPrice,
            stopLabel: 'Cắt lỗ',
            date: item.buyDate,
            buyDayIdx: item.buyDayIdx,
            isPowerPlay: false,
            vcpTag: item.tradeTag,
            isBottomBet: item.isBottomBet,
            partialTpDone: false,
          });
        }
      } else {
        remStocks.push(item);
      }
    }
    pendingStocks = remStocks;

    // 2b. Execute queued next_open orders at today's Open
    const deferredSells: QueuedSellOrder[] = [];
    if (executionMode === 'next_open' && (queuedSells.length > 0 || queuedBuys.length > 0)) {
      for (const ord of queuedSells) {
        const pos = holdings.get(ord.sym);
        if (!pos || pos.qty <= 0) continue;
        const sd = ctx.dataMap.get(ord.sym);
        const idx = sd?.dateToIdx.get(currentDate);
        if (!sd || idx === undefined) {
          deferredSells.push(ord);
          continue;
        }
        const bar = sd.bars[idx];
        const prevClose = idx > 0 ? sd.bars[idx - 1].close : bar.open;
        if (checkPriceLimits && isLockedFloor(bar, prevClose)) {
          deferredSells.push(ord);
          soldOrTrimmedToday.add(ord.sym);
          continue;
        }
        const openPx = bar.open > 0 ? bar.open : bar.close;
        const fillSellPx = openPx * (1 - slippageRate);
        execSell(
          ord.sym,
          pos,
          ord.qty,
          ord.isFullExit,
          ord.isPartialTp,
          fillSellPx,
          ord.reason,
          ord.notePrefix,
          dayIdx,
          fmtDate
        );
        soldOrTrimmedToday.add(ord.sym);
      }
      queuedSells = deferredSells;

      if (queuedBuys.length > 0) {
        let openStockVal = 0;
        for (const [sym, pos] of holdings.entries()) {
          const sd = ctx.dataMap.get(sym);
          const idx = sd?.dateToIdx.get(currentDate);
          const px = sd && idx !== undefined ? (sd.bars[idx].open > 0 ? sd.bars[idx].open : sd.bars[idx].close) : pos.lastPrice;
          openStockVal += pos.qty * px * 1000;
        }
        for (const item of pendingStocks) {
          const sd = ctx.dataMap.get(item.sym);
          const idx = sd?.dateToIdx.get(currentDate);
          const px = sd && idx !== undefined ? (sd.bars[idx].open > 0 ? sd.bars[idx].open : sd.bars[idx].close) : item.fillPrice;
          openStockVal += item.qty * px * 1000;
        }
        const openPendingCashVal = pendingCash.reduce((acc, x) => acc + x.amount, 0);
        const openNav = cash + openPendingCashVal + openStockVal;

        const openSymbols = new Set<string>([
          ...holdings.keys(),
          ...pendingStocks.map((x) => x.sym),
        ]);
        const secCounts = new Map<string, number>();
        for (const s of openSymbols) {
          const sec = ctx.industryMap[s] || 'Khác';
          secCounts.set(sec, (secCounts.get(sec) || 0) + 1);
        }

        let openSlots = Math.max(0, p.max_positions - openSymbols.size);
        let openBuyPow = Math.max(0, Math.min(cash, openNav * queuedBuyTargetExposure - openStockVal));

        for (const qb of queuedBuys) {
          if (openSlots <= 0 || openBuyPow <= 0 || cash <= 0) break;
          if (openSymbols.has(qb.sym) || soldOrTrimmedToday.has(qb.sym)) continue;
          if ((secCounts.get(qb.sec) || 0) >= p.max_per_sector) continue;

          const sd = ctx.dataMap.get(qb.sym);
          const idx = sd?.dateToIdx.get(currentDate);
          if (!sd || idx === undefined) continue;
          const bar = sd.bars[idx];
          const prevClose = idx > 0 ? sd.bars[idx - 1].close : bar.open;
          if (checkPriceLimits && isLockedCeiling(bar, prevClose)) continue;

          const openPx = bar.open > 0 ? bar.open : bar.close;
          const fillBuyPx = openPx * (1 + slippageRate);
          const res = execBuy(
            {
              sym: qb.sym,
              sec: qb.sec,
              rs: qb.rs,
              tradeTag: qb.tradeTag,
              isBotBet: qb.isBotBet,
              atr14: qb.signalAtr14,
            },
            fillBuyPx,
            openNav,
            openBuyPow,
            dayIdx,
            currentDate,
            fmtDate,
            'Mở cửa T+1'
          );
          if (res.qty > 0) {
            openSlots--;
            openBuyPow = Math.max(0, openBuyPow - res.notional * (1 + buyFeeRate));
            openSymbols.add(qb.sym);
            secCounts.set(qb.sec, (secCounts.get(qb.sec) || 0) + 1);
          }
        }
      }
      queuedBuys = [];
    }

    // 3. Market DD / Risk
    const ddInfo = ddByDate.get(currentDate) || { dd: 0, riskScore: 0 };
    const cntDd = ddInfo.dd;
    const riskScore = ddInfo.riskScore;

    const bInfo = ctx.breadthMap.get(currentDate) || {
      pctAbove200: 50,
      pctBottoming: 0,
      peak10: 50,
      prevPctAbove200: 50,
    };
    const pctAbove200 = bInfo.pctAbove200;
    const prevPctAbove200 = bInfo.prevPctAbove200;
    const breadthPeak10 = bInfo.peak10;
    const pctBottoming = bInfo.pctBottoming;

    let vniAboveMa20 = true;
    let vniAboveMa50 = true;
    let vniGreenDay = false;
    if (vnindex) {
      const vIdx = vnindex.dateToIdx.get(currentDate);
      if (vIdx !== undefined) {
        const vc = vnindex.bars[vIdx].close;
        const m20 = vnindex.ma20[vIdx];
        const m50 = vnindex.ma50[vIdx];
        vniAboveMa20 = m20 === null || vc >= m20;
        vniAboveMa50 = m50 === null || vc >= m50;
        vniGreenDay = vnindex.pct[vIdx] >= 0.3;
      }
    }

    const isPanicZoneToday =
      pctAbove200 <= p.panic_ma200_thresh && pctBottoming >= p.panic_bot52_thresh;
    if (isPanicZoneToday) {
      wasInPanicZone = true;
      panicCooldownDays = 15;
    } else if (panicCooldownDays > 0) {
      panicCooldownDays--;
      if (pctAbove200 >= 35.0) {
        wasInPanicZone = false;
        panicCooldownDays = 0;
      }
    } else {
      wasInPanicZone = false;
    }

    const canBottomFish =
      p.use_bottom_fishing &&
      (isPanicZoneToday || wasInPanicZone) &&
      (vniGreenDay || pctAbove200 > prevPctAbove200);
    const isEuphoriaTop =
      p.use_top_climax &&
      breadthPeak10 >= p.climax_breadth_thresh &&
      pctAbove200 < breadthPeak10 - 2.0 &&
      (riskScore >= 3.5 || !vniAboveMa20);

    let targetExposure = 1.0;
    if (p.use_dd_shield) {
      targetExposure = getTargetExposureFromRisk(riskScore, p.t_low, p.t_med, p.t_high, p.t_crit);
      if (!vniAboveMa50 && cntDd >= 4) targetExposure = Math.min(targetExposure, 0.25);
      else if (!vniAboveMa20 && cntDd >= 5) targetExposure = Math.min(targetExposure, 0.4);
    }
    if (isEuphoriaTop) targetExposure = Math.min(targetExposure, 0.5);
    if (canBottomFish) targetExposure = Math.max(targetExposure, 0.6);

    // 4. EOD Mark-to-market, Dynamic Stop updates & Exit Signals
    let activeHoldingsVal = 0;
    let pendingHoldingsVal = 0;
    const deferredFullExitSyms = new Set(queuedSells.filter((o) => o.isFullExit).map((o) => o.sym));
    const eodExitOrders: {
      sym: string;
      price: number;
      qty: number;
      isFullExit: boolean;
      isPartialTp: boolean;
      reason: string;
      notePrefix: string;
    }[] = [];

    for (const [sym, pos] of holdings.entries()) {
      const sd = ctx.dataMap.get(sym);
      const idx = sd?.dateToIdx.get(currentDate);
      if (!sd || idx === undefined) {
        activeHoldingsVal += pos.qty * pos.lastPrice * 1000;
        continue;
      }
      const currPrice = sd.bars[idx].close;
      pos.lastPrice = currPrice;
      if (currPrice > pos.highestClose) pos.highestClose = currPrice;
      activeHoldingsVal += pos.qty * currPrice * 1000;

      if (deferredFullExitSyms.has(sym)) continue;

      const pctPnl = (currPrice - pos.effectiveCostPrice) / pos.effectiveCostPrice;
      const daysHeld = diffCalendarDays(pos.date, currentDate);
      const sessionsHeld = dayIdx - pos.buyDayIdx;

      if (p.use_power_play && !pos.isPowerPlay && !pos.isBottomBet) {
        if (pctPnl >= 0.2 && sessionsHeld <= 15) pos.isPowerPlay = true;
      }

      if (!pos.isBottomBet) {
        if (useBreakeven && pctPnl >= breakevenTriggerPct && pos.activeStopPrice < pos.effectiveCostPrice) {
          pos.activeStopPrice = pos.effectiveCostPrice;
          pos.stopLabel = 'Dừng lỗ hòa vốn';
        }
        if (useTrailingStop && pos.highestClose > pos.effectiveCostPrice * 1.02) {
          let trailLine = 0;
          if (trailingMode === 'atr') {
            const atrVal = sd.atr14[idx];
            if (atrVal && atrVal > 0) trailLine = pos.highestClose - trailingValue * atrVal;
          } else {
            trailLine = pos.highestClose * (1 - trailingValue);
          }
          if (trailLine > pos.activeStopPrice) {
            pos.activeStopPrice = trailLine;
            pos.stopLabel =
              trailingMode === 'atr'
                ? `Trailing Stop (${trailingValue.toFixed(1)}×ATR)`
                : `Trailing Stop (-${(trailingValue * 100).toFixed(1)}%)`;
          }
        }
      }

      const ppNote = pos.isPowerPlay ? ' [PP]' : '';
      const baseNote = `${pos.vcpTag}${ppNote}`.trim();

      if (pos.isBottomBet) {
        let reason: string | null = null;
        if (pctPnl <= -0.05) reason = `Cắt lỗ Bắt đáy (${(pctPnl * 100).toFixed(1)}%)`;
        else if (pctPnl >= 0.15) reason = `Chốt lời Bắt đáy (+${(pctPnl * 100).toFixed(1)}%)`;
        else if (sd.ma10[idx] !== null && currPrice < sd.ma10[idx]! && daysHeld >= 3) {
          reason = `Gãy MA10 Bắt đáy (${pctPnl >= 0 ? '+' : ''}${(pctPnl * 100).toFixed(1)}%)`;
        }
        if (reason) {
          eodExitOrders.push({
            sym,
            price: currPrice,
            qty: pos.qty,
            isFullExit: true,
            isPartialTp: false,
            reason,
            notePrefix: baseNote,
          });
        }
      } else {
        if (currPrice <= pos.activeStopPrice) {
          eodExitOrders.push({
            sym,
            price: currPrice,
            qty: pos.qty,
            isFullExit: true,
            isPartialTp: false,
            reason: `${pos.stopLabel} (${pctPnl >= 0 ? '+' : ''}${(pctPnl * 100).toFixed(1)}%)`,
            notePrefix: baseNote,
          });
        } else if (isEuphoriaTop && pctPnl >= 0.12 && sd.ma10[idx] !== null && currPrice < sd.ma10[idx]!) {
          eodExitOrders.push({
            sym,
            price: currPrice,
            qty: pos.qty,
            isFullExit: true,
            isPartialTp: false,
            reason: `Bán Đỉnh Hưng Phấn <MA10 (+${(pctPnl * 100).toFixed(1)}%)`,
            notePrefix: baseNote,
          });
        } else if (p.use_take_profit && pctPnl >= p.take_profit && !pos.isPowerPlay && !pos.partialTpDone) {
          const wantPartial = partialTpRatio < 0.999 && pos.qty >= BACKTEST_LOT_SIZE * 2;
          if (wantPartial) {
            const rawPartial = floorToLot(pos.qty * partialTpRatio);
            const partialQty = Math.max(
              BACKTEST_LOT_SIZE,
              Math.min(pos.qty - BACKTEST_LOT_SIZE, rawPartial)
            );
            eodExitOrders.push({
              sym,
              price: currPrice,
              qty: partialQty,
              isFullExit: false,
              isPartialTp: true,
              reason: `Chốt lời từng phần (+${(pctPnl * 100).toFixed(1)}%)`,
              notePrefix: 'Chốt từng phần',
            });
          } else {
            eodExitOrders.push({
              sym,
              price: currPrice,
              qty: pos.qty,
              isFullExit: true,
              isPartialTp: false,
              reason: `Chốt lời mục tiêu (+${(pctPnl * 100).toFixed(1)}%)`,
              notePrefix: baseNote,
            });
          }
        } else {
          const useMa50Trail = pos.isPowerPlay && daysHeld < 56;
          const maExitSeries = getStockMa(sd, p.ma_exit);
          const trendLine = useMa50Trail ? sd.ma50[idx] : maExitSeries[idx];
          if (trendLine !== null && currPrice < trendLine) {
            const exitName = useMa50Trail ? 'MA50 (PP)' : `MA${p.ma_exit}`;
            eodExitOrders.push({
              sym,
              price: currPrice,
              qty: pos.qty,
              isFullExit: true,
              isPartialTp: false,
              reason: `Gãy ${exitName} (${pctPnl >= 0 ? '+' : ''}${(pctPnl * 100).toFixed(1)}%)`,
              notePrefix: baseNote,
            });
          }
        }
      }
    }

    for (const item of pendingStocks) {
      const sd = ctx.dataMap.get(item.sym);
      const idx = sd?.dateToIdx.get(currentDate);
      const px = sd && idx !== undefined ? sd.bars[idx].close : item.fillPrice;
      pendingHoldingsVal += item.qty * px * 1000;
    }

    const plannedExitVal = new Map<string, number>();
    const plannedFullExitSyms = new Set<string>(deferredFullExitSyms);

    for (const ord of eodExitOrders) {
      soldOrTrimmedToday.add(ord.sym);
      if (executionMode === 'same_close') {
        const pos = holdings.get(ord.sym);
        if (!pos) continue;
        const fillSellPx = ord.price * (1 - slippageRate);
        const sold = execSell(
          ord.sym,
          pos,
          ord.qty,
          ord.isFullExit,
          ord.isPartialTp,
          fillSellPx,
          ord.reason,
          ord.notePrefix,
          dayIdx,
          fmtDate
        );
        activeHoldingsVal -= sold * ord.price * 1000;
      } else if (dayIdx + 1 < totalDays) {
        queuedSells.push({
          sym: ord.sym,
          qty: ord.qty,
          isFullExit: ord.isFullExit,
          isPartialTp: ord.isPartialTp,
          reason: ord.reason,
          notePrefix: ord.notePrefix,
        });
        plannedExitVal.set(ord.sym, (plannedExitVal.get(ord.sym) || 0) + ord.qty * ord.price * 1000);
        if (ord.isFullExit) plannedFullExitSyms.add(ord.sym);
      }
    }

    // 5. Exposure Trim (sellable holdings only, rounded to lot 100)
    let totalStockVal = activeHoldingsVal + pendingHoldingsVal;
    let pendingCashVal = pendingCash.reduce((acc, x) => acc + x.amount, 0);
    let totalNav = cash + pendingCashVal + totalStockVal;
    const targetEquityVal = totalNav * targetExposure;

    let projectedExitTotal = 0;
    for (const v of plannedExitVal.values()) projectedExitTotal += v;
    const projectedStockVal = Math.max(0, totalStockVal - projectedExitTotal);

    if (p.use_dd_shield && projectedStockVal > targetEquityVal * 1.05 && activeHoldingsVal > 0) {
      let sellableVal = 0;
      for (const [sym, pos] of holdings.entries()) {
        if (plannedFullExitSyms.has(sym)) continue;
        if (targetExposure > 0 && pos.isPowerPlay) continue;
        const alreadyQueuedVal = plannedExitVal.get(sym) || 0;
        const remVal = Math.max(0, pos.qty * pos.lastPrice * 1000 - alreadyQueuedVal);
        sellableVal += remVal;
      }

      const excessVal = projectedStockVal - targetEquityVal;
      if (sellableVal > 0 && excessVal > 0) {
        const trimFraction = targetExposure === 0 ? 1 : Math.min(1, excessVal / sellableVal);
        const trimReason = isEuphoriaTop
          ? 'Bán Đỉnh Hưng Phấn'
          : `Hạ Tỷ Trọng PP (Risk=${riskScore.toFixed(1)})`;

        for (const [sym, pos] of [...holdings.entries()]) {
          if (plannedFullExitSyms.has(sym)) continue;
          if (targetExposure > 0 && pos.isPowerPlay) continue;

          const alreadyQueuedQty =
            executionMode === 'next_open'
              ? queuedSells.filter((o) => o.sym === sym).reduce((acc, o) => acc + o.qty, 0)
              : 0;
          const availQty = Math.max(0, pos.qty - alreadyQueuedQty);
          if (availQty < BACKTEST_LOT_SIZE) continue;

          const isFullTrim = trimFraction >= 0.999;
          const sellQty = isFullTrim ? availQty : floorToLot(availQty * trimFraction);
          if (sellQty <= 0) continue;

          soldOrTrimmedToday.add(sym);
          if (executionMode === 'same_close') {
            const fillSellPx = pos.lastPrice * (1 - slippageRate);
            const sold = execSell(
              sym,
              pos,
              sellQty,
              isFullTrim,
              false,
              fillSellPx,
              trimReason,
              '',
              dayIdx,
              fmtDate
            );
            totalStockVal -= sold * pos.lastPrice * 1000;
            activeHoldingsVal -= sold * pos.lastPrice * 1000;
          } else if (dayIdx + 1 < totalDays) {
            queuedSells.push({
              sym,
              qty: sellQty,
              isFullExit: isFullTrim,
              isPartialTp: false,
              reason: trimReason,
              notePrefix: '',
            });
            if (isFullTrim) plannedFullExitSyms.add(sym);
          }
        }
      }
    }

    // 6. Entries
    const currentSymbols = new Set<string>([
      ...holdings.keys(),
      ...pendingStocks.map((x) => x.sym),
    ]);
    const excludedForEntry = new Set<string>([
      ...currentSymbols,
      ...soldOrTrimmedToday,
    ]);
    const allowNormalVcpBuy = !isEuphoriaTop && vniAboveMa20 && targetExposure >= 0.5;
    const minBuyCashThreshold = Math.min(10_000_000, Math.max(1_000_000, totalNav * 0.02));

    if (
      (allowNormalVcpBuy || canBottomFish) &&
      projectedStockVal < targetEquityVal &&
      currentSymbols.size < p.max_positions &&
      cash >= minBuyCashThreshold
    ) {
      const allowedSectors = dailyTopSectors ? dailyTopSectors.get(currentDate) || new Set<string>() : null;
      const secCounts = new Map<string, number>();
      for (const s of currentSymbols) {
        const sec = ctx.industryMap[s] || 'Khác';
        secCounts.set(sec, (secCounts.get(sec) || 0) + 1);
      }

      const candidates: {
        sym: string;
        score: number;
        price: number;
        sec: string;
        rs: number;
        tradeTag: string;
        isBotBet: boolean;
        atr14: number | null;
      }[] = [];

      for (const sym of tradableSymbols) {
        if (excludedForEntry.has(sym)) continue;
        const sec = ctx.industryMap[sym] || 'Khác';
        if ((secCounts.get(sec) || 0) >= p.max_per_sector) continue;

        const sd = ctx.dataMap.get(sym)!;
        const idx = sd.dateToIdx.get(currentDate);
        if (idx === undefined) continue;

        const c = sd.bars[idx].close;
        const vol = sd.bars[idx].volume;
        const volMa20 = sd.volMa20[idx] ?? 0;
        const volMa10 = sd.volMa10[idx] ?? 0;
        const rs = sd.rsByDate.get(currentDate) ?? 0;

        if (vol < p.min_vol || volMa20 <= 0 || c <= 0) continue;

        if (allowNormalVcpBuy) {
          if (allowedSectors && !allowedSectors.has(sec)) continue;
          if (vol / volMa20 < p.vol_mult || sd.closePos[idx] < 0.5) continue;

          const m50 = sd.ma50[idx];
          const m150 = sd.ma150[idx];
          const m200 = sd.ma200[idx];
          const m200_20 = sd.ma200_20d[idx];
          const pBot = sd.pctFromBottom[idx] ?? 0;
          const pPeak = sd.pctFromPeak[idx] ?? -100;

          if (
            m50 !== null &&
            m150 !== null &&
            m200 !== null &&
            m200_20 !== null &&
            c > m50 &&
            m50 > m150 &&
            m150 > m200 &&
            m200 > m200_20 &&
            pBot >= 25.0 &&
            pPeak >= -25.0 &&
            rs >= p.min_rs
          ) {
            const vcpRes = getCachedVcp(ctx, sym, sd, idx, currentDate);
            let isValidVcpBuy = false;
            let tradeTag = 'Stage2 Trend';
            let priority = 1;

            if (vcpRes && vcpRes.pct_from_pivot >= -1.5 && vcpRes.pct_from_pivot <= p.max_pivot_pct) {
              isValidVcpBuy = true;
              priority = 3;
              const rStr = vcpRes.ranges.map((x) => `${Math.round(x)}%`).join('->');
              tradeTag = `VCP ${vcpRes.num_contractions}T (${rStr})`;
            }

            if (p.entry_mode === 0 && !isValidVcpBuy) continue;
            if (p.entry_mode === 1 && !isValidVcpBuy) {
              let prevHigh20 = -Infinity;
              const start20 = Math.max(0, idx - 20);
              for (let k = start20; k < idx; k++) {
                if (sd.bars[k].close > prevHigh20) prevHigh20 = sd.bars[k].close;
              }
              if (prevHigh20 === -Infinity || c <= prevHigh20) continue;
              tradeTag = 'Stage2 Breakout 20D';
              priority = 2;
            }

            candidates.push({
              sym,
              score: priority * 1000 + rs * 5 + vol / volMa20,
              price: c,
              sec,
              rs,
              tradeTag,
              isBotBet: false,
              atr14: sd.atr14[idx],
            });
          }
        } else if (canBottomFish) {
          if (
            rs >= Math.max(65, p.min_rs - 5) &&
            sd.pct[idx] >= 2.5 &&
            sd.closePos[idx] >= 0.6 &&
            sd.ma10[idx] !== null &&
            c > sd.ma10[idx]! &&
            volMa10 > 0 &&
            vol / volMa10 >= 1.2
          ) {
            candidates.push({
              sym,
              score: 500 + rs * 5 + vol / volMa10,
              price: c,
              sec,
              rs,
              tradeTag: `Bắt Đáy Hoảng Loạn (MA200=${Math.round(pctAbove200)}%)`,
              isBotBet: true,
              atr14: sd.atr14[idx],
            });
          }
        }
      }

      candidates.sort((a, b) => b.score - a.score);
      let buyPow = targetEquityVal - projectedStockVal;
      const slots = p.max_positions - currentSymbols.size;
      let openedCount = 0;

      for (let i = 0; i < candidates.length && openedCount < slots; i++) {
        if (buyPow < minBuyCashThreshold || cash < minBuyCashThreshold) break;
        const cand = candidates[i];
        if ((secCounts.get(cand.sec) || 0) >= p.max_per_sector) continue;

        if (executionMode === 'same_close') {
          const fillBuyPx = cand.price * (1 + slippageRate);
          const res = execBuy(
            cand,
            fillBuyPx,
            totalNav,
            buyPow,
            dayIdx,
            currentDate,
            fmtDate,
            'ATC'
          );
          if (res.qty > 0) {
            openedCount++;
            if (tPlus === 0) activeHoldingsVal += res.notional;
            else pendingHoldingsVal += res.notional;
            totalStockVal += res.notional;
            buyPow -= res.notional * (1 + buyFeeRate);
            secCounts.set(cand.sec, (secCounts.get(cand.sec) || 0) + 1);
          }
        } else if (dayIdx + 1 < totalDays) {
          queuedBuyTargetExposure = targetExposure;
          queuedBuys.push({
            sym: cand.sym,
            sec: cand.sec,
            score: cand.score,
            rs: cand.rs,
            tradeTag: cand.tradeTag,
            isBotBet: cand.isBotBet,
            signalAtr14: cand.atr14,
          });
          openedCount++;
          secCounts.set(cand.sec, (secCounts.get(cand.sec) || 0) + 1);
        }
      }
    }

    pendingCashVal = pendingCash.reduce((acc, x) => acc + x.amount, 0);
    totalStockVal = activeHoldingsVal + pendingHoldingsVal;
    totalNav = cash + pendingCashVal + totalStockVal;
    lastNav = totalNav;
    if (totalNav > peakNav) peakNav = totalNav;
    const ddNow = peakNav > 0 ? ((totalNav - peakNav) / peakNav) * 100 : 0;
    if (ddNow < maxDd) maxDd = ddNow;

    if (includeHistory) {
      const actualExposurePct = totalNav > 0 ? (totalStockVal / totalNav) * 100 : 0;
      const [y, m, d] = currentDate.split('-');
      equityHistory.push({
        date: currentDate,
        label: `${d}/${m}/${y.slice(2)}`,
        nav: totalNav,
        exposure: actualExposurePct,
        breadth200: pctAbove200,
        risk: riskScore,
        isPanic: isPanicZoneToday,
        isClimax: isEuphoriaTop,
      });

      const holdStrs: string[] = [];
      const seenBase = new Set<string>();
      for (const [s, h] of holdings.entries()) {
        const tag = h.isBottomBet ? '(Đáy)' : h.isPowerPlay ? '(PP)' : '';
        holdStrs.push(`${s}${tag}`);
        seenBase.add(s);
      }
      for (const ps of pendingStocks) {
        if (!seenBase.has(ps.sym)) {
          holdStrs.push(`${ps.sym}(T+)`);
          seenBase.add(ps.sym);
        }
      }
      holdStrs.sort();

      dailySnapshots.push({
        date: fmtDate,
        totalNav: Math.round(totalNav),
        cash: Math.round(cash),
        pendingCash: Math.round(pendingCashVal),
        stockVal: Math.round(totalStockVal),
        riskScore: Number(riskScore.toFixed(1)),
        pctAboveMa200: Number(pctAbove200.toFixed(1)),
        holdings: holdStrs.join(', '),
      });
    }
  }

  const finalNav = includeHistory && equityHistory.length ? equityHistory[equityHistory.length - 1].nav : lastNav;
  const profit = finalNav - initialCapital;
  const calDays = diffCalendarDays(allDates[0], allDates[allDates.length - 1]);
  const cagr = calDays > 0 && initialCapital > 0 && finalNav > 0 ? Math.pow(finalNav / initialCapital, 365 / calDays) - 1 : 0;

  const completedRoundTrips = [...roundTrips.values()].filter((rt) => rt.soldQty >= rt.boughtQty && rt.boughtQty > 0);
  const partialOnlyTrips = [...roundTrips.values()].filter((rt) => rt.soldQty > 0 && rt.soldQty < rt.boughtQty);
  const evalTrips = completedRoundTrips.length > 0 ? completedRoundTrips : partialOnlyTrips;
  const winTrips = evalTrips.filter((rt) => rt.realizedPnl > 0).length;
  const winRate = evalTrips.length > 0 ? (winTrips / evalTrips.length) * 100 : 0;

  return {
    stats: {
      initial: initialCapital,
      final: finalNav,
      profit,
      profitPct: initialCapital > 0 ? (profit / initialCapital) * 100 : 0,
      maxDd,
      totalTrades: evalTrips.length,
      winRate,
      cagr: cagr * 100,
    },
    equity: equityHistory,
    trades: [...tradesHistory].reverse(),
    closed: [...closedTrades].reverse(),
    snapshots: [...dailySnapshots].reverse(),
  };
}

export function runHybridBacktest(
  rawMap: Record<string, OhlcvBar[]>,
  p: BacktestParams,
  industryMap: Record<string, string> = HARDCODED_HOSE_INDUSTRIES_MAPPING,
  pennySet?: Set<string>
) {
  const ctx = prepareBacktestContext(rawMap, industryMap, pennySet);
  return runHybridBacktestPrepared(ctx, p, { includeHistory: true });
}

export function runBacktestGridOptimize(
  rawMap: Record<string, OhlcvBar[]>,
  baseParams: BacktestParams,
  spec: BacktestOptimizeSpec = {},
  industryMap: Record<string, string> = HARDCODED_HOSE_INDUSTRIES_MAPPING,
  pennySet?: Set<string>
): BacktestOptimizeResult {
  const t0 = Date.now();
  const inSamplePct = Math.max(50, Math.min(85, Math.round(spec.inSamplePct ?? 70)));
  const objective: BacktestOptimizeObjective = spec.objective ?? 'calmar';
  const maxCombos = Math.max(1, Math.min(64, Math.round(spec.maxCombos ?? 64)));

  const ctx = prepareBacktestContext(rawMap, industryMap, pennySet);
  const fullDates = ctx.allDatesAll.filter((d) => d >= baseParams.start_date && d <= baseParams.end_date);

  if (fullDates.length < 40) {
    return {
      splitDate: '',
      isStart: baseParams.start_date,
      isEnd: baseParams.end_date,
      oosStart: '',
      oosEnd: '',
      isDays: fullDates.length,
      oosDays: 0,
      inSamplePct,
      objective,
      totalCombos: 0,
      elapsedMs: Date.now() - t0,
      results: [],
      error: 'Cần tối thiểu 40 phiên giao dịch trong khoảng thời gian để chia kiểm định In-Sample / Out-of-Sample.',
    };
  }

  const splitIdx = Math.max(20, Math.min(fullDates.length - 20, Math.floor((fullDates.length * inSamplePct) / 100)));
  const isStart = fullDates[0];
  const isEnd = fullDates[splitIdx - 1];
  const oosStart = fullDates[splitIdx];
  const oosEnd = fullDates[fullDates.length - 1];

  const stopLossList = (spec.stopLossList?.length ? spec.stopLossList : [baseParams.stop_loss]).map((v) =>
    v > 1 ? v / 100 : v
  );
  const maExitList = spec.maExitList?.length ? spec.maExitList : [baseParams.ma_exit];
  const minRsList = spec.minRsList?.length ? spec.minRsList : [baseParams.min_rs];
  const maxPositionsList = spec.maxPositionsList?.length ? spec.maxPositionsList : [baseParams.max_positions];
  const sizingModeList: BacktestSizingMode[] = spec.sizingModeList?.length
    ? spec.sizingModeList
    : [baseParams.sizing_mode ?? 'equal'];

  const combos: {
    stop_loss: number;
    ma_exit: number;
    min_rs: number;
    max_positions: number;
    sizing_mode: BacktestSizingMode;
  }[] = [];

  for (const sl of stopLossList) {
    for (const ma of maExitList) {
      for (const rs of minRsList) {
        for (const mp of maxPositionsList) {
          for (const sm of sizingModeList) {
            if (combos.length >= maxCombos) break;
            combos.push({ stop_loss: sl, ma_exit: ma, min_rs: rs, max_positions: mp, sizing_mode: sm });
          }
        }
      }
    }
  }

  const toMetrics = (res: ReturnType<typeof runHybridBacktestPrepared>): BacktestOptimizeMetrics => {
    if (!res) {
      return { profit: 0, profitPct: 0, cagr: 0, maxDd: 0, winRate: 0, totalTrades: 0, calmar: 0 };
    }
    const { profit, profitPct, cagr, maxDd, winRate, totalTrades } = res.stats;
    const calmar = maxDd < -0.5 ? cagr / Math.abs(maxDd) : cagr;
    return {
      profit: Math.round(profit),
      profitPct: Number(profitPct.toFixed(2)),
      cagr: Number(cagr.toFixed(2)),
      maxDd: Number(maxDd.toFixed(2)),
      winRate: Number(winRate.toFixed(1)),
      totalTrades,
      calmar: Number(calmar.toFixed(2)),
    };
  };

  const rows: BacktestOptimizeRow[] = [];

  for (const c of combos) {
    const isRes = runHybridBacktestPrepared(
      ctx,
      {
        ...baseParams,
        stop_loss: c.stop_loss,
        ma_exit: c.ma_exit,
        min_rs: c.min_rs,
        max_positions: c.max_positions,
        sizing_mode: c.sizing_mode,
        start_date: isStart,
        end_date: isEnd,
      },
      { includeHistory: false }
    );
    const oosRes = runHybridBacktestPrepared(
      ctx,
      {
        ...baseParams,
        stop_loss: c.stop_loss,
        ma_exit: c.ma_exit,
        min_rs: c.min_rs,
        max_positions: c.max_positions,
        sizing_mode: c.sizing_mode,
        start_date: oosStart,
        end_date: oosEnd,
      },
      { includeHistory: false }
    );

    const isM = toMetrics(isRes);
    const oosM = toMetrics(oosRes);

    let score = isM.calmar;
    if (objective === 'cagr') score = isM.cagr;
    else if (objective === 'profit') score = isM.profitPct;
    if (isM.totalTrades < 3) score -= 1000;

    let stability: BacktestOptimizeRow['stability'] = 'Trung bình';
    if (isM.totalTrades < 3 || oosM.totalTrades < 1) {
      stability = 'Ít lệnh';
    } else if (oosM.profitPct > 0 && (isM.cagr <= 0 || oosM.cagr >= isM.cagr * 0.4)) {
      stability = 'Bền vững';
    } else if (oosM.profitPct <= 0) {
      stability = 'Nguy cơ quá khớp';
    }

    rows.push({
      rank: 0,
      params: {
        stopLossPct: Number((c.stop_loss * 100).toFixed(1)),
        maExit: c.ma_exit,
        minRs: c.min_rs,
        maxPositions: c.max_positions,
        sizingMode: c.sizing_mode,
      },
      inSample: isM,
      outOfSample: oosM,
      stability,
      score: Number(score.toFixed(2)),
    });
  }

  rows.sort((a, b) => b.score - a.score);
  const topRows = rows.slice(0, 25).map((r, idx) => ({ ...r, rank: idx + 1 }));

  return {
    splitDate: oosStart,
    isStart,
    isEnd,
    oosStart,
    oosEnd,
    isDays: splitIdx,
    oosDays: fullDates.length - splitIdx,
    inSamplePct,
    objective,
    totalCombos: combos.length,
    elapsedMs: Date.now() - t0,
    results: topRows,
  };
}
