import { HARDCODED_HOSE_INDUSTRIES_MAPPING, isPennyStock } from '../src/shared/constants.ts';
import { addDaysToDateStr, type OhlcvBar } from './ssiClient.ts';

// ==============================================================================
// HIGH-PERFORMANCE O(N) TYPED-ARRAY CORE INDICATORS
// ==============================================================================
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

// Monotonic decreasing deque: strictly O(N) regardless of window size (e.g. 252)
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

// Monotonic increasing deque: strictly O(N) regardless of window size (e.g. 252)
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

export function formatDdMm(dateStr: string): string {
  const [, m, d] = dateStr.split('-');
  return `${d}/${m}`;
}

export function formatDdMmYyyy(dateStr: string): string {
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

export function isoToEpochDay(isoDate: string): number {
  return Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / 86_400_000);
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

// Zero-allocation VCP detector operating directly on flat TypedArrays [startIdx..endIdx]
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
  // kind: 1 = peak, 0 = valley
  const swingKind = new Uint8Array(len + 1);
  const swingVal = new Float64Array(len + 1);
  let sLen = 0;

  let currentMode = 1; // peak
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
          status = '🟢 Điểm Mua Chuẩn (<= 5%)';
        } else if (pctFromPivot > 5.0) {
          status = `⚠️ Quá Điểm Mua (+${pctFromPivot.toFixed(1)}%)`;
        } else {
          status = `⏳ Chờ Pivot (${pctFromPivot.toFixed(1)}%)`;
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

  // Fast binary search when bars are sorted by date (standard invariant)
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
  // Only materialize trailing slice needed for rollingMax(lookback), volMa10(10), and prev bar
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

  // Precompute suffix future max close in O(window) instead of O(window^2)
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
// Fast zero-object in-place index sort by Float64 values (insertion + iterative quicksort)
function sortIndicesByF64(order: Int32Array, vals: Float64Array, n: number): void {
  if (n <= 1) return;
  const stackLo = new Int32Array(64);
  const stackHi = new Int32Array(64);
  let top = 0;
  stackLo[0] = 0;
  stackHi[0] = n - 1;
  top = 1;

  while (top > 0) {
    top--;
    const lo = stackLo[top];
    const hi = stackHi[top];
    if (hi - lo <= 16) {
      for (let i = lo + 1; i <= hi; i++) {
        const keyIdx = order[i];
        const keyVal = vals[keyIdx];
        let j = i - 1;
        while (j >= lo && vals[order[j]] > keyVal) {
          order[j + 1] = order[j];
          j--;
        }
        order[j + 1] = keyIdx;
      }
      continue;
    }

    const mid = (lo + hi) >>> 1;
    const pivotVal = vals[order[mid]];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (vals[order[i]] < pivotVal) i++;
      while (vals[order[j]] > pivotVal) j--;
      if (i <= j) {
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
        i++;
        j--;
      }
    }
    if (lo < j) {
      stackLo[top] = lo;
      stackHi[top] = j;
      top++;
    }
    if (i < hi) {
      stackLo[top] = i;
      stackHi[top] = hi;
      top++;
    }
  }
}

export function percentileRanksInto(
  vals: Float64Array,
  count: number,
  orderBuf: Int32Array,
  outRanks: Uint8Array | Float64Array
): void {
  for (let i = 0; i < count; i++) {
    orderBuf[i] = i;
    if (!Number.isFinite(vals[i])) vals[i] = -Infinity;
  }
  sortIndicesByF64(orderBuf, vals, count);

  let idx = 0;
  while (idx < count) {
    let end = idx;
    const v = vals[orderBuf[idx]];
    while (end + 1 < count && vals[orderBuf[end + 1]] === v) end++;
    const avgRank1Based = (idx + 1 + (end + 1)) / 2;
    const rs = Math.min(99, Math.max(1, Math.floor((avgRank1Based / count) * 99) + 1));
    for (let k = idx; k <= end; k++) {
      outRanks[orderBuf[k]] = rs;
    }
    idx = end + 1;
  }
}

function percentileRanks(values: (number | null)[]): number[] {
  const n = values.length;
  if (n === 0) return [];
  const vals = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = values[i];
    vals[i] = v !== null && Number.isFinite(v) ? v : -Infinity;
  }
  const order = new Int32Array(n);
  const outU8 = new Uint8Array(n);
  percentileRanksInto(vals, n, order, outU8);
  const ranks = new Array<number>(n);
  for (let i = 0; i < n; i++) ranks[i] = outU8[i];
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
  minRs = 70,
  industryMap: Record<string, string> = HARDCODED_HOSE_INDUSTRIES_MAPPING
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
        industry: industryMap[r.symbol] || 'Khác',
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

    // Build compact diagnostic object (last 150 bars)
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

  // Market breadth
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
// 4. HYBRID BACKTEST ENGINE & GRID SEARCH (OUT-OF-SAMPLE) OPTIMIZER (TYPED-ARRAY SOA)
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

export interface BacktestOptimizeCombo {
  stop_loss: number;
  ma_exit: number;
  min_rs: number;
  max_positions: number;
  sizing_mode: BacktestSizingMode;
}

export const BACKTEST_LOT_SIZE = 100;

export function floorToLot(qty: number, lotSize = BACKTEST_LOT_SIZE): number {
  if (!Number.isFinite(qty) || qty <= 0 || lotSize <= 0) return 0;
  return Math.floor(Math.floor(qty) / lotSize) * lotSize;
}

function allocSharedBuffer(byteLength: number): ArrayBufferLike {
  if (typeof SharedArrayBuffer !== 'undefined') {
    return new SharedArrayBuffer(byteLength);
  }
  return new ArrayBuffer(byteLength);
}

function computeAtrF64(
  highs: Float64Array,
  lows: Float64Array,
  closes: Float64Array,
  period: number,
  trScratch: Float64Array,
  out: Float64Array
): void {
  const n = closes.length;
  for (let i = 0; i < n; i++) {
    const h = highs[i];
    const l = lows[i];
    if (i === 0) {
      const diff = h - l;
      trScratch[i] = diff > 0 ? diff : 0;
    } else {
      const pc = closes[i - 1];
      const d1 = h - l;
      const d2 = Math.abs(h - pc);
      const d3 = Math.abs(l - pc);
      let m = d1 > d2 ? d1 : d2;
      if (d3 > m) m = d3;
      trScratch[i] = m;
    }
  }
  rollingMeanF64(trScratch.subarray(0, n), period, Math.min(period, 5), out);
}

function isLockedCeilingPx(openPx: number, lowPx: number, prevClose: number): boolean {
  if (prevClose <= 0 || openPx <= 0) return false;
  return (openPx - prevClose) / prevClose >= 0.065 && lowPx >= openPx * 0.999;
}

function isLockedFloorPx(openPx: number, highPx: number, prevClose: number): boolean {
  if (prevClose <= 0 || openPx <= 0) return false;
  return (openPx - prevClose) / prevClose <= -0.065 && highPx <= openPx * 1.001;
}

const F64_SERIES_PER_STOCK = 19;

export interface BtStockData {
  sym: string;
  symId: number;
  secId: number;
  secName: string;
  len: number;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
  pct: Float64Array;
  closePos: Float64Array;
  ma10: Float64Array;
  ma20: Float64Array;
  ma50: Float64Array;
  ma150: Float64Array;
  ma200: Float64Array;
  ma200_20d: Float64Array;
  atr14: Float64Array;
  volMa10: Float64Array;
  volMa20: Float64Array;
  pctFromPeak: Float64Array;
  pctFromBottom: Float64Array;
  prevHigh20: Float64Array;
  barEpochDays: Int32Array;
  barIdxByGlobalDay: Int32Array;
  rsByBar: Uint8Array;
  isBottoming: Uint8Array;
  stage2BaseMask: Uint8Array;
  maCache: Map<number, Float64Array>;
}

export interface BacktestDdSeries {
  ddArr: Int32Array;
  riskArr: Float64Array;
}

export interface BacktestPreparedContext {
  stocks: BtStockData[];
  symToId: Map<string, number>;
  vnindexId: number;
  nonIndexIds: Int32Array;
  allDatesAll: string[];
  globalEpochDays: Int32Array;
  globalFmtDates: string[];
  globalLabels: string[];
  sectors: string[];
  sectorToId: Map<string, number>;
  breadthPctAbove200: Float64Array;
  breadthPctBottoming: Float64Array;
  breadthPeak10: Float64Array;
  breadthPrevPctAbove200: Float64Array;
  industryMap: Record<string, string>;
  pennySet?: Set<string>;
  ddCache: Map<string, BacktestDdSeries>;
  topSectorsCache: Map<number, Uint8Array>;
  vcpCache: Map<number, VcpResult | null>;
  // Backing contiguous slabs for zero-copy SharedArrayBuffer transfer to worker_threads
  f64Slab: ArrayBufferLike;
  i32Slab: ArrayBufferLike;
  u8Slab: ArrayBufferLike;
  stockMeta: {
    sym: string;
    symId: number;
    secId: number;
    secName: string;
    len: number;
    f64ElemOffset: number;
    i32BarOffset: number;
    i32DayOffset: number;
    u8Offset: number;
  }[];
  breadthBuf: ArrayBufferLike;
  epochBuf: ArrayBufferLike;
}

export interface SerializedBacktestContext {
  f64Slab: ArrayBufferLike;
  i32Slab: ArrayBufferLike;
  u8Slab: ArrayBufferLike;
  breadthBuf: ArrayBufferLike;
  epochBuf: ArrayBufferLike;
  stockMeta: BacktestPreparedContext['stockMeta'];
  vnindexId: number;
  nonIndexIds: Int32Array;
  allDatesAll: string[];
  sectors: string[];
  ddKey: string;
  ddBuf: ArrayBufferLike;
  ddRiskBuf: ArrayBufferLike;
  topSectorsKey: number | null;
  topSectorsBuf: ArrayBufferLike | null;
}

