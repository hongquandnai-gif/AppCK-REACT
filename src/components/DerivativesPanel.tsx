import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { DynamicOhlcChart } from './DynamicOhlcChart';
import { useMarketStream, useSubscribeSymbols } from '../context/MarketStreamContext';
import {
  patchDerivativeContractWithTick,
  patchDerivativesOverviewWithTicks,
} from '../utils/livePatch';
import {
  ErrorBanner,
  LoadingBar,
  PrimaryButton,
  SectionCard,
  SegmentedControl,
  tableHeadCls,
  tableRowCls,
} from './UiPrimitives';
import { colorSignedClass, fmtInt, fmtNum, fmtSigned } from '../utils/format';

interface DerivativesPanelProps {
  isActive?: boolean;
}

type GroupFilter = 'VN30' | 'VN100' | 'ALL';
type TfOption = '1' | '5' | '15' | '30' | '60' | 'D';

const TF_OPTIONS: { value: TfOption; label: string }[] = [
  { value: '1', label: '1p' },
  { value: '5', label: '5p' },
  { value: '15', label: '15p' },
  { value: '30', label: '30p' },
  { value: '60', label: '1H' },
  { value: 'D', label: 'Ngày' },
];

export const DerivativesPanel: React.FC<DerivativesPanelProps> = ({ isActive = true }) => {
  const { liveAuto, ticks, tickVersion, syncVersion } = useMarketStream();

  const [groupFilter, setGroupFilter] = useState<GroupFilter>('VN30');
  const [overview, setOverview] = useState<any>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [selectedCode, setSelectedCode] = useState<string>('');
  const [tf, setTf] = useState<TfOption>('5');
  const [rightTab, setRightTab] = useState<'trades' | 'history'>('trades');

  const [contractDetail, setContractDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const loadOverview = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent) {
      setOverviewLoading(true);
      setOverviewError(null);
    }
    try {
      const resp = await fetch(`/api/derivatives/overview?refresh=${forceRefresh ? '1' : '0'}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      setOverview(json);
      setOverviewError(null);
    } catch (err: any) {
      if (!silent) {
        setOverviewError(err?.message || 'Không thể tải dữ liệu hợp đồng phái sinh.');
      }
    } finally {
      if (!silent) setOverviewLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isActive) return;
    loadOverview(false, false);
  }, [isActive, loadOverview]);

  const filteredContracts: any[] = useMemo(() => {
    const all: any[] = Array.isArray(overview?.contracts) ? overview.contracts : [];
    if (groupFilter === 'ALL') return all;
    return all.filter((c) => c.group === groupFilter);
  }, [overview, groupFilter]);

  // Keep a valid selected contract whenever overview or group filter changes
  useEffect(() => {
    if (!filteredContracts.length) return;
    const stillExists = filteredContracts.some((c) => c.code === selectedCode);
    if (!stillExists) {
      setSelectedCode(filteredContracts[0].code);
    }
  }, [filteredContracts, selectedCode]);

  const selectedContract = useMemo(() => {
    const all: any[] = Array.isArray(overview?.contracts) ? overview.contracts : [];
    return all.find((c) => c.code === selectedCode) || filteredContracts[0] || null;
  }, [overview, filteredContracts, selectedCode]);

  const loadContractDetail = useCallback(
    async (code: string, deriCode: string, timeframe: TfOption, forceRefresh = false, silent = false) => {
      if (!code) return;
      if (!silent) {
        setDetailLoading(true);
        setDetailError(null);
      }
      try {
        const q = new URLSearchParams({
          code,
          deriCode,
          tf: timeframe,
          refresh: forceRefresh ? '1' : '0',
        });
        const resp = await fetch(`/api/derivatives/contract?${q.toString()}`);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        setContractDetail(await resp.json());
        setDetailError(null);
      } catch (err: any) {
        if (!silent) {
          setDetailError(err?.message || `Không thể tải biểu đồ hợp đồng ${deriCode || code}.`);
        }
      } finally {
        if (!silent) setDetailLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!isActive || !selectedContract?.code) return;
    loadContractDetail(selectedContract.code, selectedContract.deriCode || '', tf, false, false);
  }, [isActive, selectedContract?.code, selectedContract?.deriCode, tf, loadContractDetail]);

  // Subscribe all visible futures contracts + VN30 & VN100 to real-time SSI WS
  const subSymbols = useMemo(() => {
    const set = new Set<string>(['VN30', 'VN100']);
    for (const c of overview?.contracts || []) {
      if (c?.code) set.add(c.code);
    }
    return [...set];
  }, [overview?.contracts]);

  useSubscribeSymbols(subSymbols, isActive && liveAuto && subSymbols.length > 0);

  // Patch overview board + live Basis in-place on SSI WS ticks
  useEffect(() => {
    if (!isActive || !liveAuto) return;
    setOverview((prev: any) => patchDerivativesOverviewWithTicks(prev, ticks));
  }, [tickVersion, ticks, isActive, liveAuto]);

  // Patch selected contract chart + orderbook + tick tape in-place on SSI WS ticks
  useEffect(() => {
    if (!isActive || !liveAuto || !selectedContract?.code) return;
    const tick = ticks[selectedContract.code];
    if (!tick) return;
    setContractDetail((prev: any) => patchDerivativeContractWithTick(prev, tick));
  }, [tickVersion, ticks, isActive, liveAuto, selectedContract?.code]);

  // Silently reconcile on periodic server sync
  const lastSyncRef = useRef(syncVersion.indices);
  useEffect(() => {
    if (syncVersion.indices === lastSyncRef.current) return;
    lastSyncRef.current = syncVersion.indices;
    if (!isActive || !liveAuto) return;
    loadOverview(false, true);
    if (selectedContract?.code) {
      loadContractDetail(selectedContract.code, selectedContract.deriCode || '', tf, false, true);
    }
  }, [syncVersion.indices, isActive, liveAuto, loadOverview, loadContractDetail, selectedContract, tf]);

  const chartMaInfo = useMemo(() => {
    if (tf === 'D') {
      return [
        { key: 'MA10', label: 'MA10', color: '#0284c7' },
        { key: 'MA20', label: 'MA20', color: '#f59e0b' },
        { key: 'MA50', label: 'MA50', color: '#8b5cf6' },
        { key: 'MA20_Vol', label: 'MA20 Vol', color: '#d946ef' },
      ];
    }
    return [{ key: 'VWAP', label: 'VWAP', color: '#f59e0b' }];
  }, [tf]);

  const chartHlines = useMemo(() => {
    if (!selectedContract) return [];
    const lines: { y: number; color: string; dash: string; label: string }[] = [];
    if (selectedContract.ref > 0 && tf !== 'D') {
      lines.push({
        y: selectedContract.ref,
        color: '#d97706',
        dash: 'dot',
        label: `TC: ${fmtNum(selectedContract.ref, 1)}`,
      });
    }
    if (selectedContract.underlyingPrice && selectedContract.underlyingPrice > 0) {
      lines.push({
        y: selectedContract.underlyingPrice,
        color: '#0284c7',
        dash: 'dash',
        label: `${selectedContract.underlyingSymbol}: ${fmtNum(selectedContract.underlyingPrice, 1)}`,
      });
    }
    return lines;
  }, [selectedContract, tf]);

  const handleRefreshAll = () => {
    loadOverview(true, false);
    if (selectedContract?.code) {
      loadContractDetail(selectedContract.code, selectedContract.deriCode || '', tf, true, false);
    }
  };

  const vn30 = overview?.underlyings?.VN30;
  const vn100 = overview?.underlyings?.VN100;

  return (
    <div className="space-y-3.5">
      {/* Control & Market Metadata Bar */}
      <SectionCard className="p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl
              value={groupFilter}
              onChange={setGroupFilter}
              options={[
                { value: 'VN30', label: 'HĐTL VN30' },
                { value: 'VN100', label: 'HĐTL VN100' },
                { value: 'ALL', label: 'Tất cả HĐ' },
              ]}
            />
          </div>

          <PrimaryButton
            onClick={handleRefreshAll}
            loading={overviewLoading || detailLoading}
          >
            {!(overviewLoading || detailLoading) && <RefreshCw className="w-3.5 h-3.5" />}
            Làm mới
          </PrimaryButton>
        </div>

        {overview && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-2 border-t border-slate-100 dark:border-slate-800 text-[12px] text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Phiên {overview.resolvedDateDisplay}
            </span>
            {vn30 && (
              <>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  VN30:{' '}
                  <strong className="font-mono text-slate-900 dark:text-slate-100">
                    {fmtNum(vn30.close, 2)}
                  </strong>{' '}
                  <span className={`font-mono font-semibold ${colorSignedClass(vn30.delta)}`}>
                    ({fmtSigned(vn30.delta, 2)} / {fmtSigned(vn30.pct, 2, '%')})
                  </span>
                </span>
              </>
            )}
            {vn100 && (
              <>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  VN100:{' '}
                  <strong className="font-mono text-slate-900 dark:text-slate-100">
                    {fmtNum(vn100.close, 2)}
                  </strong>{' '}
                  <span className={`font-mono font-semibold ${colorSignedClass(vn100.delta)}`}>
                    ({fmtSigned(vn100.pct, 2, '%')})
                  </span>
                </span>
              </>
            )}
            {overview.totals && (
              <>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  Tổng KL:{' '}
                  <strong className="font-mono text-slate-800 dark:text-slate-200">
                    {fmtInt(overview.totals.totalVolume)} HĐ
                  </strong>
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  Tổng OI:{' '}
                  <strong className="font-mono text-slate-800 dark:text-slate-200">
                    {fmtInt(overview.totals.totalOi)}
                  </strong>
                  {overview.totals.totalOiChange !== 0 && (
                    <span
                      className={`font-mono ml-1 ${colorSignedClass(
                        overview.totals.totalOiChange
                      )}`}
                    >
                      ({overview.totals.totalOiChange > 0 ? '+' : ''}
                      {fmtInt(overview.totals.totalOiChange)})
                    </span>
                  )}
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span>
                  NN Ròng:{' '}
                  <strong
                    className={`font-mono ${colorSignedClass(overview.totals.totalForeignNetVol)}`}
                  >
                    {overview.totals.totalForeignNetVol > 0 ? '+' : ''}
                    {fmtInt(overview.totals.totalForeignNetVol)} HĐ
                  </strong>
                </span>
              </>
            )}
            {overview.liveWsActive && (
              <>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="inline-flex items-center gap-1 font-semibold font-mono text-emerald-600 dark:text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  SSI WS{overview.liveTime ? ` (${overview.liveTime})` : ''}
                </span>
              </>
            )}
          </div>
        )}
      </SectionCard>

      {overviewLoading && !overview && (
        <LoadingBar text="Đang tải bảng giá các hợp đồng phái sinh..." />
      )}
      {overviewError && <ErrorBanner message={overviewError} />}

      {/* Interactive Futures Contract Board */}
      {filteredContracts.length > 0 && (
        <SectionCard className="overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[14px] font-bold text-slate-900 dark:text-slate-100">
              Bảng Giá Hợp Đồng Tương Lai ({filteredContracts.length} HĐ)
            </h3>
            <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
              Nhấp vào từng hợp đồng để xem biểu đồ kỹ thuật và sổ giao dịch chi tiết bên dưới
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px] border-collapse">
              <thead className={tableHeadCls}>
                <tr className="text-right">
                  <th className="py-2.5 px-3 text-left">Hợp đồng</th>
                  <th className="py-2.5 px-2.5 text-left">Đáo hạn</th>
                  <th className="py-2.5 px-2.5">Giá khớp</th>
                  <th className="py-2.5 px-2.5">+/- (%)</th>
                  <th className="py-2.5 px-2.5">Basis</th>
                  <th className="py-2.5 px-2.5">Cao / Thấp</th>
                  <th className="py-2.5 px-2.5">KL (HĐ)</th>
                  <th className="py-2.5 px-2.5">OI (+/-)</th>
                  <th className="py-2.5 px-3">NN Ròng (HĐ)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                {filteredContracts.map((c) => {
                  const isSel = selectedContract?.code === c.code;
                  return (
                    <tr
                      key={c.code}
                      onClick={() => setSelectedCode(c.code)}
                      className={`text-right cursor-pointer transition-colors ${
                        isSel
                          ? 'bg-sky-50/85 dark:bg-sky-950/40'
                          : tableRowCls
                      }`}
                    >
                      <td className="py-2 px-3 text-left">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              isSel ? 'bg-sky-500' : 'bg-slate-300 dark:bg-slate-600'
                            }`}
                          />
                          <div>
                            <div className="font-bold text-slate-900 dark:text-slate-50 leading-tight">
                              {c.deriCode}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {c.code}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2 px-2.5 text-left">
                        <div className="text-slate-700 dark:text-slate-300">
                          {c.expiryDateDisplay}
                        </div>
                        {typeof c.daysToExpiry === 'number' && (
                          <div className="text-[11px] font-sans text-slate-400 dark:text-slate-500">
                            {c.daysToExpiry >= 0
                              ? `Còn ${c.daysToExpiry} ngày`
                              : 'Đã đáo hạn'}
                          </div>
                        )}
                      </td>
                      <td
                        className={`py-2 px-2.5 font-bold text-[13.5px] ${colorSignedClass(
                          c.delta
                        )}`}
                      >
                        {c.close > 0 ? fmtNum(c.close, 1) : '—'}
                      </td>
                      <td className={`py-2 px-2.5 font-semibold ${colorSignedClass(c.delta)}`}>
                        <div>{fmtSigned(c.delta, 1)}</div>
                        <div className="text-[11px] opacity-85">{fmtSigned(c.pct, 2, '%')}</div>
                      </td>
                      <td
                        className={`py-2 px-2.5 font-semibold ${
                          c.basis !== null
                            ? colorSignedClass(c.basis)
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {c.basis !== null ? (
                          <>
                            <div>{fmtSigned(c.basis, 2)}</div>
                            {c.basisPct !== null && (
                              <div className="text-[11px] opacity-80">
                                {fmtSigned(c.basisPct, 2, '%')}
                              </div>
                            )}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-2.5 text-slate-600 dark:text-slate-400">
                        <div>{c.high > 0 ? fmtNum(c.high, 1) : '—'}</div>
                        <div className="text-[11px] text-slate-400 dark:text-slate-500">
                          {c.low > 0 ? fmtNum(c.low, 1) : '—'}
                        </div>
                      </td>
                      <td className="py-2 px-2.5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {fmtInt(c.volume)}
                        </div>
                        {c.valueBil > 0 && (
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">
                            {fmtNum(c.valueBil, 0)} Tỷ
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2.5">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {fmtInt(c.openInterest)}
                        </div>
                        <div className={`text-[11px] ${colorSignedClass(c.oiChange)}`}>
                          {c.oiChange > 0 ? '+' : ''}
                          {fmtInt(c.oiChange)}
                        </div>
                      </td>
                      <td
                        className={`py-2 px-3 font-semibold ${colorSignedClass(c.fNetVol)}`}
                      >
                        <div>
                          {c.fNetVol > 0 ? '+' : ''}
                          {fmtInt(c.fNetVol)}
                        </div>
                        {(c.fBuyVol > 0 || c.fSellVol > 0) && (
                          <div className="text-[10.5px] font-normal text-slate-400 dark:text-slate-500">
                            M {fmtInt(c.fBuyVol)} / B {fmtInt(c.fSellVol)}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Selected Contract Chart & Trading Detail */}
      {selectedContract && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
          {/* Left 8 cols: Interactive Technical Chart (single-elevation — no double card around DynamicOhlcChart) */}
          <div className="lg:col-span-8 space-y-2.5">
            <SectionCard className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-baseline gap-2">
                  <h3 className="text-[15.5px] font-extrabold font-mono text-slate-900 dark:text-slate-50">
                    {selectedContract.deriCode}
                  </h3>
                  <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400">
                    {selectedContract.code}
                  </span>
                  <span
                    className={`text-[16px] font-extrabold font-mono tabular-nums ${colorSignedClass(
                      selectedContract.delta
                    )}`}
                  >
                    {fmtNum(selectedContract.close, 1)}
                  </span>
                  <span
                    className={`text-[12.5px] font-semibold font-mono tabular-nums ${colorSignedClass(
                      selectedContract.delta
                    )}`}
                  >
                    {fmtSigned(selectedContract.delta, 1)} ({fmtSigned(selectedContract.pct, 2, '%')})
                  </span>
                  {selectedContract.basis !== null && (
                    <span className="text-[12px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      · Basis{' '}
                      <strong className={colorSignedClass(selectedContract.basis)}>
                        {fmtSigned(selectedContract.basis, 2)}
                      </strong>
                    </span>
                  )}
                </div>
                <div className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  Đáo hạn: {selectedContract.expiryDateDisplay}
                  {typeof selectedContract.daysToExpiry === 'number' &&
                    selectedContract.daysToExpiry >= 0 &&
                    ` (còn ${selectedContract.daysToExpiry} ngày)`}
                  {contractDetail?.source && ` · Nguồn: ${contractDetail.source}`}
                </div>
              </div>

              <SegmentedControl value={tf} onChange={setTf} options={TF_OPTIONS} />
            </SectionCard>

            {detailLoading && !contractDetail && (
              <LoadingBar text={`Đang tải biểu đồ ${selectedContract.deriCode}...`} />
            )}
            {detailError && <ErrorBanner message={detailError} />}

            {contractDetail && !contractDetail.empty ? (
              <DynamicOhlcChart
                symbol={selectedContract.deriCode}
                bars={contractDetail.bars}
                maInfo={chartMaInfo}
                showVolume
                showMaVol={tf === 'D'}
                hlines={chartHlines}
                height={475}
                uirevision={`deriv_${selectedContract.code}_${tf}`}
              />
            ) : (
              !detailLoading &&
              !detailError && (
                <SectionCard className="p-6 text-center text-[13px] text-slate-500 dark:text-slate-400">
                  Hợp đồng <strong className="font-mono">{selectedContract.deriCode}</strong> chưa
                  có đủ dữ liệu nến ở khung {tf === 'D' ? 'Ngày' : `${tf} phút`}. Thử chuyển sang
                  khung thời gian khác.
                </SectionCard>
              )
            )}
          </div>

          {/* Right 4 cols: Per-Contract Trading, Live Orderbook, Tape & 12-Session History */}
          <SectionCard className="lg:col-span-4 p-3.5 flex flex-col space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <SegmentedControl
                value={rightTab}
                onChange={setRightTab}
                options={[
                  { value: 'trades', label: 'Giao dịch & Sổ lệnh' },
                  { value: 'history', label: 'Lịch sử phiên' },
                ]}
              />
            </div>

            {rightTab === 'trades' && (() => {
              const liveQ = contractDetail?.liveQuote;
              const bids: { price: number; vol: number }[] = liveQ?.bids?.length
                ? liveQ.bids
                : selectedContract.bids || [];
              const asks: { price: number; vol: number }[] = liveQ?.asks?.length
                ? liveQ.asks
                : selectedContract.asks || [];
              const hasBook = bids.length > 0 || asks.length > 0;
              const maxBookVol = Math.max(
                1,
                ...bids.map((b) => b.vol || 0),
                ...asks.map((a) => a.vol || 0)
              );
              const liveTrades: any[] = Array.isArray(contractDetail?.trades)
                ? contractDetail.trades
                : [];
              const recentBars: any[] =
                !contractDetail?.isDaily && Array.isArray(contractDetail?.bars)
                  ? [...contractDetail.bars].reverse().slice(0, 60)
                  : [];

              return (
                <div className="space-y-3 flex-1 flex flex-col min-h-0">
                  {/* Compact Contract Metrics */}
                  <div className="grid grid-cols-3 gap-x-2.5 gap-y-2 text-[12px] tabular-nums pb-2.5 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Tham chiếu</div>
                      <div className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                        {selectedContract.ref > 0 ? fmtNum(selectedContract.ref, 1) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Mở cửa</div>
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {selectedContract.open > 0 ? fmtNum(selectedContract.open, 1) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Cao / Thấp</div>
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {fmtNum(selectedContract.high, 1)} / {fmtNum(selectedContract.low, 1)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">KL Khớp</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {fmtInt(selectedContract.volume)} HĐ
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">OI (+/-)</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {fmtInt(selectedContract.openInterest)}{' '}
                        <span
                          className={`text-[11px] ${colorSignedClass(selectedContract.oiChange)}`}
                        >
                          ({selectedContract.oiChange > 0 ? '+' : ''}
                          {fmtInt(selectedContract.oiChange)})
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Khối ngoại</div>
                      <div
                        className={`font-mono font-semibold ${colorSignedClass(
                          selectedContract.fNetVol
                        )}`}
                      >
                        {selectedContract.fNetVol > 0 ? '+' : ''}
                        {fmtInt(selectedContract.fNetVol)} HĐ
                      </div>
                    </div>
                  </div>

                  {/* 3-Step Orderbook (when live WS depth is available) */}
                  {hasBook && (
                    <div className="pb-2.5 border-b border-slate-100 dark:border-slate-800">
                      <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5">
                        <span>Dư Mua (3 bước)</span>
                        <span>Dư Bán (3 bước)</span>
                      </div>
                      <div className="space-y-1 font-mono text-[12px] tabular-nums">
                        {[0, 1, 2].map((lvlIdx) => {
                          const bid = bids[lvlIdx];
                          const ask = asks[lvlIdx];
                          const bidW = bid ? Math.min(100, (bid.vol / maxBookVol) * 100) : 0;
                          const askW = ask ? Math.min(100, (ask.vol / maxBookVol) * 100) : 0;
                          return (
                            <div key={lvlIdx} className="grid grid-cols-2 gap-1.5">
                              <div className="relative flex items-center justify-between px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-800/50 overflow-hidden">
                                <div
                                  className="absolute inset-y-0 right-0 bg-emerald-500/15 dark:bg-emerald-500/20"
                                  style={{ width: `${bidW}%` }}
                                />
                                <span className="relative text-slate-600 dark:text-slate-300">
                                  {bid ? fmtInt(bid.vol) : '—'}
                                </span>
                                <span className="relative font-semibold text-emerald-600 dark:text-emerald-400">
                                  {bid ? fmtNum(bid.price, 1) : '—'}
                                </span>
                              </div>
                              <div className="relative flex items-center justify-between px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-800/50 overflow-hidden">
                                <div
                                  className="absolute inset-y-0 left-0 bg-red-500/15 dark:bg-red-500/20"
                                  style={{ width: `${askW}%` }}
                                />
                                <span className="relative font-semibold text-red-600 dark:text-red-400">
                                  {ask ? fmtNum(ask.price, 1) : '—'}
                                </span>
                                <span className="relative text-slate-600 dark:text-slate-300">
                                  {ask ? fmtInt(ask.vol) : '—'}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Live SSI WS Tick-by-Tick Tape (or Intraday Matched Steps after hours) */}
                  <div className="flex-1 flex flex-col min-h-0">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {liveTrades.length > 0
                          ? `Khớp lệnh trực tiếp (${liveTrades.length})`
                          : `Diễn biến khớp lệnh gần nhất (${tf === 'D' ? 'Ngày' : `${tf}p`})`}
                      </span>
                      {contractDetail?.liveWsActive && (
                        <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                          SSI WS
                        </span>
                      )}
                    </div>

                    {liveTrades.length > 0 ? (
                      <div className="overflow-auto max-h-[340px] -mx-1 px-1">
                        <table className="w-full text-[12px] border-collapse">
                          <thead className={`${tableHeadCls} sticky top-0 z-10`}>
                            <tr className="text-right">
                              <th className="py-1.5 px-2 text-left">Giờ</th>
                              <th className="py-1.5 px-1.5">Giá</th>
                              <th className="py-1.5 px-1.5">+/-</th>
                              <th className="py-1.5 px-1.5">KL</th>
                              <th className="py-1.5 px-2 text-center">M/B</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                            {liveTrades.map((t: any, idx: number) => (
                              <tr key={`${t.id || t.time}_${idx}`} className={`${tableRowCls} text-right`}>
                                <td className="py-1.5 px-2 text-left text-slate-600 dark:text-slate-300">
                                  {t.time}
                                </td>
                                <td className={`py-1.5 px-1.5 font-semibold ${colorSignedClass(t.delta)}`}>
                                  {fmtNum(t.price, 1)}
                                </td>
                                <td className={`py-1.5 px-1.5 ${colorSignedClass(t.delta)}`}>
                                  {fmtSigned(t.delta, 1)}
                                </td>
                                <td className="py-1.5 px-1.5 font-semibold text-slate-900 dark:text-slate-100">
                                  {fmtInt(t.vol)}
                                </td>
                                <td className="py-1.5 px-2 text-center font-sans font-bold text-[11px]">
                                  {t.side === 'B' ? (
                                    <span className="text-emerald-600 dark:text-emerald-400">M</span>
                                  ) : t.side === 'S' ? (
                                    <span className="text-red-600 dark:text-red-400">B</span>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : recentBars.length > 0 ? (
                      <div className="overflow-auto max-h-[340px] -mx-1 px-1">
                        <table className="w-full text-[12px] border-collapse">
                          <thead className={`${tableHeadCls} sticky top-0 z-10`}>
                            <tr className="text-right">
                              <th className="py-1.5 px-2 text-left">Thời gian</th>
                              <th className="py-1.5 px-1.5">Giá</th>
                              <th className="py-1.5 px-1.5">%</th>
                              <th className="py-1.5 px-2">KL (HĐ)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                            {recentBars.map((b: any, idx: number) => (
                              <tr key={`${b.dtDisplay}_${idx}`} className={`${tableRowCls} text-right`}>
                                <td className="py-1.5 px-2 text-left text-slate-600 dark:text-slate-300">
                                  {b.label}
                                </td>
                                <td className="py-1.5 px-1.5 font-semibold text-slate-900 dark:text-slate-100">
                                  {fmtNum(b.close, 1)}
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
                    ) : (
                      <div className="text-[12px] text-slate-400 dark:text-slate-500 py-4">
                        Chưa có lệnh khớp mới trong phiên. Lệnh khớp trực tiếp sẽ tự động cập nhật
                        khi thị trường phái sinh giao dịch (08:45 – 14:45).
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {rightTab === 'history' && (() => {
              const sessions: any[] = Array.isArray(contractDetail?.sessions)
                ? contractDetail.sessions
                : [];
              return sessions.length > 0 ? (
                <div className="overflow-auto max-h-[455px] -mx-1 px-1">
                  <table className="w-full text-[12px] border-collapse">
                    <thead className={`${tableHeadCls} sticky top-0 z-10`}>
                      <tr className="text-right">
                        <th className="py-2 px-2 text-left">Ngày</th>
                        <th className="py-2 px-1.5">Đóng cửa</th>
                        <th className="py-2 px-1.5">+/- (%)</th>
                        <th className="py-2 px-1.5">KL (HĐ)</th>
                        <th className="py-2 px-1.5">OI</th>
                        <th className="py-2 px-2">NN Ròng</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                      {sessions.map((s: any) => (
                        <tr key={s.date} className={`${tableRowCls} text-right`}>
                          <td className="py-1.5 px-2 text-left font-semibold text-slate-700 dark:text-slate-300">
                            {s.dateDisplay}
                          </td>
                          <td className={`py-1.5 px-1.5 font-semibold ${colorSignedClass(s.delta)}`}>
                            {fmtNum(s.close, 1)}
                          </td>
                          <td className={`py-1.5 px-1.5 ${colorSignedClass(s.delta)}`}>
                            {fmtSigned(s.pct, 2, '%')}
                          </td>
                          <td className="py-1.5 px-1.5 text-slate-700 dark:text-slate-300">
                            {fmtInt(s.volume)}
                          </td>
                          <td className="py-1.5 px-1.5 text-slate-600 dark:text-slate-400">
                            {fmtInt(s.openInterest)}
                          </td>
                          <td className={`py-1.5 px-2 font-semibold ${colorSignedClass(s.fNetVol)}`}>
                            {s.fNetVol > 0 ? '+' : ''}
                            {fmtInt(s.fNetVol)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-4 text-[12.5px] text-slate-500 dark:text-slate-400">
                  Chưa có dữ liệu lịch sử phiên cho hợp đồng này.
                </div>
              );
            })()}
          </SectionCard>
        </div>
      )}
    </div>
  );
};
