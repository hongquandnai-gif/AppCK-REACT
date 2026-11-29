import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CandlestickChart, RefreshCw, Zap } from 'lucide-react';
import {
  ALL_MAIN_INDICES,
  HARDCODED_HOSE_INDUSTRIES_MAPPING,
  INDUSTRY_GROUPS,
  MA_COLORS,
} from '../shared/constants';
import { DateInput } from '../components/DateInput';
import { DynamicOhlcChart } from '../components/DynamicOhlcChart';
import { SymbolSearchInput } from '../components/SymbolSearchInput';
import { useMarketStream, useSubscribeSymbols } from '../context/MarketStreamContext';
import { patchIntradayWithLiveTick, patchOhlcBarsWithTick } from '../utils/livePatch';
import {
  ErrorBanner,
  FieldLabel,
  LoadingBar,
  PrimaryButton,
  SecondaryButton,
  SectionCard,
  SegmentedControl,
  SubTabs,
  inputCls,
  tableHeadCls,
  tableRowCls,
} from '../components/UiPrimitives';
import type { StockCatalogItem } from '../types/catalog';
import {
  addDaysIso,
  colorSignedClass,
  fmtInt,
  fmtNum,
  fmtSigned,
  vnTodayIso,
} from '../utils/format';

interface Props {
  isActive?: boolean;
}

const FALLBACK_MA_COLORS = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b'];