function getStockMaF64(sd: BtStockData, period: number): Float64Array {
  const cleanP = Math.max(2, Math.round(period));
  if (cleanP === 10) return sd.ma10;
  if (cleanP === 20) return sd.ma20;
  if (cleanP === 50) return sd.ma50;
  if (cleanP === 150) return sd.ma150;
  if (cleanP === 200) return sd.ma200;
  let cached = sd.maCache.get(cleanP);
  if (!cached) {
    cached = rollingMeanF64(sd.close, cleanP, Math.min(cleanP, 10));
    sd.maCache.set(cleanP, cached);
  }
  return cached;
}

export function prepareBacktestContext(
  rawMap: Record<string, OhlcvBar[]>,
  industryMap: Record<string, string> = HARDCODED_HOSE_INDUSTRIES_MAPPING,
  pennySet?: Set<string>
): BacktestPreparedContext {
  const validEntries: { sym: string; bars: OhlcvBar[] }[] = [];
  const allDateSet = new Set<string>();
  let totalBars = 0;

  for (const [sym, rawBars] of Object.entries(rawMap)) {
    if (!rawBars || rawBars.length < 60) continue;
    // Check if already sorted by t to avoid unnecessary copies/sorts
    let sorted = true;
    for (let i = 1; i < rawBars.length; i++) {
      if (rawBars[i].t < rawBars[i - 1].t) {
        sorted = false;
        break;
      }
    }
    const bars = sorted ? rawBars : [...rawBars].sort((a, b) => a.t - b.t);
    validEntries.push({ sym, bars });
    totalBars += bars.length;
    for (let i = 0; i < bars.length; i++) {
      allDateSet.add(bars[i].date);
    }
  }

  const allDatesAll = [...allDateSet].sort();
  const numGlobalDays = allDatesAll.length;
  const globalDateToIdx = new Map<string, number>();
  const epochBuf = allocSharedBuffer(numGlobalDays * 4);
  const globalEpochDays = new Int32Array(epochBuf);
  const globalFmtDates = new Array<string>(numGlobalDays);
  const globalLabels = new Array<string>(numGlobalDays);

  for (let g = 0; g < numGlobalDays; g++) {
    const d = allDatesAll[g];
    globalDateToIdx.set(d, g);
    globalEpochDays[g] = isoToEpochDay(d);
    const y = d.slice(0, 4);
    const m = d.slice(5, 7);
    const day = d.slice(8, 10);
    globalFmtDates[g] = `${day}/${m}/${y}`;
    globalLabels[g] = `${day}/${m}/${y.slice(2)}`;
  }

  const numStocks = validEntries.length;
  const sectors: string[] = [];
  const sectorToId = new Map<string, number>();
  const getOrAddSec = (name: string): number => {
    let id = sectorToId.get(name);
    if (id === undefined) {
      id = sectors.length;
      sectors.push(name);
      sectorToId.set(name, id);
    }
    return id;
  };

  // Allocate 3 contiguous SharedArrayBuffer slabs for all stock series
  const totalF64Elems = totalBars * F64_SERIES_PER_STOCK;
  const totalI32Elems = totalBars + numStocks * numGlobalDays;
  const totalU8Elems = totalBars * 3;

  const f64Slab = allocSharedBuffer(Math.max(8, totalF64Elems * 8));
  const i32Slab = allocSharedBuffer(Math.max(4, totalI32Elems * 4));
  const u8Slab = allocSharedBuffer(Math.max(1, totalU8Elems));

  const stocks: BtStockData[] = new Array(numStocks);
  const stockMeta: BacktestPreparedContext['stockMeta'] = new Array(numStocks);
  const symToId = new Map<string, number>();
  let vnindexId = -1;
  const nonIndexIdList: number[] = [];

  // Reusable scratch buffers for peak52, bot52, TR, momentum
  let maxBarLen = 0;
  for (let s = 0; s < numStocks; s++) {
    if (validEntries[s].bars.length > maxBarLen) maxBarLen = validEntries[s].bars.length;
  }
  const peak52Buf = new Float64Array(maxBarLen);
  const bot52Buf = new Float64Array(maxBarLen);
  const rollMax20Buf = new Float64Array(maxBarLen);
  const trScratch = new Float64Array(maxBarLen);
  const momentumPerStock: Float64Array[] = new Array(numStocks);

  let f64Cursor = 0;
  let i32Cursor = 0;
  let u8Cursor = 0;

  for (let symId = 0; symId < numStocks; symId++) {
    const { sym, bars } = validEntries[symId];
    const n = bars.length;
    const secName = industryMap[sym] || 'Khác';
    const secId = getOrAddSec(secName);

    const f64Start = f64Cursor;
    const mkF64 = (): Float64Array => {
      const view = new Float64Array(f64Slab, f64Cursor * 8, n);
      f64Cursor += n;
      return view;
    };

    const open = mkF64();
    const high = mkF64();
    const low = mkF64();
    const close = mkF64();
    const volume = mkF64();
    const pct = mkF64();
    const closePos = mkF64();
    const ma10 = mkF64();
    const ma20 = mkF64();
    const ma50 = mkF64();
    const ma150 = mkF64();
    const ma200 = mkF64();
    const ma200_20d = mkF64();
    const atr14 = mkF64();
    const volMa10 = mkF64();
    const volMa20 = mkF64();
    const pctFromPeak = mkF64();
    const pctFromBottom = mkF64();
    const prevHigh20 = mkF64();

    const i32BarOffset = i32Cursor;
    const barEpochDays = new Int32Array(i32Slab, i32BarOffset * 4, n);
    i32Cursor += n;

    const i32DayOffset = i32Cursor;
    const barIdxByGlobalDay = new Int32Array(i32Slab, i32DayOffset * 4, numGlobalDays);
    barIdxByGlobalDay.fill(-1);
    i32Cursor += numGlobalDays;

    const u8Offset = u8Cursor;
    const rsByBar = new Uint8Array(u8Slab, u8Cursor, n);
    u8Cursor += n;
    const isBottoming = new Uint8Array(u8Slab, u8Cursor, n);
    u8Cursor += n;
    const stage2BaseMask = new Uint8Array(u8Slab, u8Cursor, n);
    u8Cursor += n;

    for (let i = 0; i < n; i++) {
      const b = bars[i];
      const o = b.open;
      const h = b.high;
      const l = b.low;
      const c = b.close;
      open[i] = o;
      high[i] = h;
      low[i] = l;
      close[i] = c;
      volume[i] = b.volume;
      pct[i] = i > 0 && close[i - 1] > 0 ? ((c - close[i - 1]) / close[i - 1]) * 100 : 0;
      const rng = h - l;
      closePos[i] = rng > 0 ? (c - l) / rng : 0.5;

      const gIdx = globalDateToIdx.get(b.date)!;
      barEpochDays[i] = globalEpochDays[gIdx];
      barIdxByGlobalDay[gIdx] = i;
    }

    rollingMeanF64(close, 10, 5, ma10);
    rollingMeanF64(close, 20, 15, ma20);
    rollingMeanF64(close, 50, 30, ma50);
    rollingMeanF64(close, 150, 80, ma150);
    rollingMeanF64(close, 200, 100, ma200);
    ma200_20d.fill(Number.NaN);
    for (let i = 20; i < n; i++) {
      ma200_20d[i] = ma200[i - 20];
    }

    computeAtrF64(high, low, close, 14, trScratch, atr14);
    rollingMeanF64(volume, 10, 5, volMa10);
    rollingMeanF64(volume, 20, 10, volMa20);

    const p52 = peak52Buf.subarray(0, n);
    const b52 = bot52Buf.subarray(0, n);
    const r20 = rollMax20Buf.subarray(0, n);
    rollingMaxF64(close, 252, 80, p52);
    rollingMinF64(close, 252, 80, b52);
    rollingMaxF64(close, 20, 1, r20);

    const mom = new Float64Array(n);
    prevHigh20[0] = Number.NaN;

    for (let i = 0; i < n; i++) {
      const c = close[i];
      const pk = p52[i];
      const bt = b52[i];
      const pPk = pk > 0 ? ((c - pk) / pk) * 100 : Number.NaN;
      const pBt = bt > 0 ? ((c - bt) / bt) * 100 : Number.NaN;
      pctFromPeak[i] = pPk;
      pctFromBottom[i] = pBt;
      isBottoming[i] = pBt <= 12.0 ? 1 : 0; // NaN <= 12 is false
      if (i > 0) prevHigh20[i] = r20[i - 1];

      const r63 = i >= 63 && close[i - 63] > 0 ? c / close[i - 63] - 1 : 0;
      const r126 = i >= 126 && close[i - 126] > 0 ? c / close[i - 126] - 1 : 0;
      const r252 = i >= 252 && close[i - 252] > 0 ? c / close[i - 252] - 1 : 0;
      mom[i] = (r63 * 0.4 + r126 * 0.3 + r252 * 0.3) * 100;

      const m50 = ma50[i];
      const m150 = ma150[i];
      const m200 = ma200[i];
      const m200_20 = ma200_20d[i];
      // Note: any comparison with NaN is false, so this safely checks non-NaN too!
      if (
        c > m50 &&
        m50 > m150 &&
        m150 > m200 &&
        m200 > m200_20 &&
        pBt >= 25.0 &&
        pPk >= -25.0
      ) {
        stage2BaseMask[i] = 1;
      }
    }

    momentumPerStock[symId] = mom;

    stocks[symId] = {
      sym,
      symId,
      secId,
      secName,
      len: n,
      open,
      high,
      low,
      close,
      volume,
      pct,
      closePos,
      ma10,
      ma20,
      ma50,
      ma150,
      ma200,
      ma200_20d,
      atr14,
      volMa10,
      volMa20,
      pctFromPeak,
      pctFromBottom,
      prevHigh20,
      barEpochDays,
      barIdxByGlobalDay,
      rsByBar,
      isBottoming,
      stage2BaseMask,
      maCache: new Map(),
    };

    stockMeta[symId] = {
      sym,
      symId,
      secId,
      secName,
      len: n,
      f64ElemOffset: f64Start,
      i32BarOffset,
      i32DayOffset,
      u8Offset,
    };

    symToId.set(sym, symId);
    if (sym === 'VNINDEX') vnindexId = symId;
    else nonIndexIdList.push(symId);
  }

  const nonIndexIds = Int32Array.from(nonIndexIdList);
  const nonIdxLen = nonIndexIds.length;

  // Precompute cross-sectional RS Rating & Market Breadth into flat TypedArrays (zero object allocations)
  const breadthBuf = allocSharedBuffer(Math.max(32, numGlobalDays * 4 * 8));
  const breadthPctAbove200 = new Float64Array(breadthBuf, 0, numGlobalDays);
  const breadthPctBottoming = new Float64Array(breadthBuf, numGlobalDays * 8, numGlobalDays);
  const breadthPeak10 = new Float64Array(breadthBuf, numGlobalDays * 16, numGlobalDays);
  const breadthPrevPctAbove200 = new Float64Array(breadthBuf, numGlobalDays * 24, numGlobalDays);

  const daySymIds = new Int32Array(nonIdxLen);
  const dayBarIdxs = new Int32Array(nonIdxLen);
  const dayMoms = new Float64Array(nonIdxLen);
  const dayOrder = new Int32Array(nonIdxLen);
  const dayRsOut = new Uint8Array(nonIdxLen);

  for (let g = 0; g < numGlobalDays; g++) {
    let countOnDay = 0;
    let cntMa200 = 0;
    let cntAbove = 0;
    let cntBotTot = 0;
    let cntBot = 0;

    for (let k = 0; k < nonIdxLen; k++) {
      const symId = nonIndexIds[k];
      const sd = stocks[symId];
      const idx = sd.barIdxByGlobalDay[g];
      if (idx < 0) continue;

      daySymIds[countOnDay] = symId;
      dayBarIdxs[countOnDay] = idx;
      dayMoms[countOnDay] = momentumPerStock[symId][idx];
      countOnDay++;

      const m200 = sd.ma200[idx];
      if (!Number.isNaN(m200)) {
        cntMa200++;
        if (sd.close[idx] > m200) cntAbove++;
      }
      cntBotTot++;
      if (sd.isBottoming[idx] === 1) cntBot++;
    }

    if (countOnDay > 0) {
      percentileRanksInto(dayMoms, countOnDay, dayOrder, dayRsOut);
      for (let i = 0; i < countOnDay; i++) {
        stocks[daySymIds[i]].rsByBar[dayBarIdxs[i]] = dayRsOut[i];
      }
    }

    const p200 = cntMa200 > 0 ? (cntAbove / cntMa200) * 100 : 50;
    const pBot = cntBotTot > 0 ? (cntBot / cntBotTot) * 100 : 0;
    const prevP200 = g > 0 ? breadthPctAbove200[g - 1] : p200;

    breadthPctAbove200[g] = p200;
    breadthPctBottoming[g] = pBot;
    breadthPrevPctAbove200[g] = prevP200;

    let peak10 = p200;
    const wStart = g >= 9 ? g - 9 : 0;
    for (let k = wStart; k <= g; k++) {
      const v = breadthPctAbove200[k];
      if (v > peak10) peak10 = v;
    }
    breadthPeak10[g] = peak10;
  }

  return {
    stocks,
    symToId,
    vnindexId,
    nonIndexIds,
    allDatesAll,
    globalEpochDays,
    globalFmtDates,
    globalLabels,
    sectors,
    sectorToId,
    breadthPctAbove200,
    breadthPctBottoming,
    breadthPeak10,
    breadthPrevPctAbove200,
    industryMap,
    pennySet,
    ddCache: new Map(),
    topSectorsCache: new Map(),
    vcpCache: new Map(),
    f64Slab,
    i32Slab,
    u8Slab,
    stockMeta,
    breadthBuf,
    epochBuf,
  };
}

