export interface OrderBookLevel {
  price: number;
  vol: number;
}

export interface ParsedSsiPipeTick {
  symbol: string;
  exchange?: 'HOSE' | 'HNX' | 'UPCOM' | 'DER';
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
  fBuyVol?: number;
  fBuyValBil?: number;
  fSellVol?: number;
  fSellValBil?: number;
  fCurrentRoom?: number;
  bids?: OrderBookLevel[];
  asks?: OrderBookLevel[];
}

export function isDerivativeSymbol(sym: string): boolean {
  const s = String(sym || '').trim().toUpperCase();
  return /^(41I|41B|VN30F|V100F|GB05F|GB10F)/.test(s);
}

function parseSsiPrice(raw: string | undefined, isDeriv = false): number | null {
  if (!raw || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (isDeriv) return Number(n.toFixed(3));
  // SSI pipe stream sends equity prices in raw VND (e.g. 45750 -> 45.75 nghìn VNĐ)
  return n >= 500 ? n / 1000 : n;
}

function parseSsiSignedPrice(raw: string | undefined, isDeriv = false): number | null {
  if (!raw || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  if (isDeriv) return Number(n.toFixed(3));
  return Math.abs(n) >= 50 ? n / 1000 : n;
}

function parseSsiExchange(raw: string | undefined): 'HOSE' | 'HNX' | 'UPCOM' | 'DER' | undefined {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'HOSE' || s === 'HSX') return 'HOSE';
  if (s === 'HNX') return 'HNX';
  if (s === 'UPCOM') return 'UPCOM';
  if (s === 'DER' || s === 'DVX' || s === 'FU' || s === 'HNXDS') return 'DER';
  return undefined;
}

function parseNonNegInt(raw: string | undefined): number | undefined {
  if (!raw || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
}

function parseNonNegBil(raw: string | undefined): number | undefined {
  if (!raw || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Number((n / 1e9).toFixed(4)) : undefined;
}

function parseOrderLevels(
  parts: string[],
  startIdx: number,
  count: number,
  isDeriv: boolean
): OrderBookLevel[] {
  const out: OrderBookLevel[] = [];
  for (let i = 0; i < count; i++) {
    const px = parseSsiPrice(parts[startIdx + i * 2], isDeriv);
    const vol = parseNonNegInt(parts[startIdx + i * 2 + 1]);
    if (px !== null && px > 0 && vol !== undefined && vol > 0) {
      out.push({ price: px, vol });
    }
  }
  return out;
}

/**
 * Parses a live pipe-delimited frame from SSI `stockRealtimeByListV2`.
 * Format: `MAIN|S#<SYM>|bid1..bid10(20)|ask1..ask10(20)|matchedPrice(42)|matchedVol(43)|highest(44)|exchange(45)|lowest(46)|avg(47)|fBuyVol(48)|fBuyVal(49)|fSellVol(50)|fSellVal(51)|change(52)|pctChange(53)|nmTotalQty(54)|nmTotalVal(55)|...|ceil(59)|floor(60)|ref(61)|...|curRoom(65)|...|open(75)|...`
 *
 * Ignores non-MAIN frames (such as `ODD_LOT|...`) and frames without a valid matched price.
 */
export function parseSsiPipeTick(message: string): ParsedSsiPipeTick | null {
  if (!message || !message.startsWith('MAIN|')) return null;
  const parts = message.split('|');
  if (parts.length < 62) return null;

  const rawSym = parts[1] || '';
  const sym = rawSym.replace(/^S#/i, '').trim().toUpperCase();
  if (!sym) return null;

  const exchange = parseSsiExchange(parts[45]);
  const isDeriv = exchange === 'DER' || isDerivativeSymbol(sym);

  const last = parseSsiPrice(parts[42], isDeriv);
  if (last === null || last <= 0) return null;

  const ref = parseSsiPrice(parts[61], isDeriv);
  const ceil = parseSsiPrice(parts[59], isDeriv) ?? undefined;
  const floor = parseSsiPrice(parts[60], isDeriv) ?? undefined;
  const high = parseSsiPrice(parts[44], isDeriv) ?? undefined;
  const low = parseSsiPrice(parts[46], isDeriv) ?? undefined;
  const avg = parseSsiPrice(parts[47], isDeriv) ?? undefined;
  const open = parseSsiPrice(parts[75], isDeriv) ?? undefined;

  const rawChg = parseSsiSignedPrice(parts[52], isDeriv);
  const delta =
    rawChg !== null ? rawChg : ref && ref > 0 ? Number((last - ref).toFixed(4)) : 0;

  const rawPct = parts[53] !== '' && parts[53] !== undefined ? Number(parts[53]) : NaN;
  const pct = Number.isFinite(rawPct)
    ? rawPct
    : ref && ref > 0
    ? Number(((delta / ref) * 100).toFixed(2))
    : 0;

  const rawVol = Number(parts[54]);
  const volume = Number.isFinite(rawVol) && rawVol >= 0 ? Math.round(rawVol) : 0;

  const rawLastVol = Number(parts[43]);
  const lastVol = Number.isFinite(rawLastVol) && rawLastVol > 0 ? Math.round(rawLastVol) : undefined;

  const rawValVnd = Number(parts[55]);
  const value_bil =
    Number.isFinite(rawValVnd) && rawValVnd > 0
      ? Number((rawValVnd / 1e9).toFixed(3))
      : volume > 0
      ? Number(((last * volume * (isDeriv ? 100_000 : 1_000)) / 1e9).toFixed(3))
      : undefined;

  const fBuyVol = parseNonNegInt(parts[48]);
  const fBuyValBil = parseNonNegBil(parts[49]);
  const fSellVol = parseNonNegInt(parts[50]);
  const fSellValBil = parseNonNegBil(parts[51]);
  const fCurrentRoom = parseNonNegInt(parts[65]);

  const bids = parseOrderLevels(parts, 2, 3, isDeriv);
  const asks = parseOrderLevels(parts, 22, 3, isDeriv);

  return {
    symbol: sym,
    exchange: exchange ?? (isDeriv ? 'DER' : undefined),
    last,
    open,
    high,
    low,
    avg,
    ceil,
    floor,
    ref,
    delta,
    pct,
    volume,
    lastVol,
    value_bil,
    fBuyVol,
    fBuyValBil,
    fSellVol,
    fSellValBil,
    fCurrentRoom,
    bids: bids.length ? bids : undefined,
    asks: asks.length ? asks : undefined,
  };
}