export const ChartAnalysisWorkspace: React.FC<Props> = ({ isActive = true }) => {
  const { catalog, liveAuto, ticks, tickVersion, syncVersion } = useMarketStream();
  const today = useMemo(() => vnTodayIso(), []);
  const [subTab, setSubTab] = useState<'eod' | 'intraday'>('eod');

  const allCatalogItems = useMemo<StockCatalogItem[]>(() => {
    if (catalog?.list?.length) return catalog.list;
    const fallback: StockCatalogItem[] = ALL_MAIN_INDICES.map((s) => ({
      symbol: s,
      companyName: `Chỉ số ${s}`,
      industry: 'Chỉ số',
      exchange: 'INDEX',
      isIndex: true,
    }));
    for (const [sym, ind] of Object.entries(HARDCODED_HOSE_INDUSTRIES_MAPPING)) {
      if (ind === 'Chỉ số') continue;
      fallback.push({
        symbol: sym,
        companyName: sym,
        industry: ind,
        exchange: 'HOSE',
      });
    }
    return fallback;
  }, [catalog]);

  const industryOptions = useMemo(
    () => (catalog?.industries?.length ? catalog.industries : INDUSTRY_GROUPS),
    [catalog]
  );

  // --- 4.1 EOD Technical Chart ---
  const [exchangeSel, setExchangeSel] = useState<'ALL' | 'HOSE' | 'HNX' | 'UPCOM' | 'INDEX'>('ALL');
  const [indSel, setIndSel] = useState('Tất cả ngành');
  const [symSel, setSymSel] = useState('FPT');

  const filteredEodItems = useMemo(() => {
    return allCatalogItems.filter((item) => {
      if (exchangeSel !== 'ALL' && item.exchange !== exchangeSel) return false;
      if (indSel === 'Chỉ số') return item.exchange === 'INDEX';
      if (indSel !== 'Tất cả ngành') return item.industry === indSel;
      return true;
    });
  }, [allCatalogItems, exchangeSel, indSel]);

  const [hStart, setHStart] = useState(() => addDaysIso(today, -365));
  const [hEnd, setHEnd] = useState(today);
  const [hTf, setHTf] = useState<'D' | 'W' | 'M'>('D');
  const [maSel, setMaSel] = useState<number[]>([10, 20, 50]);
  const [customMaTxt, setCustomMaTxt] = useState('');
  const [showMaVol, setShowMaVol] = useState(true);
  const [showAth, setShowAth] = useState(true);

  const activeMas = useMemo(() => {
    const set = new Set<number>(maSel);
    if (customMaTxt.trim()) {
      for (const part of customMaTxt.split(/[,;\s]+/)) {
        const n = Number(part);
        if (Number.isInteger(n) && n > 1 && n < 500) set.add(n);
      }
    }
    return [...set].sort((a, b) => a - b);
  }, [maSel, customMaTxt]);

  const [eodData, setEodData] = useState<any>(null);
  const [eodLoading, setEodLoading] = useState(false);
  const [eodError, setEodError] = useState<string | null>(null);

  const loadEod = useCallback(
    async (silent = false) => {
      const sym = symSel.trim().toUpperCase();
      if (!sym) return;
      if (!silent) {
        setEodLoading(true);
        setEodError(null);
      }
      try {
        const q = new URLSearchParams({
          symbol: sym,
          start: hStart,
          end: hEnd,
          tf: hTf,
          mas: activeMas.join(','),
        });
        const resp = await fetch(`/api/chart/eod?${q.toString()}`);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        setEodData(await resp.json());
        setEodError(null);
      } catch (err: any) {
        if (!silent) {
          setEodError(err?.message || 'Không thể tải dữ liệu biểu đồ');
        }
      } finally {
        if (!silent) setEodLoading(false);
      }
    },
    [symSel, hStart, hEnd, hTf, activeMas]
  );

  const eodSubSyms = useMemo(() => {
    const sym = symSel.trim().toUpperCase();
    return sym ? [sym] : [];
  }, [symSel]);

  useSubscribeSymbols(
    eodSubSyms,
    isActive && subTab === 'eod' && hEnd >= today && liveAuto && eodSubSyms.length > 0
  );

  useEffect(() => {
    if (subTab !== 'eod') return;
    loadEod(false);
  }, [subTab, loadEod]);

  useEffect(() => {
    if (!liveAuto || !isActive || subTab !== 'eod' || hEnd < today) return;
    const sym = symSel.trim().toUpperCase();
    const tick = ticks[sym];
    if (!tick) return;
    setEodData((prev: any) => {
      if (!prev || prev.empty || prev.symbol !== sym || !prev.bars?.length) return prev;
      const effectiveTick = hTf === 'D' ? tick : { ...tick, tradeDate: undefined };
      const nextBars = patchOhlcBarsWithTick(prev.bars, effectiveTick, {
        isIntraday: false,
        activeMas,
        showMaVol,
      });
      const isWsTick = tick.liveSource === 'SSI_WS';
      if (nextBars === prev.bars && (!isWsTick || prev.liveWsActive)) return prev;
      const lastBar = nextBars[nextBars.length - 1];
      const nextAth = Math.max(prev.rawAth || 0, tick.high || 0, tick.last);
      const nextSource =
        isWsTick && prev.source && !String(prev.source).includes('SSI WS')
          ? `${prev.source} + SSI WS`
          : prev.source;
      return {
        ...prev,
        bars: nextBars,
        rawAth: nextAth,
        resolvedDate: lastBar?.date || prev.resolvedDate,
        resolvedDateDisplay: lastBar?.dtDisplay || prev.resolvedDateDisplay,
        source: nextSource,
        liveWsActive: isWsTick || prev.liveWsActive,
        liveTime: tick.time || prev.liveTime,
      };
    });
  }, [tickVersion, ticks, symSel, liveAuto, isActive, subTab, hEnd, today, hTf, activeMas, showMaVol]);

  const eodMaInfo = useMemo(() => {
    const list = activeMas.map((p, idx) => ({
      key: `MA${p}`,
      label: `MA${p}`,
      color: MA_COLORS[p] || FALLBACK_MA_COLORS[idx % FALLBACK_MA_COLORS.length],
    }));
    if (showMaVol) {
      list.push({ key: 'MA20_Vol', label: 'MA20 Vol', color: '#d946ef' });
    }
    return list;
  }, [activeMas, showMaVol]);

  const eodHlines = useMemo(() => {
    if (!showAth || !eodData?.bars?.length) return [];
    const lastC = eodData.bars[eodData.bars.length - 1].close;
    return [
      {
        y: eodData.rawAth,
        color: '#9333ea',
        dash: 'dash',
        label: `ATH: ${fmtNum(eodData.rawAth, 2)}`,
      },
      {
        y: lastC,
        color: '#0284c7',
        dash: 'dot',
        label: `Giá: ${fmtNum(lastC, 2)}`,
      },
    ];
  }, [showAth, eodData]);

  const toggleMa = (w: number) => {
    setMaSel((prev) => (prev.includes(w) ? prev.filter((x) => x !== w) : [...prev, w]));
  };

  // --- 4.2 Intraday Chart & Real Tick-by-Tick Matched Tape ---
  const [inSym, setInSym] = useState('FPT');
  const [inDate, setInDate] = useState(today);
  const [inTf, setInTf] = useState('1');
  const [intraPane, setIntraPane] = useState<'tape' | 'levels' | 'bars'>('tape');
  const [intraData, setIntraData] = useState<any>(null);
  const [intraLoading, setIntraLoading] = useState(false);
  const [intraError, setIntraError] = useState<string | null>(null);

  const loadIntraday = useCallback(
    async (forceRefresh = false, silent = false) => {
      const sym = inSym.trim().toUpperCase();
      if (!sym) return;
      if (!silent) {
        setIntraLoading(true);
        setIntraError(null);
      }
      try {
        const q = new URLSearchParams({
          symbol: sym,
          date: inDate,
          tf: inTf,
          refresh: forceRefresh ? '1' : '0',
        });
        const resp = await fetch(`/api/chart/intraday?${q.toString()}`);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const json = await resp.json();
        setIntraData(json);
        if (!silent) {
          setIntraPane(Array.isArray(json.trades) && json.trades.length > 0 ? 'tape' : 'bars');
        }
        setIntraError(null);
      } catch (err: any) {
        if (!silent) {
          setIntraError(err?.message || 'Không thể tải dữ liệu khớp lệnh');
        }
      } finally {
        if (!silent) setIntraLoading(false);
      }
    },
    [inSym, inDate, inTf]
  );

  const intraSubSyms = useMemo(() => {
    const sym = inSym.trim().toUpperCase();
    return sym ? [sym] : [];
  }, [inSym]);

  useSubscribeSymbols(
    intraSubSyms,
    isActive && subTab === 'intraday' && inDate >= today && liveAuto && intraSubSyms.length > 0
  );

  useEffect(() => {
    if (subTab !== 'intraday') return;
    loadIntraday(false, false);
  }, [subTab, loadIntraday]);

  useEffect(() => {
    if (!liveAuto || !isActive || subTab !== 'intraday' || inDate < today) return;
    const sym = inSym.trim().toUpperCase();
    const tick = ticks[sym];
    if (!tick) return;
    const tfMinutes = Math.max(1, Number(inTf) || 1);
    setIntraData((prev: any) => patchIntradayWithLiveTick(prev, tick, tfMinutes));
  }, [tickVersion, ticks, inSym, inTf, liveAuto, isActive, subTab, inDate, today]);

  const vnPriceTone = useCallback(
    (px: number | null | undefined, ref?: number | null, ceil?: number | null, floor?: number | null) => {
      if (px === null || px === undefined || !Number.isFinite(px)) {
        return 'text-slate-700 dark:text-slate-300';
      }
      if (ceil && Math.abs(px - ceil) < 0.005) return 'text-fuchsia-600 dark:text-fuchsia-400';
      if (floor && Math.abs(px - floor) < 0.005) return 'text-sky-600 dark:text-sky-400';
      if (ref && ref > 0) {
        if (px > ref + 0.001) return 'text-emerald-600 dark:text-emerald-400';
        if (px < ref - 0.001) return 'text-red-600 dark:text-red-400';
        return 'text-amber-600 dark:text-amber-400';
      }
      return 'text-slate-900 dark:text-slate-100';
    },
    []
  );

  const intraHlines = useMemo(() => {
    const refPx = intraData?.quote?.ref;
    if (!refPx || !Number.isFinite(refPx) || refPx <= 0 || intraData?.fallbackToDaily) return [];
    return [
      {
        y: refPx,
        color: '#d97706',
        dash: 'dot',
        label: `TC: ${fmtNum(refPx, 2)}`,
      },
    ];
  }, [intraData?.quote?.ref, intraData?.fallbackToDaily]);

  const lastIntraSyncRef = useRef(syncVersion.board);
  useEffect(() => {
    if (syncVersion.board === lastIntraSyncRef.current) return;
    lastIntraSyncRef.current = syncVersion.board;
    if (!liveAuto || !isActive || subTab !== 'intraday' || inDate !== today) return;
    loadIntraday(false, true);
  }, [syncVersion.board, liveAuto, isActive, subTab, inDate, today, loadIntraday]);

  const counts = catalog?.counts;

  return (
    <div>
      <SubTabs
        active={subTab}
        onChange={(id) => setSubTab(id as any)}
        tabs={[
          {
            id: 'eod',
            label: 'Biểu Đồ Kỹ Thuật (EOD)',
            icon: <CandlestickChart className="w-3.5 h-3.5" strokeWidth={2} />,
          },
          {
            id: 'intraday',
            label: 'Khớp Lệnh Trong Phiên & Bảng Giá',
            icon: <Zap className="w-3.5 h-3.5" strokeWidth={2} />,
          },
        ]}
      />

      {subTab === 'eod' && (
        <div className="space-y-3.5">
          <SectionCard className="p-3.5 space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-2">
                <FieldLabel label="Sàn giao dịch">
                  <select
                    value={exchangeSel}
                    onChange={(e) => {
                      const nextEx = e.target.value as 'ALL' | 'HOSE' | 'HNX' | 'UPCOM' | 'INDEX';
                      setExchangeSel(nextEx);
                      if (nextEx === 'INDEX') setIndSel('Chỉ số');
                      else if (indSel === 'Chỉ số') setIndSel('Tất cả ngành');
                    }}
                    className={inputCls}
                  >
                    <option value="ALL">
                      Tất cả ({counts ? counts.total + counts.INDEX : allCatalogItems.length})
                    </option>
                    <option value="HOSE">HOSE ({counts?.HOSE ?? '—'})</option>
                    <option value="HNX">HNX ({counts?.HNX ?? '—'})</option>
                    <option value="UPCOM">UPCOM ({counts?.UPCOM ?? '—'})</option>
                    <option value="INDEX">Chỉ số ({counts?.INDEX ?? ALL_MAIN_INDICES.length})</option>
                  </select>
                </FieldLabel>
              </div>
              <div className="md:col-span-2">
                <FieldLabel label="Nhóm ngành">
                  <select
                    value={indSel}
                    onChange={(e) => {
                      const nextInd = e.target.value;
                      setIndSel(nextInd);
                      if (nextInd === 'Chỉ số') setExchangeSel('INDEX');
                      else if (exchangeSel === 'INDEX') setExchangeSel('ALL');
                    }}
                    className={inputCls}
                  >
                    {industryOptions.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </FieldLabel>
              </div>
              <div className="md:col-span-3">
                <FieldLabel label={`Mã CP / Chỉ số (${filteredEodItems.length} mã)`}>
                  <SymbolSearchInput
                    value={symSel}
                    onSelect={(s) => setSymSel(s)}
                    items={filteredEodItems}
                    placeholder="Gõ mã bất kỳ (FPT, CEO, BSR...)"
                  />
                </FieldLabel>
              </div>
              <div className="md:col-span-2">
                <FieldLabel label="Từ ngày">
                  <DateInput value={hStart} onChange={setHStart} />
                </FieldLabel>
              </div>
              <div className="md:col-span-2">
                <FieldLabel label="Đến ngày">
                  <DateInput value={hEnd} onChange={setHEnd} />
                </FieldLabel>
              </div>
              <div className="md:col-span-1">
                <FieldLabel label="Khung">
                  <select
                    value={hTf}
                    onChange={(e) => setHTf(e.target.value as 'D' | 'W' | 'M')}
                    className={inputCls}
                  >
                    <option value="D">Ngày</option>
                    <option value="W">Tuần</option>
                    <option value="M">Tháng</option>
                  </select>
                </FieldLabel>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="md:col-span-5">
                <div className="text-[11.5px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  Đường MA
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[10, 20, 50, 100, 200].map((w) => {
                    const active = maSel.includes(w);
                    return (
                      <button
                        key={w}
                        type="button"
                        onClick={() => toggleMa(w)}
                        className={`h-8 px-2.5 rounded-lg text-[12px] font-semibold font-mono border cursor-pointer transition-colors ${
                          active
                            ? 'text-white border-transparent'
                            : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                        style={active ? { backgroundColor: MA_COLORS[w] } : undefined}
                      >
                        MA{w}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="md:col-span-3">
                <FieldLabel label="Custom MA">
                  <input
                    type="text"
                    value={customMaTxt}
                    onChange={(e) => setCustomMaTxt(e.target.value)}
                    placeholder="vd: 5, 15"
                    className={inputCls}
                  />
                </FieldLabel>
              </div>
              <div className="md:col-span-2 flex items-center h-9">
                <label className="inline-flex items-center gap-2 text-[13px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showMaVol}
                    onChange={(e) => setShowMaVol(e.target.checked)}
                    className="w-4 h-4 rounded accent-sky-600"
                  />
                  MA20 Vol
                </label>
              </div>
              <div className="md:col-span-2 flex items-center h-9">
                <label className="inline-flex items-center gap-2 text-[13px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showAth}
                    onChange={(e) => setShowAth(e.target.checked)}
                    className="w-4 h-4 rounded accent-sky-600"
                  />
                  Đỉnh LS (ATH)
                </label>
              </div>
            </div>
          </SectionCard>

          {eodLoading && <LoadingBar text={`Đang tải dữ liệu biểu đồ ${symSel}...`} />}

          {eodError && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ErrorBanner
                message={`Lỗi tải dữ liệu biểu đồ ${symSel}: ${eodError}`}
                className="flex-1"
              />
              <SecondaryButton onClick={() => loadEod(false)}>Thử lại</SecondaryButton>
            </div>
          )}

          {!eodLoading && !eodError && eodData?.empty && (
            <div className="p-4 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 rounded-xl text-amber-900 dark:text-amber-200 text-[13px] flex flex-wrap items-center justify-between gap-2">
              <span>
                Không có dữ liệu giao dịch cho mã <strong className="font-mono">{symSel}</strong> trong
                khoảng ngày đã chọn. Hãy kiểm tra lại mã hoặc nới rộng khoảng thời gian.
              </span>
              <SecondaryButton onClick={() => loadEod(false)}>Tải lại</SecondaryButton>
            </div>
          )}

          {eodData && !eodData.empty && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-slate-400 px-1">
                <strong className="font-mono text-slate-900 dark:text-slate-100">
                  {eodData.symbol}
                </strong>
                {eodData.exchange && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-semibold text-sky-600 dark:text-sky-400">
                      {eodData.exchange === 'INDEX' ? 'Chỉ số' : eodData.exchange}
                    </span>
                  </>
                )}
                {eodData.companyName && eodData.companyName !== eodData.symbol && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {eodData.companyName}
                    </span>
                  </>
                )}
                {eodData.industry && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span>{eodData.industry}</span>
                  </>
                )}
                {eodData.resolvedDateDisplay && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="tabular-nums">
                      Phiên gần nhất: {eodData.resolvedDateDisplay}
                    </span>
                  </>
                )}
                {eodData.source && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span>Nguồn: {eodData.source}</span>
                  </>
                )}
                {eodData.liveWsActive && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="inline-flex items-center gap-1 font-semibold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      SSI WS{eodData.liveTime ? ` (${eodData.liveTime})` : ''}
                    </span>
                  </>
                )}
              </div>

              <DynamicOhlcChart
                symbol={eodData.symbol}
                bars={eodData.bars}
                maInfo={eodMaInfo}
                showVolume
                showMaVol={showMaVol}
                hlines={eodHlines}
                height={560}
                uirevision={`eod_${eodData.symbol}_${hTf}`}
              />
            </div>
          )}
        </div>
      )}

      {subTab === 'intraday' && (
        <div className="space-y-3.5">
          <SectionCard className="p-3.5">
            <div className="grid grid-cols-2 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <FieldLabel label="Mã CP / Chỉ số (3 sàn HOSE · HNX · UPCOM)">
                  <SymbolSearchInput
                    value={inSym}
                    onSelect={(s) => setInSym(s)}
                    items={allCatalogItems}
                    placeholder="Tìm hoặc nhập mã (VD: FPT, CEO, BSR...)"
                  />
                </FieldLabel>
              </div>
              <div className="md:col-span-3">
                <FieldLabel label="Ngày khớp lệnh">
                  <DateInput value={inDate} onChange={setInDate} />
                </FieldLabel>
              </div>
              <div className="md:col-span-2">
                <FieldLabel label="Khung nến">
                  <select
                    value={inTf}
                    onChange={(e) => setInTf(e.target.value)}
                    className={inputCls}
                  >
                    {['1', '5', '15', '30', '60'].map((m) => (
                      <option key={m} value={m}>
                        {m} phút
                      </option>
                    ))}
                  </select>
                </FieldLabel>
              </div>
              <div className="md:col-span-3">
                <PrimaryButton
                  onClick={() => loadIntraday(true, false)}
                  loading={intraLoading}
                  className="w-full"
                >
                  {!intraLoading && <RefreshCw className="w-3.5 h-3.5" />}
                  Cập nhật
                </PrimaryButton>
              </div>
            </div>
          </SectionCard>

          {intraLoading && <LoadingBar text={`Đang tải dữ liệu khớp lệnh ${inSym}...`} />}

          {intraError && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ErrorBanner
                message={`Lỗi tải dữ liệu khớp lệnh ${inSym}: ${intraError}`}
                className="flex-1"
              />
              <SecondaryButton onClick={() => loadIntraday(true, false)}>Thử lại</SecondaryButton>
            </div>
          )}

          {!intraLoading && !intraError && intraData?.empty && (
            <div className="p-4 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/60 rounded-xl text-sky-900 dark:text-sky-200 text-[13px]">
              Không tìm thấy dữ liệu khớp lệnh hoặc dữ liệu EOD cho mã{' '}
              <strong className="font-mono">{inSym}</strong>.
            </div>
          )}

          {intraData && !intraData.empty && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-slate-400 px-1">
                <strong className="font-mono text-slate-900 dark:text-slate-100">
                  {intraData.symbol}
                </strong>
                {intraData.exchange && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-semibold text-sky-600 dark:text-sky-400">
                      {intraData.exchange === 'INDEX' ? 'Chỉ số' : intraData.exchange}
                    </span>
                  </>
                )}
                {intraData.companyName && intraData.companyName !== intraData.symbol && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {intraData.companyName}
                    </span>
                  </>
                )}
                {intraData.resolvedDateDisplay && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                      {intraData.fallbackToDaily
                        ? `Dữ liệu EOD gần nhất đến ${intraData.resolvedDateDisplay}`
                        : `Phiên khớp lệnh: ${intraData.resolvedDateDisplay}`}
                    </span>
                  </>
                )}
                {intraData.tapeSource && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span>Sổ lệnh: {intraData.tapeSource}</span>
                  </>
                )}
                {intraData.totalTradeCount > 0 && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="tabular-nums">
                      <strong className="font-mono text-slate-800 dark:text-slate-200">
                        {fmtInt(intraData.totalTradeCount)}
                      </strong>{' '}
                      lệnh khớp
                    </span>
                  </>
                )}
                {intraData.liveWsActive && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="inline-flex items-center gap-1 font-semibold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      SSI WS{intraData.liveTime ? ` (${intraData.liveTime})` : ''}
                    </span>
                  </>
                )}
                {!intraData.fallbackToDaily &&
                  intraData.resolvedDate &&
                  intraData.requestedDate &&
                  intraData.resolvedDate !== intraData.requestedDate && (
                    <>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-amber-600 dark:text-amber-400">
                        Ngày {intraData.requestedDateDisplay} chưa có giao dịch, tự động hiển thị phiên gần nhất
                      </span>
                    </>
                  )}
                {intraData.fallbackToDaily && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-amber-600 dark:text-amber-400">
                      Chưa có nến theo phút, tự động hiển thị 30 phiên EOD gần nhất
                    </span>
                  </>
                )}
              </div>

              {intraData.quote && (() => {
                const q = intraData.quote;
                const bids: { price: number; vol: number }[] = Array.isArray(q.bids) ? q.bids : [];
                const asks: { price: number; vol: number }[] = Array.isArray(q.asks) ? q.asks : [];
                const maxBookVol = Math.max(
                  1,
                  ...bids.map((b) => b.vol || 0),
                  ...asks.map((a) => a.vol || 0)
                );
                const hasBook = bids.length > 0 || asks.length > 0;

                return (
                  <SectionCard className="p-3.5">
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                      <div className="lg:col-span-3 flex flex-col justify-center">
                        <div className="flex items-baseline gap-2.5 flex-wrap">
                          <span
                            className={`text-[28px] leading-none font-extrabold font-mono tabular-nums tracking-tight ${vnPriceTone(
                              q.last,
                              q.ref,
                              q.ceil,
                              q.floor
                            )}`}
                          >
                            {fmtNum(q.last, 2)}
                          </span>
                          <span
                            className={`text-[13.5px] font-bold font-mono tabular-nums ${vnPriceTone(
                              q.last,
                              q.ref,
                              q.ceil,
                              q.floor
                            )}`}
                          >
                            {fmtSigned(q.delta, 2)} ({fmtSigned(q.pct, 2, '%')})
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-mono tabular-nums">
                          {q.ceil !== null && (
                            <span className="text-slate-500 dark:text-slate-400">
                              Trần{' '}
                              <strong className="text-fuchsia-600 dark:text-fuchsia-400">
                                {fmtNum(q.ceil, 2)}
                              </strong>
                            </span>
                          )}
                          {q.ref !== null && (
                            <span className="text-slate-500 dark:text-slate-400">
                              TC{' '}
                              <strong className="text-amber-600 dark:text-amber-400">
                                {fmtNum(q.ref, 2)}
                              </strong>
                            </span>
                          )}
                          {q.floor !== null && (
                            <span className="text-slate-500 dark:text-slate-400">
                              Sàn{' '}
                              <strong className="text-sky-600 dark:text-sky-400">
                                {fmtNum(q.floor, 2)}
                              </strong>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="lg:col-span-5 grid grid-cols-3 sm:grid-cols-4 gap-x-3 gap-y-2 border-t lg:border-t-0 lg:border-l border-slate-100 dark:border-slate-800 pt-2.5 lg:pt-0 lg:pl-4 text-[12px] tabular-nums">
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Mở cửa</div>
                          <div
                            className={`font-mono font-semibold ${vnPriceTone(
                              q.open,
                              q.ref,
                              q.ceil,
                              q.floor
                            )}`}
                          >
                            {q.open !== null ? fmtNum(q.open, 2) : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Cao nhất</div>
                          <div
                            className={`font-mono font-semibold ${vnPriceTone(
                              q.high,
                              q.ref,
                              q.ceil,
                              q.floor
                            )}`}
                          >
                            {q.high !== null ? fmtNum(q.high, 2) : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Thấp nhất</div>
                          <div
                            className={`font-mono font-semibold ${vnPriceTone(
                              q.low,
                              q.ref,
                              q.ceil,
                              q.floor
                            )}`}
                          >
                            {q.low !== null ? fmtNum(q.low, 2) : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Bình quân</div>
                          <div
                            className={`font-mono font-semibold ${vnPriceTone(
                              q.avg,
                              q.ref,
                              q.ceil,
                              q.floor
                            )}`}
                          >
                            {q.avg !== null ? fmtNum(q.avg, 2) : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">Tổng KL</div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {fmtInt(q.volume)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">GT Khớp</div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {q.valueBil !== null ? `${fmtNum(q.valueBil, 1)} Tỷ` : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">NN Mua</div>
                          <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                            {q.fBuyVol > 0 ? fmtInt(q.fBuyVol) : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">NN Bán</div>
                          <div className="font-mono font-semibold text-red-600 dark:text-red-400">
                            {q.fSellVol > 0 ? fmtInt(q.fSellVol) : '—'}
                          </div>
                        </div>
                      </div>

                      <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-100 dark:border-slate-800 pt-2.5 lg:pt-0 lg:pl-4">
                        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5">
                          <span>Dư Mua (3 bước)</span>
                          <span>Dư Bán (3 bước)</span>
                        </div>
                        {hasBook ? (
                          <div className="space-y-1 font-mono text-[12px] tabular-nums">
                            {[0, 1, 2].map((lvlIdx) => {
                              const bid = bids[lvlIdx];
                              const ask = asks[lvlIdx];
                              const bidW = bid ? Math.min(100, (bid.vol / maxBookVol) * 100) : 0;
                              const askW = ask ? Math.min(100, (ask.vol / maxBookVol) * 100) : 0;
                              return (
                                <div key={lvlIdx} className="grid grid-cols-2 gap-2">
                                  <div className="relative flex items-center justify-between px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-800/50 overflow-hidden">
                                    <div
                                      className="absolute inset-y-0 right-0 bg-emerald-500/15 dark:bg-emerald-500/20 pointer-events-none"
                                      style={{ width: `${bidW}%` }}
                                    />
                                    <span className="relative text-slate-600 dark:text-slate-300">
                                      {bid ? fmtInt(bid.vol) : '—'}
                                    </span>
                                    <span
                                      className={`relative font-semibold ${vnPriceTone(
                                        bid?.price,
                                        q.ref,
                                        q.ceil,
                                        q.floor
                                      )}`}
                                    >
                                      {bid ? fmtNum(bid.price, 2) : '—'}
                                    </span>
                                  </div>
                                  <div className="relative flex items-center justify-between px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-800/50 overflow-hidden">
                                    <div
                                      className="absolute inset-y-0 left-0 bg-red-500/15 dark:bg-red-500/20 pointer-events-none"
                                      style={{ width: `${askW}%` }}
                                    />
                                    <span
                                      className={`relative font-semibold ${vnPriceTone(
                                        ask?.price,
                                        q.ref,
                                        q.ceil,
                                        q.floor
                                      )}`}
                                    >
                                      {ask ? fmtNum(ask.price, 2) : '—'}
                                    </span>
                                    <span className="relative text-slate-600 dark:text-slate-300">
                                      {ask ? fmtInt(ask.vol) : '—'}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-[12px] text-slate-400 dark:text-slate-500 py-2">
                            Chưa có dữ liệu bước giá chờ khớp (ngoài giờ giao dịch hoặc mã chỉ số).
                          </div>
                        )}
                      </div>
                    </div>
                  </SectionCard>
                );
              })()}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                <SectionCard className="lg:col-span-5 p-3 flex flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                    <SegmentedControl
                      value={intraPane}
                      onChange={setIntraPane}
                      options={[
                        {
                          value: 'tape',
                          label: `Khớp lệnh thực tế${
                            intraData.trades?.length ? ` (${intraData.trades.length})` : ''
                          }`,
                        },
                        { value: 'levels', label: 'Bước giá' },
                        { value: 'bars', label: 'Nến theo phút' },
                      ]}
                    />
                  </div>

                  {intraPane === 'tape' && (() => {
                    const trades: any[] = Array.isArray(intraData.trades) ? intraData.trades : [];
                    const buyV = Number(intraData.buyActiveVol || 0);
                    const sellV = Number(intraData.sellActiveVol || 0);
                    const neuV = Number(intraData.neutralVol || 0);
                    const totActive = buyV + sellV + neuV;
                    const buyPct = totActive > 0 ? (buyV / totActive) * 100 : 0;
                    const sellPct = totActive > 0 ? (sellV / totActive) * 100 : 0;
                    const q = intraData.quote;

                    return (
                      <div className="flex flex-col flex-1 min-h-0 mt-2.5">
                        {totActive > 0 && (
                          <div className="mb-2.5 space-y-1">
                            <div className="flex items-center justify-between text-[11.5px] font-mono tabular-nums">
                              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                Mua chủ động: {buyPct.toFixed(1)}% ({fmtInt(buyV)})
                              </span>
                              <span className="text-red-600 dark:text-red-400 font-semibold">
                                Bán: {sellPct.toFixed(1)}% ({fmtInt(sellV)})
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 flex">
                              <div
                                className="bg-emerald-500 transition-all duration-300"
                                style={{ width: `${buyPct}%` }}
                              />
                              <div
                                className="bg-red-500 transition-all duration-300"
                                style={{ width: `${sellPct}%` }}
                              />
                            </div>
                          </div>
                        )}

                        {trades.length > 0 ? (
                          <div className="overflow-auto max-h-[455px] -mx-1 px-1">
                            <table className="w-full text-[12px] border-collapse">
                              <thead className={`${tableHeadCls} sticky top-0 z-10`}>
                                <tr className="text-right">
                                  <th className="py-2 px-2 text-left">Thời gian</th>
                                  <th className="py-2 px-1.5">Giá</th>
                                  <th className="py-2 px-1.5">+/- (%)</th>
                                  <th className="py-2 px-1.5">KL Khớp</th>
                                  <th className="py-2 px-2 text-center">M/B</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                                {trades.map((t: any, idx: number) => {
                                  const isBuy = t.side === 'B';
                                  const isSell = t.side === 'S';
                                  return (
                                    <tr
                                      key={`${t.id || t.time}_${idx}`}
                                      className={`${tableRowCls} text-right ${
                                        t.source === 'SSI_WS' && idx < 3
                                          ? 'bg-sky-50/70 dark:bg-sky-950/30'
                                          : ''
                                      }`}
                                    >
                                      <td className="py-1.5 px-2 text-left text-slate-600 dark:text-slate-300">
                                        {t.time}
                                      </td>
                                      <td
                                        className={`py-1.5 px-1.5 font-semibold ${vnPriceTone(
                                          t.price,
                                          q?.ref,
                                          q?.ceil,
                                          q?.floor
                                        )}`}
                                      >
                                        {fmtNum(t.price, 2)}
                                      </td>
                                      <td className={`py-1.5 px-1.5 ${colorSignedClass(t.pct)}`}>
                                        {fmtSigned(t.delta, 2)} ({fmtSigned(t.pct, 2, '%')})
                                      </td>
                                      <td className="py-1.5 px-1.5 font-semibold text-slate-900 dark:text-slate-100">
                                        {fmtInt(t.vol)}
                                      </td>
                                      <td className="py-1.5 px-2 text-center font-sans font-bold text-[11px]">
                                        {isBuy ? (
                                          <span className="text-emerald-600 dark:text-emerald-400">
                                            M
                                          </span>
                                        ) : isSell ? (
                                          <span className="text-red-600 dark:text-red-400">B</span>
                                        ) : (
                                          <span className="text-amber-600 dark:text-amber-400">
                                            ATO/C
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <div className="p-4 text-[12.5px] text-slate-500 dark:text-slate-400">
                            Chưa có sổ lệnh tick-by-tick cho {intraData.symbol} vào ngày{' '}
                            {intraData.requestedDateDisplay} (áp dụng cho cổ phiếu phiên gần nhất /
                            trực tiếp). Chuyển sang mục <strong>Nến theo phút</strong> để xem chi
                            tiết OHLCV.
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {intraPane === 'levels' && (() => {
                    const levels: any[] = Array.isArray(intraData.priceLevels)
                      ? intraData.priceLevels
                      : [];
                    const maxLvlVol = Math.max(1, ...levels.map((l) => l.totalVol || 0));
                    const totLvlVol = levels.reduce((s, l) => s + (l.totalVol || 0), 0);
                    const q = intraData.quote;

                    return levels.length > 0 ? (
                      <div className="overflow-auto max-h-[495px] mt-2.5 -mx-1 px-1">
                        <table className="w-full text-[12px] border-collapse">
                          <thead className={`${tableHeadCls} sticky top-0 z-10`}>
                            <tr className="text-right">
                              <th className="py-2 px-2 text-left">Mức giá</th>
                              <th className="py-2 px-2">KL Khớp</th>
                              <th className="py-2 px-2 text-left w-[42%]">Mua / Bán chủ động</th>
                              <th className="py-2 px-2">Tỷ trọng</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                            {levels.map((l: any) => {
                              const barW = Math.min(100, (l.totalVol / maxLvlVol) * 100);
                              const buyShare = l.totalVol > 0 ? (l.buyVol / l.totalVol) * 100 : 0;
                              const sellShare = l.totalVol > 0 ? (l.sellVol / l.totalVol) * 100 : 0;
                              const weight = totLvlVol > 0 ? (l.totalVol / totLvlVol) * 100 : 0;
                              return (
                                <tr key={l.price} className={`${tableRowCls} text-right`}>
                                  <td
                                    className={`py-1.5 px-2 text-left font-semibold ${vnPriceTone(
                                      l.price,
                                      q?.ref,
                                      q?.ceil,
                                      q?.floor
                                    )}`}
                                  >
                                    {fmtNum(l.price, 2)}
                                  </td>
                                  <td className="py-1.5 px-2 font-semibold text-slate-900 dark:text-slate-100">
                                    {fmtInt(l.totalVol)}
                                  </td>
                                  <td className="py-1.5 px-2">
                                    <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded overflow-hidden">
                                      <div className="h-full flex" style={{ width: `${barW}%` }}>
                                        <div
                                          className="bg-emerald-500 h-full"
                                          style={{ width: `${buyShare}%` }}
                                        />
                                        <div
                                          className="bg-red-500 h-full"
                                          style={{ width: `${sellShare}%` }}
                                        />
                                        <div
                                          className="bg-amber-400 h-full flex-1"
                                        />
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-1.5 px-2 text-slate-500 dark:text-slate-400">
                                    {weight.toFixed(1)}%
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="p-4 text-[12.5px] text-slate-500 dark:text-slate-400 mt-2">
                        Chưa có phân bổ khối lượng theo bước giá cho phiên này.
                      </div>
                    );
                  })()}

                  {intraPane === 'bars' && (
                    <div className="overflow-auto max-h-[495px] mt-2.5 -mx-1 px-1">
                      <table className="w-full text-[12px] border-collapse">
                        <thead className={`${tableHeadCls} sticky top-0 z-10`}>
                          <tr className="text-right">
                            <th className="py-2 px-2 text-left">
                              {intraData.fallbackToDaily ? 'Ngày' : 'Giờ'}
                            </th>
                            <th className="py-2 px-1.5">Open</th>
                            <th className="py-2 px-1.5">High</th>
                            <th className="py-2 px-1.5">Low</th>
                            <th className="py-2 px-1.5">Close</th>
                            <th className="py-2 px-1.5">%</th>
                            <th className="py-2 px-2">Volume</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                          {[...(intraData.bars || [])].reverse().map((b: any, i: number) => (
                            <tr key={`${b.time}_${i}`} className={`${tableRowCls} text-right`}>
                              <td className="py-1.5 px-2 text-left font-semibold text-slate-700 dark:text-slate-300">
                                {b.time}
                              </td>
                              <td className="py-1.5 px-1.5 text-slate-600 dark:text-slate-400">
                                {fmtNum(b.open, 2)}
                              </td>
                              <td className="py-1.5 px-1.5 text-slate-600 dark:text-slate-400">
                                {fmtNum(b.high, 2)}
                              </td>
                              <td className="py-1.5 px-1.5 text-slate-600 dark:text-slate-400">
                                {fmtNum(b.low, 2)}
                              </td>
                              <td className="py-1.5 px-1.5 font-semibold text-slate-900 dark:text-slate-100">
                                {fmtNum(b.close, 2)}
                              </td>
                              <td className={`py-1.5 px-1.5 ${colorSignedClass(b.pct)}`}>
                                {fmtSigned(b.pct, 2, '%')}
                              </td>
                              <td className="py-1.5 px-2 text-slate-600 dark:text-slate-300">
                                {fmtInt(b.volume)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </SectionCard>

                <div className="lg:col-span-7">
                  <DynamicOhlcChart
                    symbol={intraData.symbol}
                    bars={intraData.bars || []}
                    showVolume
                    hlines={intraHlines}
                    height={525}
                    uirevision={`intra_${intraData.symbol}_${inTf}_${
                      intraData.fallbackToDaily ? 'd' : 'm'
                    }`}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