// Fast O(T * 25) Distribution Days series directly on VNINDEX Float64Arrays (zero bar slicing)
function getOrComputeDdByGlobalDay(
  ctx: BacktestPreparedContext,
  ddCancelPct: number,
  wDd: number,
  wStall: number
): BacktestDdSeries {
  const key = `${ddCancelPct}_${wDd}_${wStall}`;
  const existing = ctx.ddCache.get(key);
  if (existing) return existing;

  const numGlobalDays = ctx.allDatesAll.length;
  const ddBuf = allocSharedBuffer(Math.max(4, numGlobalDays * 4));
  const riskBuf = allocSharedBuffer(Math.max(8, numGlobalDays * 8));
  const ddArr = new Int32Array(ddBuf);
  const riskArr = new Float64Array(riskBuf);

  if (ctx.vnindexId >= 0) {
    const vni = ctx.stocks[ctx.vnindexId];
    const nVni = vni.len;
    const rollMax25 = rollingMaxF64(vni.close, 25, 1);
    const volMa10 = rollingMeanF64(vni.volume, 10, 2);
    const reboundMult =
      1 + (ddCancelPct > 0 && ddCancelPct < 1 ? ddCancelPct : ddCancelPct / 100);
    const wChurn = 0.5;

    // Pre-classify each VNINDEX bar once: 0=none, 1=DD, 2=STALL, 3=CHURN
    const barType = new Uint8Array(nVni);
    for (let i = 1; i < nVni; i++) {
      const c = vni.close[i];
      const prevC = vni.close[i - 1];
      const vol = vni.volume[i];
      const volUp = vol > vni.volume[i - 1];
      if (!volUp) continue;

      const pct = prevC > 0 ? ((c - prevC) / prevC) * 100 : 0;
      const rng = vni.high[i] - vni.low[i];
      const cPos = rng > 0 ? (c - vni.low[i]) / rng : Number.NaN;
      const rMaxVal = rollMax25[i];
      const rMax = Number.isNaN(rMaxVal) ? c : rMaxVal;
      const pctBelowHigh = rMax > 0 ? ((rMax - c) / rMax) * 100 : 100;
      const vMa = volMa10[i];
      const volSurge = !Number.isNaN(vMa) && vol >= vMa * 1.3;

      if (pct <= -0.2) barType[i] = 1;
      else if (pct >= 0.0 && pct <= 0.4 && Number.isFinite(cPos) && cPos <= 0.5) barType[i] = 2;
      else if (pct >= -0.1 && pct <= 0.5 && volSurge && pctBelowHigh <= 2.0) barType[i] = 3;
    }

    let vniPtr = -1;
    for (let g = 0; g < numGlobalDays; g++) {
      const gEpoch = ctx.globalEpochDays[g];
      while (vniPtr + 1 < nVni && vni.barEpochDays[vniPtr + 1] <= gEpoch) {
        vniPtr++;
      }
      if (vniPtr >= 25) {
        const start = vniPtr - 24;
        let runFutMax = -Infinity;
        let dd = 0;
        let stall = 0;
        let churn = 0;
        for (let i = vniPtr; i >= start; i--) {
          const c = vni.close[i];
          if (c > runFutMax) runFutMax = c;
          const bt = barType[i];
          if (bt === 0) continue;
          if (runFutMax >= c * reboundMult) continue;
          if (bt === 1) dd++;
          else if (bt === 2) stall++;
          else churn++;
        }
        ddArr[g] = dd;
        riskArr[g] = dd * wDd + stall * wStall + churn * wChurn;
      }
    }
  }

  const series: BacktestDdSeries = { ddArr, riskArr };
  ctx.ddCache.set(key, series);
  return series;
}

// Flat Uint8Array [globalDay * numSectors + secId] === 1
function getOrComputeTopSectorsMatrix(
  ctx: BacktestPreparedContext,
  topSectors: number
): Uint8Array {
  const existing = ctx.topSectorsCache.get(topSectors);
  if (existing) return existing;

  const numGlobalDays = ctx.allDatesAll.length;
  const numSectors = ctx.sectors.length;
  const matBuf = allocSharedBuffer(Math.max(1, numGlobalDays * numSectors));
  const mat = new Uint8Array(matBuf);

  const secSymIds: number[][] = Array.from({ length: numSectors }, () => []);
  const excludedSecs = new Set(['Chỉ số', 'Penny', 'Khác']);

  for (let k = 0; k < ctx.nonIndexIds.length; k++) {
    const symId = ctx.nonIndexIds[k];
    const sd = ctx.stocks[symId];
    const symIsPenny = ctx.pennySet ? ctx.pennySet.has(sd.sym) : isPennyStock(sd.sym);
    if (!excludedSecs.has(sd.secName) && !symIsPenny) {
      secSymIds[sd.secId].push(symId);
    }
  }

  const activeSecIds: number[] = [];
  for (let s = 0; s < numSectors; s++) {
    if (secSymIds[s].length > 0) activeSecIds.push(s);
  }
  const nAct = activeSecIds.length;
  const secScores = new Float64Array(nAct);
  const secOrder = new Int32Array(nAct);

  for (let g = 0; g < numGlobalDays; g++) {
    for (let a = 0; a < nAct; a++) {
      const secId = activeSecIds[a];
      const syms = secSymIds[secId];
      let up = 0;
      for (let i = 0; i < syms.length; i++) {
        const sd = ctx.stocks[syms[i]];
        const idx = sd.barIdxByGlobalDay[g];
        if (idx >= 0) {
          const c = sd.close[idx];
          const m20 = sd.ma20[idx];
          const m50 = sd.ma50[idx];
          if (c > m20 && c > m50) up++;
        }
      }
      secScores[a] = up / syms.length;
      secOrder[a] = a;
    }
    // Sort active sectors descending by score
    secOrder.sort((a, b) => secScores[b] - secScores[a]);
    const take = Math.min(topSectors, nAct);
    const rowOff = g * numSectors;
    for (let i = 0; i < take; i++) {
      mat[rowOff + activeSecIds[secOrder[i]]] = 1;
    }
  }

  ctx.topSectorsCache.set(topSectors, mat);
  return mat;
}

function getCachedVcpFast(
  ctx: BacktestPreparedContext,
  sd: BtStockData,
  idx: number
): VcpResult | null {
  const key = sd.symId * 1_000_000 + idx;
  if (ctx.vcpCache.has(key)) return ctx.vcpCache.get(key) ?? null;

  const minEpoch = sd.barEpochDays[idx] - 150;
  let startIdx = idx;
  while (startIdx > 0 && sd.barEpochDays[startIdx - 1] >= minEpoch) {
    startIdx--;
  }
  const res = detectVcpFromArrays(sd.high, sd.low, sd.close, startIdx, idx);
  ctx.vcpCache.set(key, res);
  return res;
}

export function serializeBacktestContext(
  ctx: BacktestPreparedContext,
  baseParams: BacktestParams
): SerializedBacktestContext {
  const ddSeries = getOrComputeDdByGlobalDay(
    ctx,
    baseParams.dd_cancel_pct,
    baseParams.w_dd,
    baseParams.w_stall
  );
  const ddKey = `${baseParams.dd_cancel_pct}_${baseParams.w_dd}_${baseParams.w_stall}`;
  let topSectorsBuf: ArrayBufferLike | null = null;
  let topSectorsKey: number | null = null;
  if (baseParams.filter_top_sectors) {
    topSectorsKey = baseParams.top_sectors;
    topSectorsBuf = getOrComputeTopSectorsMatrix(ctx, baseParams.top_sectors).buffer;
  }

  return {
    f64Slab: ctx.f64Slab,
    i32Slab: ctx.i32Slab,
    u8Slab: ctx.u8Slab,
    breadthBuf: ctx.breadthBuf,
    epochBuf: ctx.epochBuf,
    stockMeta: ctx.stockMeta,
    vnindexId: ctx.vnindexId,
    nonIndexIds: ctx.nonIndexIds,
    allDatesAll: ctx.allDatesAll,
    sectors: ctx.sectors,
    ddKey,
    ddBuf: ddSeries.ddArr.buffer,
    ddRiskBuf: ddSeries.riskArr.buffer,
    topSectorsKey,
    topSectorsBuf,
  };
}

export function hydrateBacktestContext(s: SerializedBacktestContext): BacktestPreparedContext {
  const numGlobalDays = s.allDatesAll.length;
  const numStocks = s.stockMeta.length;
  const stocks: BtStockData[] = new Array(numStocks);
  const symToId = new Map<string, number>();
  const industryMap: Record<string, string> = {};

  for (let i = 0; i < numStocks; i++) {
    const m = s.stockMeta[i];
    const n = m.len;
    let f64Cur = m.f64ElemOffset;
    const mkF64 = (): Float64Array => {
      const view = new Float64Array(s.f64Slab, f64Cur * 8, n);
      f64Cur += n;
      return view;
    };

    const open = mkF64();
    const high = mkF64();
    const low = mkF64();
    const close = mkF64();
    const volume = mkF64();
    const pct = mkF64();
    const closePos = mkF64();
    const ma10 = mkF64();
    const ma20 = mkF64();
    const ma50 = mkF64();
    const ma150 = mkF64();
    const ma200 = mkF64();
    const ma200_20d = mkF64();
    const atr14 = mkF64();
    const volMa10 = mkF64();
    const volMa20 = mkF64();
    const pctFromPeak = mkF64();
    const pctFromBottom = mkF64();
    const prevHigh20 = mkF64();

    const barEpochDays = new Int32Array(s.i32Slab, m.i32BarOffset * 4, n);
    const barIdxByGlobalDay = new Int32Array(s.i32Slab, m.i32DayOffset * 4, numGlobalDays);

    const rsByBar = new Uint8Array(s.u8Slab, m.u8Offset, n);
    const isBottoming = new Uint8Array(s.u8Slab, m.u8Offset + n, n);
    const stage2BaseMask = new Uint8Array(s.u8Slab, m.u8Offset + n * 2, n);

    stocks[i] = {
      sym: m.sym,
      symId: m.symId,
      secId: m.secId,
      secName: m.secName,
      len: n,
      open,
      high,
      low,
      close,
      volume,
      pct,
      closePos,
      ma10,
      ma20,
      ma50,
      ma150,
      ma200,
      ma200_20d,
      atr14,
      volMa10,
      volMa20,
      pctFromPeak,
      pctFromBottom,
      prevHigh20,
      barEpochDays,
      barIdxByGlobalDay,
      rsByBar,
      isBottoming,
      stage2BaseMask,
      maCache: new Map(),
    };
    symToId.set(m.sym, m.symId);
    industryMap[m.sym] = m.secName;
  }

  const sectorToId = new Map<string, number>();
  for (let i = 0; i < s.sectors.length; i++) sectorToId.set(s.sectors[i], i);

  const ddCache = new Map<string, BacktestDdSeries>();
  ddCache.set(s.ddKey, {
    ddArr: new Int32Array(s.ddBuf, 0, numGlobalDays),
    riskArr: new Float64Array(s.ddRiskBuf, 0, numGlobalDays),
  });

  const topSectorsCache = new Map<number, Uint8Array>();
  if (s.topSectorsKey !== null && s.topSectorsBuf) {
    topSectorsCache.set(
      s.topSectorsKey,
      new Uint8Array(s.topSectorsBuf, 0, numGlobalDays * s.sectors.length)
    );
  }

  return {
    stocks,
    symToId,
    vnindexId: s.vnindexId,
    nonIndexIds: s.nonIndexIds,
    allDatesAll: s.allDatesAll,
    globalEpochDays: new Int32Array(s.epochBuf, 0, numGlobalDays),
    globalFmtDates: [],
    globalLabels: [],
    sectors: s.sectors,
    sectorToId,
    breadthPctAbove200: new Float64Array(s.breadthBuf, 0, numGlobalDays),
    breadthPctBottoming: new Float64Array(s.breadthBuf, numGlobalDays * 8, numGlobalDays),
    breadthPeak10: new Float64Array(s.breadthBuf, numGlobalDays * 16, numGlobalDays),
    breadthPrevPctAbove200: new Float64Array(s.breadthBuf, numGlobalDays * 24, numGlobalDays),
    industryMap,
    ddCache,
    topSectorsCache,
    vcpCache: new Map(),
    f64Slab: s.f64Slab,
    i32Slab: s.i32Slab,
    u8Slab: s.u8Slab,
    stockMeta: s.stockMeta,
    breadthBuf: s.breadthBuf,
    epochBuf: s.epochBuf,
  };
}

function computeSizedBuyQty(
  sizingMode: BacktestSizingMode,
  cash: number,
  totalNav: number,
  buyPow: number,
  maxPositions: number,
  fillBuyPrice: number,
  buyFeeRate: number,
  stopLossPct: number,
  riskPerTradePct: number,
  atrStopMult: number,
  atr14: number
): number {
  const unitPriceVnd = fillBuyPrice * 1000;
  const unitCostVnd = unitPriceVnd * (1 + buyFeeRate);
  if (unitCostVnd <= 0) return 0;

  let equalCapVnd = totalNav / (maxPositions > 1 ? maxPositions : 1);
  if (cash < equalCapVnd) equalCapVnd = cash;
  if (buyPow < equalCapVnd) equalCapVnd = buyPow;
  if (equalCapVnd <= 0) return 0;

  let targetBudgetVnd = equalCapVnd;
  if (sizingMode === 'risk_pct') {
    const clampedRisk = riskPerTradePct < 0.002 ? 0.002 : riskPerTradePct > 0.1 ? 0.1 : riskPerTradePct;
    const riskVnd = totalNav * clampedRisk;
    const stopDistVnd = (stopLossPct > 0.01 ? stopLossPct : 0.01) * unitPriceVnd;
    const riskBudget = (riskVnd / stopDistVnd) * unitCostVnd;
    if (riskBudget < targetBudgetVnd) targetBudgetVnd = riskBudget;
  } else if (sizingMode === 'atr_risk') {
    const clampedRisk = riskPerTradePct < 0.002 ? 0.002 : riskPerTradePct > 0.1 ? 0.1 : riskPerTradePct;
    const riskVnd = totalNav * clampedRisk;
    const atrVal = atr14 > 0 ? atr14 : fillBuyPrice * stopLossPct;
    const mult = atrStopMult > 0.5 ? atrStopMult : 0.5;
    const rawDist = atrVal * mult;
    const floorDist = fillBuyPrice * 0.02;
    const stopDistVnd = (rawDist > floorDist ? rawDist : floorDist) * 1000;
    const riskBudget = (riskVnd / stopDistVnd) * unitCostVnd;
    if (riskBudget < targetBudgetVnd) targetBudgetVnd = riskBudget;
  }

  return floorToLot(targetBudgetVnd / unitCostVnd);
}

interface Holding {
  symId: number;
  tradeId: number;
  qty: number;
  fillPrice: number;
  effectiveCostPrice: number;
  lastPrice: number;
  highestClose: number;
  activeStopPrice: number;
  stopLabel: string;
  buyEpochDay: number;
  buyDate: string;
  buyDayIdx: number;
  isPowerPlay: boolean;
  vcpTag: string;
  isBottomBet: boolean;
  partialTpDone: boolean;
}

interface PendingStock {
  symId: number;
  tradeId: number;
  arrivalIdx: number;
  qty: number;
  fillPrice: number;
  effectiveCostPrice: number;
  activeStopPrice: number;
  buyEpochDay: number;
  buyDate: string;
  buyDayIdx: number;
  secId: number;
  tradeTag: string;
  isBottomBet: boolean;
}

interface QueuedSellOrder {
  symId: number;
  qty: number;
  isFullExit: boolean;
  isPartialTp: boolean;
  reason: string;
  notePrefix: string;
}

interface QueuedBuyOrder {
  symId: number;
  secId: number;
  score: number;
  rs: number;
  tradeTag: string;
  isBotBet: boolean;
  signalAtr14: number;
}

interface RoundTripTracker {
  boughtQty: number;
  soldQty: number;
  realizedPnl: number;
}

export function runHybridBacktestPrepared(
  ctx: BacktestPreparedContext,
  p: BacktestParams,
  options?: { includeHistory?: boolean }
) {
  const includeHistory = options?.includeHistory ?? true;
  const allDatesAll = ctx.allDatesAll;
  const numGlobalDays = allDatesAll.length;

  // Binary-search / scan global day range [gStart..gEnd]
  let gStart = 0;
  while (gStart < numGlobalDays && allDatesAll[gStart] < p.start_date) gStart++;
  let gEnd = numGlobalDays - 1;
  while (gEnd >= gStart && allDatesAll[gEnd] > p.end_date) gEnd--;
  const totalDays = gEnd - gStart + 1;
  if (totalDays <= 0) return null;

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

  const ddSeries = getOrComputeDdByGlobalDay(ctx, p.dd_cancel_pct, p.w_dd, p.w_stall);
  const ddArr = ddSeries.ddArr;
  const riskArr = ddSeries.riskArr;
  const topSecMat = p.filter_top_sectors ? getOrComputeTopSectorsMatrix(ctx, p.top_sectors) : null;
  const numSectors = ctx.sectors.length;
  const numStocks = ctx.stocks.length;

  let cash = Number(p.initial_capital);
  const initialCapital = cash;
  const tPlus = Math.max(0, Math.ceil(p.t_plus));
  const vnindex = ctx.vnindexId >= 0 ? ctx.stocks[ctx.vnindexId] : null;

  const tradableIdList: number[] = [];
  for (let i = 0; i < p.symbols.length; i++) {
    const s = p.symbols[i];
    if (s === 'VNINDEX') continue;
    const id = ctx.symToId.get(s);
    if (id !== undefined) tradableIdList.push(id);
  }
  const tradableIds = Int32Array.from(tradableIdList);
  const numTradable = tradableIds.length;

  // Reusable flat scratch buffers (zero Map/Set allocations in the inner daily loop!)
  const holdings = new Map<number, Holding>();
  let pendingStocks: PendingStock[] = [];
  let pendingCash: { settleIdx: number; amount: number }[] = [];
  let queuedSells: QueuedSellOrder[] = [];
  let queuedBuys: QueuedBuyOrder[] = [];
  let queuedBuyTargetExposure = 1.0;
  let nextTradeId = 1;
  const roundTrips: RoundTripTracker[] = [
    { boughtQty: 0, soldQty: 0, realizedPnl: 0 }, // dummy 0 so index === tradeId
  ];

  const soldTodayStamp = new Int32Array(numStocks);
  const heldTodayStamp = new Int32Array(numStocks);
  const plannedFullExitStamp = new Int32Array(numStocks);
  const plannedExitValArr = new Float64Array(numStocks);
  const secCounts = new Int32Array(Math.max(1, numSectors));

  const tradesHistory: any[] = [];
  const closedTrades: any[] = [];
  const equityHistory: any[] = [];
  const dailySnapshots: any[] = [];

  let wasInPanicZone = false;
  let panicCooldownDays = 0;
  let peakNav = -Infinity;
  let maxDd = 0;
  let lastNav = initialCapital;

  const execSell = (
    symId: number,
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

    if (tPlus === 0) {
      cash += netProceeds;
    } else {
      pendingCash.push({ settleIdx: dayIdx + tPlus, amount: netProceeds });
    }

    const remainingQty = prevQty - sellQty;
    const tracker = roundTrips[pos.tradeId];
    if (tracker) {
      tracker.soldQty += sellQty;
      tracker.realizedPnl += realizedPnl;
    }

    if (remainingQty > 0) {
      pos.qty = remainingQty;
      if (isPartialTp) {
        pos.partialTpDone = true;
        if (pos.activeStopPrice < pos.effectiveCostPrice) {
          pos.activeStopPrice = pos.effectiveCostPrice;
          pos.stopLabel = 'Dừng lỗ hòa vốn (sau chốt lời)';
        }
      }
    } else {
      holdings.delete(symId);
    }

    if (includeHistory) {
      const sym = ctx.stocks[symId].sym;
      const pnlPct = costBasis > 0 ? (realizedPnl / costBasis) * 100 : 0;
      let noteTxt = notePrefix;
      if (remainingQty > 0) {
        const actualTrimPct = prevQty > 0 ? Math.round((sellQty / prevQty) * 100) : 100;
        noteTxt = notePrefix
          ? `${notePrefix} (${actualTrimPct}%, T+${tPlus})`
          : `Hạ ${actualTrimPct}% (T+${tPlus})`;
      } else {
        noteTxt = notePrefix ? `${notePrefix} (T+${tPlus})` : `Thoát hết (T+${tPlus})`;
      }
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
        buyDate: formatDdMmYyyy(pos.buyDate),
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
    symId: number,
    secId: number,
    rs: number,
    tradeTag: string,
    isBotBet: boolean,
    atr14: number,
    fillPrice: number,
    totalNav: number,
    buyPow: number,
    dayIdx: number,
    epochDay: number,
    currentDate: string,
    fmtDate: string,
    execTag: string
  ): { qty: number; notional: number } => {
    const qty = computeSizedBuyQty(
      sizingMode,
      cash,
      totalNav,
      buyPow,
      p.max_positions,
      fillPrice,
      buyFeeRate,
      p.stop_loss,
      riskPerTradePct,
      atrStopMult,
      atr14
    );
    const effectiveCostPrice = fillPrice * (1 + buyFeeRate);
    const totalCost = qty * effectiveCostPrice * 1000;
    const nav2Pct = totalNav * 0.02;
    const minOrderVnd = Math.min(10_000_000, nav2Pct > 1_000_000 ? nav2Pct : 1_000_000);

    if (qty < BACKTEST_LOT_SIZE || totalCost < minOrderVnd || cash < totalCost) {
      return { qty: 0, notional: 0 };
    }

    cash -= totalCost;
    const tradeId = nextTradeId++;
    roundTrips.push({ boughtQty: qty, soldQty: 0, realizedPnl: 0 });

    const initialStopPrice = isBotBet
      ? effectiveCostPrice * (1 - 0.05)
      : effectiveCostPrice * (1 - p.stop_loss);

    if (tPlus === 0) {
      holdings.set(symId, {
        symId,
        tradeId,
        qty,
        fillPrice,
        effectiveCostPrice,
        lastPrice: fillPrice,
        highestClose: fillPrice,
        activeStopPrice: initialStopPrice,
        stopLabel: 'Cắt lỗ',
        buyEpochDay: epochDay,
        buyDate: currentDate,
        buyDayIdx: dayIdx,
        isPowerPlay: false,
        vcpTag: tradeTag,
        isBottomBet: isBotBet,
        partialTpDone: false,
      });
    } else {
      pendingStocks.push({
        symId,
        tradeId,
        arrivalIdx: dayIdx + tPlus,
        qty,
        fillPrice,
        effectiveCostPrice,
        activeStopPrice: initialStopPrice,
        buyEpochDay: epochDay,
        buyDate: currentDate,
        buyDayIdx: dayIdx,
        secId,
        tradeTag,
        isBottomBet: isBotBet,
      });
    }

    if (includeHistory) {
      tradesHistory.push({
        date: fmtDate,
        symbol: ctx.stocks[symId].sym,
        side: 'BUY',
        price: Number(fillPrice.toFixed(2)),
        qty,
        pnl: 0,
        note: `${execTag} | Hàng về T+${tPlus}`,
        reason: `${tradeTag} | RS=${rs}`,
      });
    }

    return { qty, notional: qty * fillPrice * 1000 };
  };

  let dayStamp = 1;
  let exitStamp = 1;

  for (let dayIdx = 0; dayIdx < totalDays; dayIdx++) {
    const g = gStart + dayIdx;
    const currentDate = allDatesAll[g];
    const currEpochDay = ctx.globalEpochDays[g];
    const fmtDate = includeHistory ? ctx.globalFmtDates[g] : '';
    dayStamp++;
    exitStamp++;

    // 1. Settle cash
    if (pendingCash.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < pendingCash.length; i++) {
        const item = pendingCash[i];
        if (dayIdx >= item.settleIdx) cash += item.amount;
        else pendingCash[writeIdx++] = item;
      }
      pendingCash.length = writeIdx;
    }

    // 2. Settle stocks
    if (pendingStocks.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < pendingStocks.length; i++) {
        const item = pendingStocks[i];
        if (dayIdx >= item.arrivalIdx) {
          const existing = holdings.get(item.symId);
          if (existing) {
            const newQty = existing.qty + item.qty;
            existing.fillPrice = (existing.qty * existing.fillPrice + item.qty * item.fillPrice) / newQty;
            existing.effectiveCostPrice =
              (existing.qty * existing.effectiveCostPrice + item.qty * item.effectiveCostPrice) / newQty;
            existing.qty = newQty;
            existing.lastPrice = item.fillPrice;
          } else {
            holdings.set(item.symId, {
              symId: item.symId,
              tradeId: item.tradeId,
              qty: item.qty,
              fillPrice: item.fillPrice,
              effectiveCostPrice: item.effectiveCostPrice,
              lastPrice: item.fillPrice,
              highestClose: item.fillPrice,
              activeStopPrice: item.activeStopPrice,
              stopLabel: 'Cắt lỗ',
              buyEpochDay: item.buyEpochDay,
              buyDate: item.buyDate,
              buyDayIdx: item.buyDayIdx,
              isPowerPlay: false,
              vcpTag: item.tradeTag,
              isBottomBet: item.isBottomBet,
              partialTpDone: false,
            });
          }
        } else {
          pendingStocks[writeIdx++] = item;
        }
      }
      pendingStocks.length = writeIdx;
    }

    // 2b. Execute queued next_open orders at today's Open (zero look-ahead bias!)
    if (executionMode === 'next_open' && (queuedSells.length > 0 || queuedBuys.length > 0)) {
      if (queuedSells.length > 0) {
        const deferredSells: QueuedSellOrder[] = [];
        for (let i = 0; i < queuedSells.length; i++) {
          const ord = queuedSells[i];
          const pos = holdings.get(ord.symId);
          if (!pos || pos.qty <= 0) continue;
          const sd = ctx.stocks[ord.symId];
          const idx = sd.barIdxByGlobalDay[g];
          if (idx < 0) {
            deferredSells.push(ord);
            continue;
          }
          const openPxRaw = sd.open[idx];
          const prevClose = idx > 0 ? sd.close[idx - 1] : openPxRaw;
          if (checkPriceLimits && isLockedFloorPx(openPxRaw, sd.high[idx], prevClose)) {
            deferredSells.push(ord);
            soldTodayStamp[ord.symId] = dayStamp;
            continue;
          }
          const openPx = openPxRaw > 0 ? openPxRaw : sd.close[idx];
          const fillSellPx = openPx * (1 - slippageRate);
          execSell(
            ord.symId,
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
          soldTodayStamp[ord.symId] = dayStamp;
        }
        queuedSells = deferredSells;
      }

      if (queuedBuys.length > 0) {
        let openStockVal = 0;
        let openSymCount = 0;
        secCounts.fill(0);
        const openStamp = ++dayStamp;
        // Preserve soldTodayStamp by marking open symbols in heldTodayStamp instead
        for (const [symId, pos] of holdings.entries()) {
          const sd = ctx.stocks[symId];
          const idx = sd.barIdxByGlobalDay[g];
          const px = idx >= 0 ? (sd.open[idx] > 0 ? sd.open[idx] : sd.close[idx]) : pos.lastPrice;
          openStockVal += pos.qty * px * 1000;
          if (heldTodayStamp[symId] !== openStamp) {
            heldTodayStamp[symId] = openStamp;
            openSymCount++;
            secCounts[sd.secId]++;
          }
        }
        for (let i = 0; i < pendingStocks.length; i++) {
          const item = pendingStocks[i];
          const sd = ctx.stocks[item.symId];
          const idx = sd.barIdxByGlobalDay[g];
          const px = idx >= 0 ? (sd.open[idx] > 0 ? sd.open[idx] : sd.close[idx]) : item.fillPrice;
          openStockVal += item.qty * px * 1000;
          if (heldTodayStamp[item.symId] !== openStamp) {
            heldTodayStamp[item.symId] = openStamp;
            openSymCount++;
            secCounts[sd.secId]++;
          }
        }
        let openPendingCashVal = 0;
        for (let i = 0; i < pendingCash.length; i++) openPendingCashVal += pendingCash[i].amount;
        const openNav = cash + openPendingCashVal + openStockVal;

        let openSlots = p.max_positions - openSymCount;
        if (openSlots < 0) openSlots = 0;
        let openBuyPow = openNav * queuedBuyTargetExposure - openStockVal;
        if (cash < openBuyPow) openBuyPow = cash;
        if (openBuyPow < 0) openBuyPow = 0;

        // Sold-today stamp was (openStamp - 1)
        const soldStampRef = openStamp - 1;

        for (let i = 0; i < queuedBuys.length; i++) {
          if (openSlots <= 0 || openBuyPow <= 0 || cash <= 0) break;
          const qb = queuedBuys[i];
          if (heldTodayStamp[qb.symId] === openStamp || soldTodayStamp[qb.symId] === soldStampRef) continue;
          if (secCounts[qb.secId] >= p.max_per_sector) continue;

          const sd = ctx.stocks[qb.symId];
          const idx = sd.barIdxByGlobalDay[g];
          if (idx < 0) continue;
          const openPxRaw = sd.open[idx];
          const prevClose = idx > 0 ? sd.close[idx - 1] : openPxRaw;
          if (checkPriceLimits && isLockedCeilingPx(openPxRaw, sd.low[idx], prevClose)) continue;

          const openPx = openPxRaw > 0 ? openPxRaw : sd.close[idx];
          const fillBuyPx = openPx * (1 + slippageRate);
          const res = execBuy(
            qb.symId,
            qb.secId,
            qb.rs,
            qb.tradeTag,
            qb.isBotBet,
            qb.signalAtr14,
            fillBuyPx,
            openNav,
            openBuyPow,
            dayIdx,
            currEpochDay,
            currentDate,
            fmtDate,
            'Mở cửa T+1'
          );
          if (res.qty > 0) {
            openSlots--;
            openBuyPow -= res.notional * (1 + buyFeeRate);
            if (openBuyPow < 0) openBuyPow = 0;
            heldTodayStamp[qb.symId] = openStamp;
            secCounts[qb.secId]++;
          }
        }
        // Re-sync dayStamp to soldStampRef for any EOD soldTodayStamp writes? No, keep dayStamp = soldStampRef by restoring:
        dayStamp = soldStampRef;
        queuedBuys = [];
      }
    }

    // 3. Market DD / Risk (EOD currentDate)
    const cntDd = ddArr[g];
    const riskScore = riskArr[g];

    const pctAbove200 = ctx.breadthPctAbove200[g];
    const prevPctAbove200 = ctx.breadthPrevPctAbove200[g];
    const breadthPeak10 = ctx.breadthPeak10[g];
    const pctBottoming = ctx.breadthPctBottoming[g];

    let vniAboveMa20 = true;
    let vniAboveMa50 = true;
    let vniGreenDay = false;
    if (vnindex) {
      const vIdx = vnindex.barIdxByGlobalDay[g];
      if (vIdx >= 0) {
        const vc = vnindex.close[vIdx];
        const m20 = vnindex.ma20[vIdx];
        const m50 = vnindex.ma50[vIdx];
        vniAboveMa20 = Number.isNaN(m20) || vc >= m20;
        vniAboveMa50 = Number.isNaN(m50) || vc >= m50;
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
    for (let i = 0; i < queuedSells.length; i++) {
      if (queuedSells[i].isFullExit) {
        plannedFullExitStamp[queuedSells[i].symId] = exitStamp;
      }
    }

    const eodExitOrders: {
      symId: number;
      price: number;
      qty: number;
      isFullExit: boolean;
      isPartialTp: boolean;
      reason: string;
      notePrefix: string;
    }[] = [];

    for (const [symId, pos] of holdings.entries()) {
      const sd = ctx.stocks[symId];
      const idx = sd.barIdxByGlobalDay[g];
      if (idx < 0) {
        activeHoldingsVal += pos.qty * pos.lastPrice * 1000;
        continue;
      }
      const currPrice = sd.close[idx];
      pos.lastPrice = currPrice;
      if (currPrice > pos.highestClose) pos.highestClose = currPrice;
      activeHoldingsVal += pos.qty * currPrice * 1000;

      if (plannedFullExitStamp[symId] === exitStamp) continue;

      const pctPnl = (currPrice - pos.effectiveCostPrice) / pos.effectiveCostPrice;
      const daysHeld = currEpochDay - pos.buyEpochDay;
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
            if (atrVal > 0) trailLine = pos.highestClose - trailingValue * atrVal;
          } else {
            trailLine = pos.highestClose * (1 - trailingValue);
          }
          if (trailLine > pos.activeStopPrice) {
            pos.activeStopPrice = trailLine;
            if (includeHistory) {
              pos.stopLabel =
                trailingMode === 'atr'
                  ? `Trailing Stop (${trailingValue.toFixed(1)}×ATR)`
                  : `Trailing Stop (-${(trailingValue * 100).toFixed(1)}%)`;
            }
          }
        }
      }

      const baseNote = includeHistory
        ? `${pos.vcpTag}${pos.isPowerPlay ? ' [PP]' : ''}`.trim()
        : '';

      if (pos.isBottomBet) {
        let shouldExit = false;
        let reason = '';
        if (pctPnl <= -0.05) {
          shouldExit = true;
          if (includeHistory) reason = `Cắt lỗ Bắt đáy (${(pctPnl * 100).toFixed(1)}%)`;
        } else if (pctPnl >= 0.15) {
          shouldExit = true;
          if (includeHistory) reason = `Chốt lời Bắt đáy (+${(pctPnl * 100).toFixed(1)}%)`;
        } else {
          const m10 = sd.ma10[idx];
          if (currPrice < m10 && daysHeld >= 3) {
            shouldExit = true;
            if (includeHistory) {
              reason = `Gãy MA10 Bắt đáy (${pctPnl >= 0 ? '+' : ''}${(pctPnl * 100).toFixed(1)}%)`;
            }
          }
        }
        if (shouldExit) {
          eodExitOrders.push({
            symId,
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
            symId,
            price: currPrice,
            qty: pos.qty,
            isFullExit: true,
            isPartialTp: false,
            reason: includeHistory
              ? `${pos.stopLabel} (${pctPnl >= 0 ? '+' : ''}${(pctPnl * 100).toFixed(1)}%)`
              : '',
            notePrefix: baseNote,
          });
        } else if (isEuphoriaTop && pctPnl >= 0.12 && currPrice < sd.ma10[idx]) {
          eodExitOrders.push({
            symId,
            price: currPrice,
            qty: pos.qty,
            isFullExit: true,
            isPartialTp: false,
            reason: includeHistory ? `Bán Đỉnh Hưng Phấn <MA10 (+${(pctPnl * 100).toFixed(1)}%)` : '',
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
              symId,
              price: currPrice,
              qty: partialQty,
              isFullExit: false,
              isPartialTp: true,
              reason: includeHistory ? `Chốt lời từng phần (+${(pctPnl * 100).toFixed(1)}%)` : '',
              notePrefix: includeHistory ? 'Chốt từng phần' : '',
            });
          } else {
            eodExitOrders.push({
              symId,
              price: currPrice,
              qty: pos.qty,
              isFullExit: true,
              isPartialTp: false,
              reason: includeHistory ? `Chốt lời mục tiêu (+${(pctPnl * 100).toFixed(1)}%)` : '',
              notePrefix: baseNote,
            });
          }
        } else {
          const useMa50Trail = pos.isPowerPlay && daysHeld < 56;
          const trendLine = useMa50Trail ? sd.ma50[idx] : getStockMaF64(sd, p.ma_exit)[idx];
          if (currPrice < trendLine) {
            eodExitOrders.push({
              symId,
              price: currPrice,
              qty: pos.qty,
              isFullExit: true,
              isPartialTp: false,
              reason: includeHistory
                ? `Gãy ${useMa50Trail ? 'MA50 (PP)' : `MA${p.ma_exit}`} (${pctPnl >= 0 ? '+' : ''}${(pctPnl * 100).toFixed(1)}%)`
                : '',
              notePrefix: baseNote,
            });
          }
        }
      }
    }

    for (let i = 0; i < pendingStocks.length; i++) {
      const item = pendingStocks[i];
      const sd = ctx.stocks[item.symId];
      const idx = sd.barIdxByGlobalDay[g];
      const px = idx >= 0 ? sd.close[idx] : item.fillPrice;
      pendingHoldingsVal += item.qty * px * 1000;
    }

    let projectedExitTotal = 0;
    const touchedExitIds: number[] = [];

    for (let i = 0; i < eodExitOrders.length; i++) {
      const ord = eodExitOrders[i];
      soldTodayStamp[ord.symId] = dayStamp;
      if (executionMode === 'same_close') {
        const pos = holdings.get(ord.symId);
        if (!pos) continue;
        const fillSellPx = ord.price * (1 - slippageRate);
        const sold = execSell(
          ord.symId,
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
          symId: ord.symId,
          qty: ord.qty,
          isFullExit: ord.isFullExit,
          isPartialTp: ord.isPartialTp,
          reason: ord.reason,
          notePrefix: ord.notePrefix,
        });
        const v = ord.qty * ord.price * 1000;
        if (plannedExitValArr[ord.symId] === 0) touchedExitIds.push(ord.symId);
        plannedExitValArr[ord.symId] += v;
        projectedExitTotal += v;
        if (ord.isFullExit) plannedFullExitStamp[ord.symId] = exitStamp;
      }
    }

    // 5. Exposure Trim (sellable holdings only, rounded to lot 100)
    let totalStockVal = activeHoldingsVal + pendingHoldingsVal;
    let pendingCashVal = 0;
    for (let i = 0; i < pendingCash.length; i++) pendingCashVal += pendingCash[i].amount;
    const totalNav = cash + pendingCashVal + totalStockVal;
    const targetEquityVal = totalNav * targetExposure;
    const projectedStockVal = totalStockVal > projectedExitTotal ? totalStockVal - projectedExitTotal : 0;

    if (p.use_dd_shield && projectedStockVal > targetEquityVal * 1.05 && activeHoldingsVal > 0) {
      let sellableVal = 0;
      for (const [symId, pos] of holdings.entries()) {
        if (plannedFullExitStamp[symId] === exitStamp) continue;
        if (targetExposure > 0 && pos.isPowerPlay) continue;
        const remVal = pos.qty * pos.lastPrice * 1000 - plannedExitValArr[symId];
        if (remVal > 0) sellableVal += remVal;
      }

      const excessVal = projectedStockVal - targetEquityVal;
      if (sellableVal > 0 && excessVal > 0) {
        const trimFraction = targetExposure === 0 ? 1 : Math.min(1, excessVal / sellableVal);
        const trimReason = includeHistory
          ? isEuphoriaTop
            ? 'Bán Đỉnh Hưng Phấn'
            : `Hạ Tỷ Trọng PP (Risk=${riskScore.toFixed(1)})`
          : '';

        const holdList = [...holdings.values()];
        for (let hi = 0; hi < holdList.length; hi++) {
          const pos = holdList[hi];
          const symId = pos.symId;
          if (plannedFullExitStamp[symId] === exitStamp) continue;
          if (targetExposure > 0 && pos.isPowerPlay) continue;

          let alreadyQueuedQty = 0;
          if (executionMode === 'next_open' && queuedSells.length > 0) {
            for (let q = 0; q < queuedSells.length; q++) {
              if (queuedSells[q].symId === symId) alreadyQueuedQty += queuedSells[q].qty;
            }
          }
          const availQty = pos.qty - alreadyQueuedQty;
          if (availQty < BACKTEST_LOT_SIZE) continue;

          const isFullTrim = trimFraction >= 0.999;
          const sellQty = isFullTrim ? availQty : floorToLot(availQty * trimFraction);
          if (sellQty <= 0) continue;

          soldTodayStamp[symId] = dayStamp;
          if (executionMode === 'same_close') {
            const fillSellPx = pos.lastPrice * (1 - slippageRate);
            const sold = execSell(
              symId,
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
              symId,
              qty: sellQty,
              isFullExit: isFullTrim,
              isPartialTp: false,
              reason: trimReason,
              notePrefix: '',
            });
            if (isFullTrim) plannedFullExitStamp[symId] = exitStamp;
          }
        }
      }
    }

    // Clear only touched entries in plannedExitValArr (O(k) instead of O(numStocks))
    for (let i = 0; i < touchedExitIds.length; i++) {
      plannedExitValArr[touchedExitIds[i]] = 0;
    }

    // 6. Entries (prevent same-day re-buy + scan ALL candidates past sector caps)
    secCounts.fill(0);
    let currentSymCount = 0;
    for (const [symId] of holdings.entries()) {
      heldTodayStamp[symId] = dayStamp;
      currentSymCount++;
      secCounts[ctx.stocks[symId].secId]++;
    }
    for (let i = 0; i < pendingStocks.length; i++) {
      const symId = pendingStocks[i].symId;
      if (heldTodayStamp[symId] !== dayStamp) {
        heldTodayStamp[symId] = dayStamp;
        currentSymCount++;
        secCounts[ctx.stocks[symId].secId]++;
      }
    }

    const allowNormalVcpBuy = !isEuphoriaTop && vniAboveMa20 && targetExposure >= 0.5;
    const nav2Pct = totalNav * 0.02;
    const minBuyCashThreshold = Math.min(10_000_000, nav2Pct > 1_000_000 ? nav2Pct : 1_000_000);

    if (
      (allowNormalVcpBuy || canBottomFish) &&
      projectedStockVal < targetEquityVal &&
      currentSymCount < p.max_positions &&
      cash >= minBuyCashThreshold
    ) {
      const topSecRowOff = topSecMat ? g * numSectors : -1;
      const minVol = p.min_vol;
      const volMult = p.vol_mult;
      const minRs = p.min_rs;
      const maxPivotPct = p.max_pivot_pct;
      const entryMode = p.entry_mode;
      const maxPerSector = p.max_per_sector;

      const candidates: {
        symId: number;
        score: number;
        price: number;
        secId: number;
        rs: number;
        tradeTag: string;
        isBotBet: boolean;
        atr14: number;
      }[] = [];

      if (allowNormalVcpBuy) {
        for (let ti = 0; ti < numTradable; ti++) {
          const symId = tradableIds[ti];
          if (heldTodayStamp[symId] === dayStamp || soldTodayStamp[symId] === dayStamp) continue;

          const sd = ctx.stocks[symId];
          const secId = sd.secId;
          if (secCounts[secId] >= maxPerSector) continue;
          if (topSecMat && topSecMat[topSecRowOff + secId] === 0) continue;

          const idx = sd.barIdxByGlobalDay[g];
          if (idx < 0) continue;

          // Single-byte Stage-2 prefilter eliminates >90% of symbols in 1 CPU cycle!
          if (sd.stage2BaseMask[idx] === 0) continue;

          const rs = sd.rsByBar[idx];
          if (rs < minRs) continue;

          const vol = sd.volume[idx];
          if (vol < minVol) continue;
          const volMa20 = sd.volMa20[idx];
          if (!(volMa20 > 0) || vol < volMa20 * volMult) continue;
          if (sd.closePos[idx] < 0.5) continue;

          const c = sd.close[idx];
          if (c <= 0) continue;

          const vcpRes = getCachedVcpFast(ctx, sd, idx);
          let isValidVcpBuy = false;
          let tradeTag = includeHistory ? 'Stage2 Trend' : '';
          let priority = 1;

          if (vcpRes && vcpRes.pct_from_pivot >= -1.5 && vcpRes.pct_from_pivot <= maxPivotPct) {
            isValidVcpBuy = true;
            priority = 3;
            if (includeHistory) {
              const rStr = vcpRes.ranges.map((x) => `${Math.round(x)}%`).join('->');
              tradeTag = `VCP ${vcpRes.num_contractions}T (${rStr})`;
            }
          }

          if (entryMode === 0 && !isValidVcpBuy) continue;
          if (entryMode === 1 && !isValidVcpBuy) {
            // Precomputed O(1) 20-day prior high (strictly idx-20..idx-1)
            const prevHigh20 = sd.prevHigh20[idx];
            if (!(c > prevHigh20)) continue;
            if (includeHistory) tradeTag = 'Stage2 Breakout 20D';
            priority = 2;
          }

          candidates.push({
            symId,
            score: priority * 1000 + rs * 5 + vol / volMa20,
            price: c,
            secId,
            rs,
            tradeTag,
            isBotBet: false,
            atr14: sd.atr14[idx],
          });
        }
      } else if (canBottomFish) {
        const minBotRs = Math.max(65, minRs - 5);
        for (let ti = 0; ti < numTradable; ti++) {
          const symId = tradableIds[ti];
          if (heldTodayStamp[symId] === dayStamp || soldTodayStamp[symId] === dayStamp) continue;

          const sd = ctx.stocks[symId];
          const secId = sd.secId;
          if (secCounts[secId] >= maxPerSector) continue;

          const idx = sd.barIdxByGlobalDay[g];
          if (idx < 0) continue;

          const vol = sd.volume[idx];
          if (vol < minVol) continue;
          const volMa20 = sd.volMa20[idx];
          if (!(volMa20 > 0)) continue;
          const c = sd.close[idx];
          if (c <= 0) continue;

          const rs = sd.rsByBar[idx];
          const volMa10 = sd.volMa10[idx];
          if (
            rs >= minBotRs &&
            sd.pct[idx] >= 2.5 &&
            sd.closePos[idx] >= 0.6 &&
            c > sd.ma10[idx] &&
            volMa10 > 0 &&
            vol >= volMa10 * 1.2
          ) {
            candidates.push({
              symId,
              score: 500 + rs * 5 + vol / volMa10,
              price: c,
              secId,
              rs,
              tradeTag: includeHistory ? `Bắt Đáy Hoảng Loạn (MA200=${Math.round(pctAbove200)}%)` : '',
              isBotBet: true,
              atr14: sd.atr14[idx],
            });
          }
        }
      }

      if (candidates.length > 1) {
        candidates.sort((a, b) => b.score - a.score);
      }

      let buyPow = targetEquityVal - projectedStockVal;
      const slots = p.max_positions - currentSymCount;
      let openedCount = 0;

      for (let i = 0; i < candidates.length && openedCount < slots; i++) {
        if (buyPow < minBuyCashThreshold || cash < minBuyCashThreshold) break;
        const cand = candidates[i];
        if (secCounts[cand.secId] >= maxPerSector) continue;

        if (executionMode === 'same_close') {
          const fillBuyPx = cand.price * (1 + slippageRate);
          const res = execBuy(
            cand.symId,
            cand.secId,
            cand.rs,
            cand.tradeTag,
            cand.isBotBet,
            cand.atr14,
            fillBuyPx,
            totalNav,
            buyPow,
            dayIdx,
            currEpochDay,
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
            secCounts[cand.secId]++;
          }
        } else if (dayIdx + 1 < totalDays) {
          queuedBuyTargetExposure = targetExposure;
          queuedBuys.push({
            symId: cand.symId,
            secId: cand.secId,
            score: cand.score,
            rs: cand.rs,
            tradeTag: cand.tradeTag,
            isBotBet: cand.isBotBet,
            signalAtr14: cand.atr14,
          });
          openedCount++;
          secCounts[cand.secId]++;
        }
      }
    }

    pendingCashVal = 0;
    for (let i = 0; i < pendingCash.length; i++) pendingCashVal += pendingCash[i].amount;
    totalStockVal = activeHoldingsVal + pendingHoldingsVal;
    const endNav = cash + pendingCashVal + totalStockVal;
    lastNav = endNav;
    if (endNav > peakNav) peakNav = endNav;
    const ddNow = peakNav > 0 ? ((endNav - peakNav) / peakNav) * 100 : 0;
    if (ddNow < maxDd) maxDd = ddNow;

    if (includeHistory) {
      const actualExposurePct = endNav > 0 ? (totalStockVal / endNav) * 100 : 0;
      equityHistory.push({
        date: currentDate,
        label: ctx.globalLabels[g],
        nav: endNav,
        exposure: actualExposurePct,
        breadth200: pctAbove200,
        risk: riskScore,
        isPanic: isPanicZoneToday,
        isClimax: isEuphoriaTop,
      });

      const holdStrs: string[] = [];
      const seenSym = new Set<number>();
      for (const [symId, h] of holdings.entries()) {
        const tag = h.isBottomBet ? '(Đáy)' : h.isPowerPlay ? '(PP)' : '';
        holdStrs.push(`${ctx.stocks[symId].sym}${tag}`);
        seenSym.add(symId);
      }
      for (let i = 0; i < pendingStocks.length; i++) {
        const symId = pendingStocks[i].symId;
        if (!seenSym.has(symId)) {
          holdStrs.push(`${ctx.stocks[symId].sym}(T+)`);
          seenSym.add(symId);
        }
      }
      holdStrs.sort();

      dailySnapshots.push({
        date: fmtDate,
        totalNav: Math.round(endNav),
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
  const calDays = ctx.globalEpochDays[gEnd] - ctx.globalEpochDays[gStart];
  const cagr = calDays > 0 && initialCapital > 0 && finalNav > 0 ? Math.pow(finalNav / initialCapital, 365 / calDays) - 1 : 0;

  let completedCount = 0;
  let completedWins = 0;
  let partialCount = 0;
  let partialWins = 0;
  for (let i = 1; i < roundTrips.length; i++) {
    const rt = roundTrips[i];
    if (rt.boughtQty <= 0) continue;
    if (rt.soldQty >= rt.boughtQty) {
      completedCount++;
      if (rt.realizedPnl > 0) completedWins++;
    } else if (rt.soldQty > 0) {
      partialCount++;
      if (rt.realizedPnl > 0) partialWins++;
    }
  }
  const totalTrades = completedCount > 0 ? completedCount : partialCount;
  const winTrips = completedCount > 0 ? completedWins : partialWins;
  const winRate = totalTrades > 0 ? (winTrips / totalTrades) * 100 : 0;

  return {
    stats: {
      initial: initialCapital,
      final: finalNav,
      profit,
      profitPct: initialCapital > 0 ? (profit / initialCapital) * 100 : 0,
      maxDd,
      totalTrades,
      winRate,
      cagr: cagr * 100,
    },
    equity: equityHistory,
    trades: includeHistory ? [...tradesHistory].reverse() : [],
    closed: includeHistory ? [...closedTrades].reverse() : [],
    snapshots: includeHistory ? [...dailySnapshots].reverse() : [],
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

export function evaluateOptimizeComboSlice(
  ctx: BacktestPreparedContext,
  baseParams: BacktestParams,
  combos: BacktestOptimizeCombo[],
  isStart: string,
  isEnd: string,
  oosStart: string,
  oosEnd: string,
  objective: BacktestOptimizeObjective
): BacktestOptimizeRow[] {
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

  const rows: BacktestOptimizeRow[] = new Array(combos.length);
  for (let i = 0; i < combos.length; i++) {
    const c = combos[i];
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

    rows[i] = {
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
    };
  }
  return rows;
}

export function buildOptimizePlan(
  ctx: BacktestPreparedContext,
  baseParams: BacktestParams,
  spec: BacktestOptimizeSpec = {}
) {
  const inSamplePct = Math.max(50, Math.min(85, Math.round(spec.inSamplePct ?? 70)));
  const objective: BacktestOptimizeObjective = spec.objective ?? 'calmar';
  const maxCombos = Math.max(1, Math.min(64, Math.round(spec.maxCombos ?? 64)));

  const fullDates = ctx.allDatesAll.filter((d) => d >= baseParams.start_date && d <= baseParams.end_date);
  if (fullDates.length < 40) {
    return {
      valid: false as const,
      inSamplePct,
      objective,
      fullDays: fullDates.length,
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

  const combos: BacktestOptimizeCombo[] = [];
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

  return {
    valid: true as const,
    inSamplePct,
    objective,
    splitIdx,
    isStart,
    isEnd,
    oosStart,
    oosEnd,
    isDays: splitIdx,
    oosDays: fullDates.length - splitIdx,
    combos,
  };
}

export function runBacktestGridOptimizePrepared(
  ctx: BacktestPreparedContext,
  baseParams: BacktestParams,
  spec: BacktestOptimizeSpec = {}
): BacktestOptimizeResult {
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
      error: 'Cần tối thiểu 40 phiên giao dịch trong khoảng thời gian để chia kiểm định In-Sample / Out-of-Sample.',
    };
  }

  const rows = evaluateOptimizeComboSlice(
    ctx,
    baseParams,
    plan.combos,
    plan.isStart,
    plan.isEnd,
    plan.oosStart,
    plan.oosEnd,
    plan.objective
  );
  rows.sort((a, b) => b.score - a.score);
  const topRows = rows.slice(0, 25).map((r, idx) => ({ ...r, rank: idx + 1 }));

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
}

export function runBacktestGridOptimize(
  rawMap: Record<string, OhlcvBar[]>,
  baseParams: BacktestParams,
  spec: BacktestOptimizeSpec = {},
  industryMap: Record<string, string> = HARDCODED_HOSE_INDUSTRIES_MAPPING,
  pennySet?: Set<string>
): BacktestOptimizeResult {
  const ctx = prepareBacktestContext(rawMap, industryMap, pennySet);
  return runBacktestGridOptimizePrepared(ctx, baseParams, spec);
}


