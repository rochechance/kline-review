import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  RefreshCw,
  FileDown,
  CheckCircle,
  ArrowLeft,
  ClipboardList,
  TrendingUp,
  Briefcase,
  Tag,
  Trash2,
  AlertTriangle,
  Star,
  RotateCcw,
  Copy,
} from 'lucide-react';
import {
  useTradingStore,
  tradingStore,
  getTradeDisplayNo,
  compareTradeIdDesc,
  ClosedTradeItem,
  calculateMetrics,
} from '../../stores/tradingStore';
import { calculateSetAndForgetR } from '../../utils/tradeMetrics';
import {
  POSITION_SIZE_OPTIONS,
  formatRiskPercentText,
  isSameRiskOption,
} from '../../services/riskEngine';
import * as api from '../../services/api';
import type { BarData, TradeRecordPayload } from '../../services/api';
import { DrawingItem } from '../../utils/vectorSerializer';
import { exportAndDownloadTradeSvg, resolveTradeDisplayBars } from '../../utils/tradeReviewSvgGenerator';
import { replayStore } from '../../stores/replayStore';
import { formatSymbolPrice, symbolsMatch } from '../../utils/symbolUtils';
import { AnalyticsDashboard } from './AnalyticsDashboard';

export interface PaperTradingDrawerProps {
  symbol?: string;
  currentPrice?: number;
  currentBarTime?: number;
  barsSnapshot?: BarData[];
  theme?: 'light' | 'dark' | string;
  allBars?: BarData[];
  visibleBars?: BarData[];
  drawings?: DrawingItem[];
  timeframe?: string;
  onExportTrade?: (trade: ClosedTradeItem) => void;
  onRetryTrade?: (trade: ClosedTradeItem) => void;
}

export function isMistakeTrade(t: ClosedTradeItem): boolean {
  if (t.isStarred) return true;
  const netR =
    typeof t.netR === 'number'
      ? t.netR
      : t.riskAmount && t.riskAmount > 0
      ? (t.pnl || 0) / t.riskAmount
      : (t.pnl || 0);
  if (netR < 0) return true;
  if (t.tags && t.tags.length > 0) {
    const mistakeTagSet = new Set(['L1', 'L2', 'L3', 'TR', 'FOMO', '违纪', '逆势', '情绪化', '追高', '抄底', '扛单']);
    if (t.tags.some((tag) => mistakeTagSet.has(tag.toUpperCase()) || ['L1', 'L2', 'L3', 'TR', 'FOMO'].includes(tag.toUpperCase()))) {
      return true;
    }
  }
  return false;
}

async function fetchTradeDetailSafe(tradeId: string): Promise<TradeRecordPayload | null> {
  const isStatic = (api as { isStaticMode?: () => boolean }).isStaticMode?.() ?? false;
  if (isStatic) {
    return null;
  }
  const fn = (api as { fetchTradeById?: (id: string) => Promise<TradeRecordPayload> }).fetchTradeById;
  if (typeof fn === 'function') {
    return fn(tradeId);
  }
  try {
    const res = await fetch(`/api/trades/${encodeURIComponent(tradeId)}`);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export const PaperTradingDrawer: React.FC<PaperTradingDrawerProps> = ({
  symbol,
  currentPrice,
  currentBarTime,
  theme,
  allBars = [],
  visibleBars = [],
  drawings = [],
  timeframe = '5m',
  barsSnapshot = [],
  onExportTrade,
  onRetryTrade,
}) => {
  const isDark =
    (theme ??
      (typeof document !== 'undefined' &&
      document.documentElement.classList.contains('dark')
        ? 'dark'
        : 'light')) === 'dark';

  const [activeTab, setActiveTab] = useState<'trades' | 'analytics' | 'positions'>('trades');

  const isDrawerOpen = useTradingStore((state) => state.isDrawerOpen);
  const toggleDrawer = useTradingStore((state) => state.toggleDrawer);
  const riskPercentage = useTradingStore((state) => state.riskPercentage);
  const setRiskPercentage = useTradingStore((state) => state.setRiskPercentage);
  const positions = useTradingStore((state) => state.positions);
  const orders = useTradingStore((state) => state.orders);
  const closePosition = useTradingStore((state) => state.closePosition);
  const cancelOrder = useTradingStore((state) => state.cancelOrder);
  const deleteTrade = useTradingStore((state) => state.deleteTrade);
  const openTagModalForTrade = useTradingStore((state) => state.openTagModalForTrade);
  const toggleTradeStar = useTradingStore((state) => state.toggleTradeStar);

  const tradeHistory = useTradingStore((state) => state.tradeHistory);
  const [executionModeFilter, setExecutionModeFilter] = useState<'all' | 'manual' | 'jump_to_exit' | 'mistakes'>('all');

  const allCount = tradeHistory.length;
  const manualCount = useMemo(
    () => tradeHistory.filter((t) => (t.executionMode || 'manual') === 'manual').length,
    [tradeHistory]
  );
  const jumpCount = useMemo(
    () => tradeHistory.filter((t) => t.executionMode === 'jump_to_exit').length,
    [tradeHistory]
  );
  const mistakeCount = useMemo(
    () => tradeHistory.filter(isMistakeTrade).length,
    [tradeHistory]
  );

  const filteredTradeHistory = useMemo(() => {
    if (executionModeFilter === 'all') return tradeHistory;
    if (executionModeFilter === 'mistakes') {
      return tradeHistory.filter(isMistakeTrade);
    }
    return tradeHistory.filter((t) => (t.executionMode || 'manual') === executionModeFilter);
  }, [tradeHistory, executionModeFilter]);

  const sortedTradeHistory = useMemo(() => {
    return [...filteredTradeHistory].sort(compareTradeIdDesc);
  }, [filteredTradeHistory]);

  const accountBalance = useTradingStore((state) => state.accountBalance);
  const initialBalance = useTradingStore((state) => state.initialBalance) ?? 100000;
  const realizedPnL = useTradingStore((state) => state.realizedPnL);
  const resetAccount = useTradingStore((state) => state.resetAccount);
  const incrementTradeSvgExportCount = useTradingStore((state) => state.incrementTradeSvgExportCount);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastIconType, setToastIconType] = useState<'download' | 'success' | 'warning'>('download');
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string, iconType: 'download' | 'success' | 'warning' = 'success') => {
    setToastMessage(msg);
    setToastIconType(iconType);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3000);
  };

  const evalBars = allBars.length > 0 ? allBars : visibleBars;
  const evalOptions = useMemo(
    () => ({ chartSymbol: symbol, chartTimeframe: timeframe }),
    [symbol, timeframe]
  );
  const metrics = calculateMetrics(filteredTradeHistory, initialBalance, evalBars, evalOptions);
  const filteredRealizedPnL = useMemo(() => {
    if (executionModeFilter === 'all') return realizedPnL;
    return filteredTradeHistory.reduce((acc, t) => acc + (t.pnl || 0), 0);
  }, [executionModeFilter, realizedPnL, filteredTradeHistory]);

  const formatRatio = (val: number | null | undefined): string => {
    if (val === null || val === undefined) return '-';
    if (val === Infinity || !Number.isFinite(val)) return '∞';
    return String(val);
  };

  // Refresh authoritative trade history from backend whenever drawer is opened
  useEffect(() => {
    if (isDrawerOpen) {
      tradingStore.hydrateFromBackend();
    }
  }, [isDrawerOpen]);

  // Keyboard shortcut listener: close on Esc key
  useEffect(() => {
    if (!isDrawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const isTagModalOpen = tradingStore.getState().isTagModalOpen;
        if (!isTagModalOpen) {
          toggleDrawer(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDrawerOpen, toggleDrawer]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleExportTrade = async (trade: ClosedTradeItem) => {
    incrementTradeSvgExportCount(trade.id);
    if (onExportTrade) {
      onExportTrade(trade);
      return;
    }

    let effectiveTrade: ClosedTradeItem & { timeframe?: string } = trade as ClosedTradeItem & { timeframe?: string };
    const tradeTimeframe = effectiveTrade.timeframe;
    const exitSec = effectiveTrade.closeTime
      ? effectiveTrade.closeTime > 1e11
        ? Math.floor(effectiveTrade.closeTime / 1000)
        : effectiveTrade.closeTime
      : 0;

    const symbolMatches = symbolsMatch(symbol, effectiveTrade.symbol);
    const timeframeMatches = !tradeTimeframe || tradeTimeframe === timeframe;
    const allBarsCoversClose =
      allBars.length > 0 &&
      (exitSec <= 0 || (exitSec >= allBars[0].time && exitSec <= allBars[allBars.length - 1].time));

    const canUseCurrentChartBars = symbolMatches && timeframeMatches && allBarsCoversClose;

    if (!canUseCurrentChartBars && (!effectiveTrade.barsSnapshot || effectiveTrade.barsSnapshot.length === 0)) {
      try {
        const fetched = await fetchTradeDetailSafe(effectiveTrade.id);
        if (fetched) {
          effectiveTrade = {
            ...effectiveTrade,
            barsSnapshot:
              fetched.bars_snapshot && fetched.bars_snapshot.length > 0
                ? fetched.bars_snapshot
                : effectiveTrade.barsSnapshot,
            timeframe: fetched.timeframe || effectiveTrade.timeframe,
            startBarNumber: fetched.start_bar_number || effectiveTrade.startBarNumber,
            exitBarNumber: fetched.exit_bar_number || effectiveTrade.exitBarNumber,
          };
        }
      } catch {
        // Ignore fetch failure and proceed with available data
      }
    }

    const exportAllBars = canUseCurrentChartBars ? allBars : [];
    const exportVisibleBars = canUseCurrentChartBars
      ? visibleBars.length > 0
        ? visibleBars
        : barsSnapshot
      : effectiveTrade.barsSnapshot && effectiveTrade.barsSnapshot.length > 0
      ? effectiveTrade.barsSnapshot
      : [];
    const exportTimeframe = canUseCurrentChartBars
      ? timeframe
      : effectiveTrade.timeframe || timeframe;

    // Calculate startBarNumber accurately (only match against current chart bars when same symbol/timeframe):
    let calculatedStartBar = effectiveTrade.startBarNumber;
    if (canUseCurrentChartBars && !calculatedStartBar && allBars.length > 0) {
      const targetBars = exportVisibleBars.length > 0 ? exportVisibleBars : exportAllBars;
      if (targetBars.length > 0) {
        const firstTime = targetBars[0].time;
        const found = allBars.findIndex((b) => b.time === firstTime);
        if (found >= 0) {
          calculatedStartBar = found + 1;
        }
      }
    }
    if (canUseCurrentChartBars && !calculatedStartBar && visibleBars.length > 0) {
      const targetBars = exportVisibleBars.length > 0 ? exportVisibleBars : barsSnapshot;
      if (targetBars.length > 0) {
        const firstTime = targetBars[0].time;
        const found = visibleBars.findIndex((b) => b.time === firstTime);
        if (found >= 0) {
          calculatedStartBar = found + 1;
        }
      }
    }
    if (!calculatedStartBar && effectiveTrade.exitBarNumber) {
      calculatedStartBar = Math.max(1, effectiveTrade.exitBarNumber - 99);
    }

    const displayBars = resolveTradeDisplayBars(effectiveTrade, exportAllBars, exportVisibleBars);
    let extraBeforeBars: BarData[] = [];
    let extraAfterBars: BarData[] = [];

    if (displayBars.length > 0 && effectiveTrade.symbol && exportTimeframe) {
      const firstTime = displayBars[0].time;
      const lastTime = displayBars[displayBars.length - 1].time;

      const existingBefore = exportAllBars.filter((b) => b.time < firstTime);
      const replayQueueBars =
        canUseCurrentChartBars && typeof replayStore.getReplayQueue === 'function'
          ? replayStore.getReplayQueue()
          : [];
      const existingAfter = [...exportAllBars, ...replayQueueBars].filter((b) => b.time > lastTime);
      extraAfterBars = existingAfter;

      const needBefore = existingBefore.length < 100;
      const needAfter = existingAfter.length < 100;

      if (
        (needBefore || needAfter) &&
        typeof api.fetchKlines === 'function' &&
        typeof api.klinesToBars === 'function'
      ) {
        const beforePromise = needBefore
          ? api
              .fetchKlines(effectiveTrade.symbol, exportTimeframe, firstTime, 'before', 100)
              .then((col) => api.klinesToBars(col))
              .catch(() => [] as BarData[])
          : Promise.resolve([] as BarData[]);
        const afterPromise = needAfter
          ? api
              .fetchKlines(effectiveTrade.symbol, exportTimeframe, lastTime, 'after', 100)
              .then((col) => api.klinesToBars(col))
              .catch(() => [] as BarData[])
          : Promise.resolve([] as BarData[]);

        const [fetchedBefore, fetchedAfter] = await Promise.all([beforePromise, afterPromise]);
        if (fetchedBefore.length > 0) {
          extraBeforeBars = fetchedBefore;
        }
        if (fetchedAfter.length > 0) {
          extraAfterBars = [...existingAfter, ...fetchedAfter];
        }
      }
    }

    const tradeNo = getTradeDisplayNo(effectiveTrade);
    exportAndDownloadTradeSvg(
      effectiveTrade,
      exportAllBars,
      exportVisibleBars,
      canUseCurrentChartBars ? drawings : [],
      exportTimeframe,
      calculatedStartBar,
      extraBeforeBars,
      extraAfterBars
    );
    showToast(`已下载交易复盘矢量图 ${tradeNo}`, 'download');
  };

  const handleCopyTradeHistory = async () => {
    if (sortedTradeHistory.length === 0) {
      showToast('暂无可复制的交易记录', 'warning');
      return;
    }

    const headers = [
      'Trade ID',
      'Mode',
      'Symbol',
      'Side',
      'Qty',
      'Entry',
      'Exit',
      'Net R',
      'MAE / MFE',
      'Tags',
      'TP / SL',
      'Realized P&L',
      'Close Time',
    ];

    const rows = sortedTradeHistory.map((tr) => {
      const tradeNo = getTradeDisplayNo(tr);
      const mode = tr.executionMode === 'jump_to_exit' ? '直达' : '手动';
      const actualR =
        typeof tr.netR === 'number'
          ? tr.netR
          : tr.riskAmount && tr.riskAmount > 0
          ? Number(((tr.pnl || 0) / tr.riskAmount).toFixed(2))
          : 0;
      const rStr = `${actualR > 0 ? '+' : ''}${actualR}R`;
      const maeMfe =
        tr.maeR !== undefined && tr.mfeR !== undefined
          ? `MFE:+${tr.mfeR}R / MAE:${tr.maeR}R`
          : '-';
      const tags =
        tr.tags && tr.tags.length > 0
          ? tr.tags.join(', ')
          : tr.pattern && tr.pattern.trim()
          ? tr.pattern.trim()
          : '-';
      const tpSlParts: string[] = [];
      if (tr.takeProfitPrice) tpSlParts.push(`TP:${formatSymbolPrice(tr.takeProfitPrice, tr.symbol)}`);
      if (tr.stopLossPrice) tpSlParts.push(`SL:${formatSymbolPrice(tr.stopLossPrice, tr.symbol)}`);
      const tpSl = tpSlParts.length > 0 ? tpSlParts.join(' ') : '-';
      const pnlSign = tr.pnl > 0 ? '+' : tr.pnl < 0 ? '-' : '';
      const pctSign = tr.pnlPercent > 0 ? '+' : '';
      const pnlStr = `${pnlSign}$${Math.abs(tr.pnl).toFixed(2)} (${pctSign}${tr.pnlPercent.toFixed(2)}%)`;
      const closeTimeStr = new Date(
        tr.closeTime > 1e11 ? tr.closeTime : tr.closeTime * 1000
      ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

      return [
        tradeNo,
        mode,
        tr.symbol,
        tr.side.toUpperCase(),
        String(tr.units),
        formatSymbolPrice(tr.entryPrice, tr.symbol),
        formatSymbolPrice(tr.exitPrice, tr.symbol),
        rStr,
        maeMfe,
        tags,
        tpSl,
        pnlStr,
        closeTimeStr,
      ].join('\t');
    });

    const tsv = [headers.join('\t'), ...rows].join('\n');

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(tsv);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = tsv;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      showToast(`已复制 ${sortedTradeHistory.length} 条交易记录`, 'success');
    } catch {
      showToast('复制失败，请手动选中表格内容后按 Ctrl+C', 'warning');
    }
  };

  if (!isDrawerOpen) return null;

  const totalOpenPnL = positions.reduce((acc, p) => acc + p.unrealizedPnL, 0);
  const equity = accountBalance + totalOpenPnL;

  return (
    <div
      data-testid="paper-trading-drawer"
      className={`fixed inset-0 z-50 flex flex-col select-text text-[12px] overflow-hidden transition-colors duration-150 ${
        isDark
          ? 'bg-[#000000] border-[#2a2e39] text-[#d1d4dc]'
          : 'bg-white border-slate-200 text-slate-900'
      }`}
    >
      {/* Top Navigation Header */}
      <div
        data-testid="drawer-top-header"
        className={`min-h-12 px-3 sm:px-4 py-1.5 border-b flex flex-wrap md:flex-nowrap items-center justify-between gap-2 sm:gap-3 shrink-0 transition-colors duration-150 ${
          isDark ? 'bg-[#1e222d] border-[#2a2e39]' : 'bg-slate-50 border-slate-200'
        }`}
      >
        {/* Left: Back to Chart & Title & View Tabs */}
        <div className="min-w-0 flex-1 flex flex-wrap md:flex-nowrap items-center gap-2 sm:gap-3">
          {/* Back Button */}
          <button
            type="button"
            data-testid="back-to-chart-btn"
            onClick={() => toggleDrawer(false)}
            className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md font-medium text-xs transition-colors cursor-pointer border ${
              isDark
                ? 'bg-[#2a2e39] text-[#d1d4dc] hover:text-white hover:bg-[#363a45] border-[#363a45]'
                : 'bg-white text-slate-700 hover:text-slate-900 hover:bg-slate-100 border-slate-300'
            }`}
            title="返回 K 线图表 (Esc)"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
            <span className="font-semibold">返回 K 线图表</span>
          </button>

          {/* Portal Title & Paper Trading Indicator */}
          <div className="flex items-center gap-1.5 font-bold text-xs sm:text-sm shrink-0 whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-full bg-[#089981] shrink-0" />
            <span className={isDark ? 'text-white' : 'text-slate-900'}>
              交易与复盘中心
            </span>
            <span className="text-[11px] text-[#787b86] font-normal hidden md:inline-block">
              (Paper Trading)
            </span>
          </div>

          <div className={`hidden md:block w-[1px] h-5 ${isDark ? 'bg-[#2a2e39]' : 'bg-slate-200'} shrink-0`} />

          {/* View Switcher Tabs */}
          <div
            data-testid="drawer-nav-tabs"
            className="flex items-center gap-1 w-full md:w-auto overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
          >
            <button
              type="button"
              data-testid="tab-trades"
              onClick={() => setActiveTab('trades')}
              className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md font-medium text-xs transition-colors cursor-pointer ${
                activeTab === 'trades'
                  ? 'bg-[#2962ff] text-white shadow-sm'
                  : isDark
                  ? 'text-[#787b86] hover:text-[#d1d4dc] hover:bg-[#2a2e39]'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5 shrink-0" />
              <span>交易历史记录 ({tradeHistory.length})</span>
            </button>

            <button
              type="button"
              data-testid="tab-analytics"
              onClick={() => setActiveTab('analytics')}
              className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md font-medium text-xs transition-colors cursor-pointer ${
                activeTab === 'analytics'
                  ? 'bg-[#2962ff] text-white shadow-sm'
                  : isDark
                  ? 'text-[#787b86] hover:text-[#d1d4dc] hover:bg-[#2a2e39]'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5 shrink-0" />
              <span>绩效与复盘分析</span>
            </button>

            <button
              type="button"
              data-testid="tab-positions"
              onClick={() => setActiveTab('positions')}
              className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md font-medium text-xs transition-colors cursor-pointer ${
                activeTab === 'positions'
                  ? 'bg-[#2962ff] text-white shadow-sm'
                  : isDark
                  ? 'text-[#787b86] hover:text-[#d1d4dc] hover:bg-[#2a2e39]'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
              }`}
            >
              <Briefcase className="w-3.5 h-3.5 shrink-0" />
              <span>当前持仓与挂单 ({positions.length + orders.length})</span>
            </button>
          </div>
        </div>

        {/* Right: Quick Reset & Close */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0 self-start md:self-auto">
          {/* Quick initialBalance presets */}
          <div className="hidden lg:flex items-center gap-1 text-[11px]">
            <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>重置资金:</span>
            {[10000, 50000, 100000].map((amt) => (
              <button
                key={amt}
                type="button"
                data-testid={`reset-balance-${amt}`}
                onClick={async () => {
                  if (
                    typeof window === 'undefined' ||
                    window.confirm(`确定要重置模拟账户初始资金为 $${amt.toLocaleString()} 并清空当前挂单与持仓吗？`)
                  ) {
                    await resetAccount(amt);
                    showToast(`已成功重置初始资金为 $${amt.toLocaleString()} 并清空全部交易记录`, 'success');
                  }
                }}
                className={`px-1.5 py-0.5 text-[10px] rounded font-mono font-medium border transition-colors cursor-pointer ${
                  initialBalance === amt
                    ? 'bg-[#2962ff] text-white border-[#2962ff]'
                    : isDark
                    ? 'bg-[#2a2e39] text-[#d1d4dc] border-[#363a45] hover:bg-[#363a45]'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
                title={amt === 100000 ? 'Reset Account to $100,000' : `重置资金为 $${amt.toLocaleString()}`}
              >
                ${amt >= 1000 ? `${amt / 1000}k` : amt}
              </button>
            ))}
          </div>

          {/* Custom reset button */}
          <button
            type="button"
            data-testid="reset-custom-balance-btn"
            onClick={async () => {
              if (typeof window === 'undefined') {
                await resetAccount(100000);
                showToast(`已成功重置初始资金为 $100,000 并清空全部交易记录`, 'success');
                return;
              }
              const input = window.prompt(
                '请输入自定义初始资金金额 (USD):',
                String(initialBalance || 100000)
              );
              if (input !== null) {
                const trimmed = input.trim();
                const parsed = Number(trimmed.replace(/[$,\s]/g, ''));
                if (trimmed && Number.isFinite(parsed) && parsed > 0) {
                  await resetAccount(parsed);
                  showToast(`已成功重置初始资金为 $${parsed.toLocaleString()} 并清空全部交易记录`, 'success');
                } else {
                  showToast('请输入有效的正数金额 (USD)', 'warning');
                }
              }
            }}
            className={`shrink-0 whitespace-nowrap flex items-center gap-1 px-2 py-1 text-[11px] rounded transition-colors cursor-pointer border ${
              isDark
                ? 'text-[#787b86] hover:text-[#d1d4dc] hover:bg-[#2a2e39] border-[#2a2e39]'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 border-slate-200'
            }`}
            title="自定义金额重置账户"
          >
            <RefreshCw className="w-3 h-3" />
            <span className="hidden sm:inline">自定义重置</span>
          </button>

          {/* Close Panel Button */}
          <button
            type="button"
            onClick={() => toggleDrawer(false)}
            className={`p-1.5 rounded transition-colors cursor-pointer ${
              isDark
                ? 'text-[#787b86] hover:text-[#d1d4dc] hover:bg-[#2a2e39]'
                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70'
            }`}
            title="Close Panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Content Area based on Active Tab */}
      {activeTab === 'trades' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {/* Account & Risk Metrics Summary Strip */}
          <div
            data-testid="metrics-summary-strip"
            className={`px-3 sm:px-4 py-2 border-b text-[11px] select-text transition-colors duration-150 ${
              isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-slate-100/70 border-slate-200'
            }`}
          >
            <div className="w-full flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>Balance: </span>
                <span className={`font-semibold font-mono ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  ${accountBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>Equity: </span>
                <span className={`font-semibold font-mono ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  ${equity.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>Open P&L: </span>
                <span className={`font-bold font-mono ${totalOpenPnL >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {totalOpenPnL >= 0 ? '+' : ''}${totalOpenPnL.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>Realized P&L: </span>
                <span className={`font-semibold font-mono ${filteredRealizedPnL >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {filteredRealizedPnL >= 0 ? '+' : ''}${filteredRealizedPnL.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>累计净R:</span>
                <span className={`font-bold font-mono ${metrics.totalNetR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {metrics.totalNetR >= 0 ? '+' : ''}{metrics.totalNetR} R
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>期望值:</span>
                <span className={`font-semibold font-mono ${metrics.expectancyR >= 0 ? 'text-[#089981]' : 'text-[#f23645]'}`}>
                  {metrics.expectancyR >= 0 ? '+' : ''}{metrics.expectancyR} R
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>Profit Factor:</span>
                <span className={`font-semibold font-mono ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  {formatRatio(metrics.profitFactor)}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>Avg Win/Loss:</span>
                <span className={`font-semibold font-mono ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  {formatRatio(metrics.avgWinLossRatio)}
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>胜率:</span>
                <span className={`font-semibold font-mono ${metrics.winRate >= 50 ? 'text-[#089981]' : 'text-[#e6a23c]'}`}>
                  {metrics.winRate}% ({metrics.winTrades}胜/{metrics.lossTrades}负
                  {metrics.scratchTrades > 0 ? `/${metrics.scratchTrades}平` : ''})
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>最大连亏:</span>
                <span className="font-semibold font-mono text-[#f23645]">
                  {metrics.maxConsecutiveLosses}笔 ({metrics.maxLossStreakNetR} R)
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>最大回撤:</span>
                <span className="font-semibold font-mono text-[#f23645]">
                  {metrics.maxDrawdownPct.toFixed(2)}% ({metrics.maxDrawdownR.toFixed(2)} R)
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>Win MAE/MFE:</span>
                <span className="font-mono text-[10px] text-[#089981]">
                  {metrics.winMae}R / +{metrics.winMfe}R
                </span>
              </div>

              <div className="flex items-center gap-1">
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>Loss MAE/MFE:</span>
                <span className="font-mono text-[10px] text-[#f23645]">
                  {metrics.lossMae}R / +{metrics.lossMfe}R
                </span>
              </div>

              {metrics.earlyExitCount > 0 && (
                <div className="flex items-center gap-1">
                  <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>提前平仓:</span>
                  <span className="font-semibold font-mono text-[#e6a23c]">
                    {metrics.earlyExitCount}笔 ({metrics.earlyExitPct}%)
                  </span>
                </div>
              )}

              <div
                className="flex items-center gap-1 flex-nowrap shrink-0"
                data-testid="drawer-position-size-selector"
              >
                <span className={isDark ? 'text-[#787b86]' : 'text-slate-500'}>仓位:</span>
                <div className="inline-flex items-center gap-0.5 flex-nowrap">
                  {POSITION_SIZE_OPTIONS.map((opt) => {
                    const isSelected = isSameRiskOption(riskPercentage, opt.value);
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        data-testid={`drawer-risk-option-${opt.label}`}
                        onClick={() => setRiskPercentage(opt.value)}
                        className={`px-1.5 py-0.5 text-[10px] rounded font-mono font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                          isSelected
                            ? 'bg-[#2962ff] text-white border-[#2962ff]'
                            : isDark
                            ? 'bg-[#2a2e39] text-[#d1d4dc] border-[#363a45] hover:bg-[#363a45]'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                        title={`默认仓位 ${opt.label} (${formatRiskPercentText(opt.value)})`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Trade History Section Tab / Header */}
          <div
            className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b text-[11px] font-medium transition-colors duration-150 ${
              isDark ? 'bg-[#000000] border-[#2a2e39]' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center gap-3">
              <div className="py-1 border-b-2 border-[#2962ff] text-[#2962ff] font-bold">
                Trade History ({filteredTradeHistory.length})
              </div>

              {/* Segmented Filter Tab */}
              <div
                data-testid="trade-history-execution-filter"
                className="flex items-center gap-1 bg-slate-100 dark:bg-[#1e222d] p-0.5 rounded-md border border-slate-200 dark:border-[#2a2e39]"
              >
                <button
                  type="button"
                  data-testid="filter-execution-all"
                  onClick={() => setExecutionModeFilter('all')}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                    executionModeFilter === 'all'
                      ? 'bg-[#2962ff] text-white shadow-sm'
                      : isDark
                      ? 'text-[#787b86] hover:text-[#d1d4dc]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  全部 ({allCount})
                </button>
                <button
                  type="button"
                  data-testid="filter-execution-manual"
                  onClick={() => setExecutionModeFilter('manual')}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                    executionModeFilter === 'manual'
                      ? 'bg-[#2962ff] text-white shadow-sm'
                      : isDark
                      ? 'text-[#787b86] hover:text-[#d1d4dc]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  手动回放 ({manualCount})
                </button>
                <button
                  type="button"
                  data-testid="filter-execution-jump"
                  onClick={() => setExecutionModeFilter('jump_to_exit')}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer ${
                    executionModeFilter === 'jump_to_exit'
                      ? 'bg-[#2962ff] text-white shadow-sm'
                      : isDark
                      ? 'text-[#787b86] hover:text-[#d1d4dc]'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  直达止盈止损 ({jumpCount})
                </button>
                <button
                  type="button"
                  data-testid="filter-execution-mistakes"
                  onClick={() => setExecutionModeFilter('mistakes')}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium transition-colors cursor-pointer flex items-center gap-1 ${
                    executionModeFilter === 'mistakes'
                      ? 'bg-[#e6a23c] text-white shadow-sm'
                      : isDark
                      ? 'text-[#e6a23c] hover:text-[#f39c12]'
                      : 'text-[#d97706] hover:text-[#b45309]'
                  }`}
                >
                  <Star className="w-3 h-3 fill-current" />
                  <span>错题集 ({mistakeCount})</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="text-[10px] text-[#787b86]">
                平仓后末尾提供 [标签] 分类与 [导出 SVG] 交易复盘图
              </div>
              {sortedTradeHistory.length > 0 && (
                <button
                  type="button"
                  data-testid="copy-trade-history-btn"
                  onClick={handleCopyTradeHistory}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium border transition-colors cursor-pointer ${
                    isDark
                      ? 'bg-[#2a2e39] text-[#d1d4dc] hover:text-white hover:bg-[#363a45] border-[#363a45]'
                      : 'bg-white text-slate-700 hover:text-slate-900 hover:bg-slate-100 border-slate-300'
                  }`}
                  title="复制当前列表交易记录到剪贴板 (可直接粘贴到表格)"
                >
                  <Copy className="w-3 h-3" />
                  <span>复制记录</span>
                </button>
              )}
            </div>
          </div>

          {/* Trade History Table */}
          <div
            data-testid="trade-history-table-container"
            className={`flex-1 overflow-auto select-text transition-colors duration-150 ${isDark ? 'bg-[#000000]' : 'bg-white'}`}
          >
            {sortedTradeHistory.length === 0 ? (
              <div
                className={`h-full flex flex-col items-center justify-center text-[11px] gap-1.5 p-6 ${
                  isDark ? 'text-[#787b86]' : 'text-slate-500'
                }`}
              >
                <ClipboardList className="w-8 h-8 text-[#787b86]/40 mb-1" />
                <span className="font-medium text-xs">
                  {tradeHistory.length === 0
                    ? 'No completed trades yet (暂无已平仓交易记录).'
                    : '当前模式下暂无已平仓交易记录 (No trades match selected filter).'}
                </span>
                <span className={`text-[10px] ${isDark ? 'text-[#787b86]/80' : 'text-slate-400'}`}>
                  在行情图表中下单并平仓后，交易记录将自动记录在此，支持形态打标、损益归因与一键生成 A4 复盘矢量图。
                </span>
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr
                    className={`border-b text-[11px] transition-colors ${
                      isDark
                        ? 'bg-[#1e222d] text-[#787b86] border-[#2a2e39]'
                        : 'bg-slate-50 text-slate-500 border-slate-200'
                    }`}
                  >
                    <th className="py-2 px-3 font-medium">Trade ID</th>
                    <th className="py-2 px-3 font-medium">Symbol</th>
                    <th className="py-2 px-3 font-medium">Side</th>
                    <th className="py-2 px-3 font-medium">Qty</th>
                    <th className="py-2 px-3 font-medium">Entry</th>
                    <th className="py-2 px-3 font-medium">Exit</th>
                    <th className="py-2 px-3 font-medium">Net R</th>
                    <th className="py-2 px-3 font-medium">MAE / MFE</th>
                    <th className="py-2 px-3 font-medium">Tags</th>
                    <th className="py-2 px-3 font-medium">TP / SL</th>
                    <th className="py-2 px-3 font-medium">Realized P&L</th>
                    <th className="py-2 px-3 font-medium">Close Time</th>
                    <th className="py-2 px-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedTradeHistory.map((tr) => {
                    const isProfit = tr.pnl > 0;
                    const isLoss = tr.pnl < 0;
                    const pnlColorClass = isProfit
                      ? 'text-[#089981]'
                      : isLoss
                      ? 'text-[#f23645]'
                      : 'text-[#787b86]';
                    const pnlSign = isProfit ? '+' : isLoss ? '-' : '';
                    const pctSign = tr.pnlPercent > 0 ? '+' : '';
                    const displayTags =
                      tr.tags && tr.tags.length > 0
                        ? tr.tags
                        : tr.pattern && tr.pattern.trim()
                        ? [tr.pattern.trim()]
                        : [];
                    return (
                      <tr
                        key={tr.id}
                        className={`border-b transition-colors ${
                          isDark
                            ? 'border-[#2a2e39]/50 hover:bg-[#2a2e39]/60'
                            : 'border-slate-200/60 bg-white hover:bg-slate-100/80'
                        }`}
                      >
                        <td className={`py-2 px-3 font-mono font-medium ${isDark ? 'text-[#787b86]' : 'text-slate-500'}`}>
                          <div className="flex items-center gap-1.5 whitespace-nowrap">
                            <span>{getTradeDisplayNo(tr)}</span>
                            {tr.executionMode === 'jump_to_exit' ? (
                              <span
                                data-testid="badge-jump-to-exit"
                                className={`px-1 py-0.2 rounded text-[9px] font-semibold border ${
                                  isDark
                                    ? 'bg-[#8b5cf6]/20 text-[#a78bfa] border-[#8b5cf6]/30'
                                    : 'bg-[#ede9fe] text-[#7c3aed] border-[#c4b5fd]'
                                }`}
                                title="直达止盈止损"
                              >
                                直达
                              </span>
                            ) : (
                              <span
                                data-testid="badge-manual"
                                className={`px-1 py-0.2 rounded text-[9px] font-semibold border ${
                                  isDark
                                    ? 'bg-[#3b82f6]/20 text-[#60a5fa] border-[#3b82f6]/30'
                                    : 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]'
                                }`}
                                title="手动主观回放"
                              >
                                手动
                              </span>
                            )}
                          </div>
                        </td>
                        <td className={`py-2 px-3 font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>{tr.symbol}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold text-[10px] border ${
                              tr.side === 'long'
                                ? isDark
                                  ? 'bg-[#089981]/20 text-[#089981] border-[#089981]/30'
                                  : 'bg-[#e8f5e9] text-[#089981] border-[#089981]/20'
                                : isDark
                                ? 'bg-[#f23645]/20 text-[#f23645] border-[#f23645]/30'
                                : 'bg-[#ffebee] text-[#f23645] border-[#f23645]/20'
                            }`}
                          >
                            {tr.side.toUpperCase()}
                          </span>
                        </td>
                        <td className={`py-2 px-3 font-medium ${isDark ? 'text-[#d1d4dc]' : 'text-slate-900'}`}>{tr.units}</td>
                        <td className={`py-2 px-3 font-medium ${isDark ? 'text-[#d1d4dc]' : 'text-slate-900'}`}>
                          <div>{formatSymbolPrice(tr.entryPrice, tr.symbol)}</div>
                          {tr.barsBeforeEntry !== undefined ? (
                            <div
                              data-testid={`bars-before-entry-${tr.id}`}
                              className="text-[10px] text-[#787b86] flex items-center gap-1 font-normal"
                              title="开仓前观望/等待柱数"
                            >
                              <span>观望: {tr.barsBeforeEntry} 根</span>
                            </div>
                          ) : null}
                        </td>
                        <td className={`py-2 px-3 font-medium ${isDark ? 'text-[#d1d4dc]' : 'text-slate-900'}`}>
                          {formatSymbolPrice(tr.exitPrice, tr.symbol)}
                        </td>
                        <td className="py-2 px-3 font-mono">
                          {(() => {
                            const sf = calculateSetAndForgetR(tr, evalBars, evalOptions);
                            const actualR =
                              typeof tr.netR === 'number'
                                ? tr.netR
                                : tr.riskAmount && tr.riskAmount > 0
                                ? Number(((tr.pnl || 0) / tr.riskAmount).toFixed(2))
                                : 0;
                            return (
                              <div className="flex flex-col">
                                <span
                                  className={`font-bold ${
                                    actualR > 0
                                      ? 'text-[#089981]'
                                      : actualR < 0
                                      ? 'text-[#f23645]'
                                      : 'text-[#787b86]'
                                  }`}
                                >
                                  {actualR > 0 ? '+' : ''}{actualR} R
                                </span>
                                <div className="text-[10px] flex items-center gap-1 font-normal mt-0.5 whitespace-nowrap">
                                  <span className="text-[#787b86]">挂</span>
                                  {sf.isResolved ? (
                                    <>
                                      <span
                                        className={
                                          sf.setAndForgetR > 0
                                            ? 'text-[#089981]'
                                            : sf.setAndForgetR < 0
                                            ? 'text-[#f23645]'
                                            : 'text-[#787b86]'
                                        }
                                      >
                                        {sf.setAndForgetR > 0 ? '+' : ''}{sf.setAndForgetR}R
                                      </span>
                                      <span
                                        className={`text-[9px] px-1 py-0.5 rounded font-semibold ${
                                          sf.interventionDeltaR > 0
                                            ? 'text-[#089981] bg-[#089981]/15'
                                            : sf.interventionDeltaR < 0
                                            ? 'text-[#f23645] bg-[#f23645]/15'
                                            : 'text-[#787b86] bg-slate-500/10'
                                        }`}
                                      >
                                        Δ{sf.interventionDeltaR >= 0 ? '+' : ''}{sf.interventionDeltaR}R
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <span className="text-[#787b86]">待结算</span>
                                      <span className="text-[9px] px-1 py-0.5 rounded font-semibold text-[#787b86] bg-slate-500/10">
                                        Δ--
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="py-2 px-3 font-mono text-[10px]" data-testid={`mae-mfe-${tr.id}`}>
                          {tr.maeR !== undefined && tr.mfeR !== undefined ? (
                            <div className="flex flex-col">
                              <span className="text-[#089981] font-semibold">MFE: +{tr.mfeR}R</span>
                              <span className="text-[#f23645] font-semibold">MAE: {tr.maeR}R</span>
                            </div>
                          ) : (
                            <span className="text-[#787b86]">-</span>
                          )}
                          {tr.isEarlyExit && (
                            <span className="mt-0.5 px-1 py-0.2 rounded text-[9px] bg-[#e6a23c]/20 text-[#e6a23c] font-semibold border border-[#e6a23c]/30 w-fit">
                              {tr.earlyExitCategory || '提前'}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          {displayTags.length > 0 ? (
                            <div className="flex flex-wrap gap-1 max-w-[130px]">
                              {displayTags.map((tg) => (
                                <span
                                  key={tg}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                    isDark
                                      ? 'bg-[#2962ff]/15 text-[#2962ff] border-[#2962ff]/40'
                                      : 'bg-[#eef3fd] text-[#2962ff] border-[#2962ff]/30'
                                  }`}
                                >
                                  {tg}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className={isDark ? 'text-[#787b86]' : 'text-slate-400'}>-</span>
                          )}
                        </td>
                        <td className={`py-2 px-3 ${isDark ? 'text-[#787b86]' : 'text-slate-500'}`}>
                          {tr.takeProfitPrice ? `TP: ${formatSymbolPrice(tr.takeProfitPrice, tr.symbol)}` : ''}{' '}
                          {tr.stopLossPrice ? `SL: ${formatSymbolPrice(tr.stopLossPrice, tr.symbol)}` : ''}
                          {!tr.takeProfitPrice && !tr.stopLossPrice ? '-' : ''}
                        </td>
                        <td className={`py-2 px-3 font-bold ${pnlColorClass}`}>
                          {pnlSign}${Math.abs(tr.pnl).toFixed(2)} ({pctSign}
                          {tr.pnlPercent.toFixed(2)}%)
                        </td>
                        <td className={`py-2 px-3 ${isDark ? 'text-[#787b86]' : 'text-slate-500'}`}>
                          {new Date(tr.closeTime > 1e11 ? tr.closeTime : tr.closeTime * 1000).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Export Count Badge */}
                            <span
                              data-testid={`export-count-${tr.id}`}
                              className={`px-2 py-0.5 rounded font-mono font-bold text-[10px] flex items-center gap-1 border select-none ${
                                isDark
                                  ? 'bg-[#2a2e39] text-[#d1d4dc] border-[#363a45]'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                              title={`该交易已导出 SVG ${tr.svgExportCount ?? 0} 次`}
                            >
                              <span>导出: {tr.svgExportCount ?? 0}次</span>
                            </span>

                            {/* Star Toggle Button */}
                            <button
                              type="button"
                              data-testid={`star-trade-btn-${tr.id}`}
                              onClick={async () => {
                                await toggleTradeStar(tr.id);
                                showToast(tr.isStarred ? '已移出错题集' : '已收藏至错题集', 'success');
                              }}
                              className={`p-1 rounded font-bold text-[10px] transition-colors flex items-center gap-1 cursor-pointer border ${
                                tr.isStarred
                                  ? isDark
                                    ? 'bg-[#e6a23c]/20 text-[#e6a23c] border-[#e6a23c]/40'
                                    : 'bg-[#fff8e1] text-[#e6a23c] border-[#e6a23c]/30'
                                  : isDark
                                  ? 'bg-[#2a2e39] text-[#787b86] hover:text-[#e6a23c] border-[#363a45]'
                                  : 'bg-slate-100 text-slate-400 hover:text-[#e6a23c] border-slate-200'
                              }`}
                              title={tr.isStarred ? '点击取消收藏错题' : '点击收藏至错题集'}
                            >
                              <Star className={`w-3.5 h-3.5 ${tr.isStarred ? 'fill-[#e6a23c] text-[#e6a23c]' : ''}`} />
                            </button>

                            {/* Retry / Replay Trade Button */}
                            <button
                              type="button"
                              data-testid={`retry-trade-btn-${tr.id}`}
                              onClick={() => onRetryTrade?.(tr)}
                              className={`px-2 py-0.5 rounded font-bold text-[10px] transition-colors flex items-center gap-1 cursor-pointer border ${
                                isDark
                                  ? 'bg-[#22ab94]/15 hover:bg-[#22ab94] text-[#22ab94] hover:text-white border-[#22ab94]/40'
                                  : 'bg-[#e6f7f5] hover:bg-[#22ab94] text-[#00897b] hover:text-white border-[#22ab94]/30'
                              }`}
                              title="一键切片重做：将图表切至入场前一刻，重新决策"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>重做 ↺</span>
                            </button>

                            {/* Tag Button */}
                            <button
                              type="button"
                              data-testid={`tag-trade-btn-${tr.id}`}
                              onClick={() => openTagModalForTrade(tr)}
                              className={`px-2 py-0.5 rounded font-bold text-[10px] transition-colors flex items-center gap-1 cursor-pointer border ${
                                isDark
                                  ? 'bg-[#e6a23c]/15 hover:bg-[#e6a23c] text-[#e6a23c] hover:text-white border-[#e6a23c]/40'
                                  : 'bg-[#fff8e1] hover:bg-[#e6a23c] text-[#e6a23c] hover:text-white border-[#e6a23c]/30'
                              }`}
                              title="分类打标签与形态归因"
                            >
                              <Tag className="w-3 h-3" />
                              <span>标签</span>
                            </button>

                            {/* Export SVG Button */}
                            <button
                              type="button"
                              data-testid={`export-svg-btn-${tr.id}`}
                              onClick={() => handleExportTrade(tr)}
                              className={`px-2 py-0.5 rounded font-bold text-[10px] transition-colors flex items-center gap-1 cursor-pointer border ${
                                isDark
                                  ? 'bg-[#2962ff]/15 hover:bg-[#2962ff] text-[#2962ff] hover:text-white border-[#2962ff]/40'
                                  : 'bg-[#eef3fd] hover:bg-[#2962ff] text-[#2962ff] hover:text-white border-[#2962ff]/30'
                              }`}
                              title={onExportTrade ? '打开交易复盘导出弹窗' : '直接导出并下载复盘 SVG'}
                            >
                              <FileDown className="w-3 h-3" />
                              <span>导出 SVG</span>
                            </button>

                            {/* Delete Trade Button */}
                            <button
                              type="button"
                              data-testid={`delete-trade-btn-${tr.id}`}
                              onClick={async () => {
                                if (
                                  typeof window === 'undefined' ||
                                  window.confirm(`确定要删除交易记录 ${getTradeDisplayNo(tr)} 吗？`)
                                ) {
                                  await deleteTrade(tr.id);
                                  showToast(`已删除交易 ${getTradeDisplayNo(tr)}`, 'success');
                                }
                              }}
                              className={`p-1 rounded font-bold text-[10px] transition-colors flex items-center gap-1 cursor-pointer border ${
                                isDark
                                  ? 'bg-[#f23645]/15 hover:bg-[#f23645] text-[#f23645] hover:text-white border-[#f23645]/40'
                                  : 'bg-[#ffebee] hover:bg-[#f23645] text-[#f23645] hover:text-white border-[#f23645]/30'
                              }`}
                              title="删除此笔交易记录"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Performance & Analytics Dashboard */}
      {activeTab === 'analytics' && (
        <AnalyticsDashboard
          tradeHistory={tradeHistory}
          initialBalance={initialBalance}
          accountBalance={accountBalance}
          openPnL={totalOpenPnL}
          equity={equity}
          allBars={allBars}
          visibleBars={visibleBars}
          chartSymbol={symbol}
          chartTimeframe={timeframe}
          theme={theme}
        />
      )}

      {/* Tab 3: Positions & Pending Orders */}
      {activeTab === 'positions' && (
        <div className={`flex-1 flex flex-col overflow-y-auto p-4 space-y-5 transition-colors ${
          isDark ? 'bg-[#000000]' : 'bg-slate-50'
        }`}>
          {/* Active Positions Section */}
          <div
            className={`p-4 rounded-lg border transition-colors ${
              isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
            }`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#2a2e39]/50">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#089981]" />
                <h3 className={`text-sm font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  当前活动持仓 (Open Positions)
                </h3>
              </div>
              <span className="text-[11px] text-[#787b86]">
                共 {positions.length} 个持仓头寸
              </span>
            </div>

            <div className="overflow-x-auto mt-2">
              {positions.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#787b86]">
                  当前无活动持仓 (No open positions). 可在 K 线图上右键下单或等待挂单成交。
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr
                      className={`border-b text-[11px] transition-colors ${
                        isDark
                          ? 'bg-[#1e222d] text-[#787b86] border-[#2a2e39]'
                          : 'bg-slate-50 text-slate-500 border-slate-200'
                      }`}
                    >
                      <th className="py-2 px-3 font-medium">Symbol</th>
                      <th className="py-2 px-3 font-medium">Side</th>
                      <th className="py-2 px-3 font-medium">Units</th>
                      <th className="py-2 px-3 font-medium">Entry Price</th>
                      <th className="py-2 px-3 font-medium">Current Price</th>
                      <th className="py-2 px-3 font-medium">Unrealized P&L</th>
                      <th className="py-2 px-3 font-medium">TP / SL</th>
                      <th className="py-2 px-3 font-medium">Open Time</th>
                      <th className="py-2 px-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((pos) => {
                      const isProfit = pos.unrealizedPnL > 0;
                      const isLoss = pos.unrealizedPnL < 0;
                      const posColorClass = isProfit
                        ? 'text-[#089981]'
                        : isLoss
                        ? 'text-[#f23645]'
                        : 'text-[#787b86]';
                      const posSign = isProfit ? '+' : isLoss ? '-' : '';
                      const posPctSign = pos.unrealizedPnLPercent > 0 ? '+' : '';
                      return (
                        <tr
                          key={pos.id}
                          className={`border-b transition-colors ${
                            isDark
                              ? 'border-[#2a2e39]/50 hover:bg-[#2a2e39]/60'
                              : 'border-slate-200/60 bg-white hover:bg-slate-100/80'
                          }`}
                        >
                          <td className={`py-2 px-3 font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                            {pos.symbol}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`px-1.5 py-0.5 rounded font-bold text-[10px] border ${
                                pos.side === 'long'
                                  ? isDark
                                    ? 'bg-[#089981]/20 text-[#089981] border-[#089981]/30'
                                    : 'bg-[#e8f5e9] text-[#089981] border-[#089981]/20'
                                  : isDark
                                  ? 'bg-[#f23645]/20 text-[#f23645] border-[#f23645]/30'
                                  : 'bg-[#ffebee] text-[#f23645] border-[#f23645]/20'
                              }`}
                            >
                              {pos.side.toUpperCase()}
                            </span>
                          </td>
                          <td className={`py-2 px-3 font-medium ${isDark ? 'text-[#d1d4dc]' : 'text-slate-900'}`}>
                            {pos.units}
                          </td>
                          <td className={`py-2 px-3 font-mono ${isDark ? 'text-[#d1d4dc]' : 'text-slate-900'}`}>
                            {formatSymbolPrice(pos.entryPrice, pos.symbol)}
                          </td>
                          <td className={`py-2 px-3 font-mono ${isDark ? 'text-[#d1d4dc]' : 'text-slate-900'}`}>
                            {formatSymbolPrice(pos.currentPrice, pos.symbol)}
                          </td>
                          <td className={`py-2 px-3 font-mono font-bold ${posColorClass}`}>
                            {posSign}${Math.abs(pos.unrealizedPnL).toFixed(2)} ({posPctSign}
                            {pos.unrealizedPnLPercent.toFixed(2)}%)
                          </td>
                          <td className={`py-2 px-3 font-mono ${isDark ? 'text-[#787b86]' : 'text-slate-500'}`}>
                            {pos.takeProfitPrice ? `TP: ${formatSymbolPrice(pos.takeProfitPrice, pos.symbol)}` : ''}{' '}
                            {pos.stopLossPrice ? `SL: ${formatSymbolPrice(pos.stopLossPrice, pos.symbol)}` : ''}
                            {!pos.takeProfitPrice && !pos.stopLossPrice ? '-' : ''}
                          </td>
                          <td className={`py-2 px-3 ${isDark ? 'text-[#787b86]' : 'text-slate-500'}`}>
                            {new Date(pos.openTime > 1e11 ? pos.openTime : pos.openTime * 1000).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              data-testid={`close-position-btn-${pos.id}`}
                              onClick={() => {
                                if (
                                  typeof window === 'undefined' ||
                                  window.confirm(`确定要平仓持仓 ${pos.symbol} (${pos.side.toUpperCase()}) 吗？`)
                                ) {
                                  const isSameChartSymbol = symbolsMatch(symbol, pos.symbol);
                                  const lastSnapBar =
                                    pos.barsSnapshot && pos.barsSnapshot.length > 0
                                      ? pos.barsSnapshot[pos.barsSnapshot.length - 1]
                                      : undefined;
                                  const fallbackBarTime = lastSnapBar?.time ?? pos.openTime;
                                  closePosition(
                                    pos.id,
                                    isSameChartSymbol ? currentPrice : pos.currentPrice,
                                    isSameChartSymbol ? barsSnapshot : pos.barsSnapshot,
                                    isSameChartSymbol ? currentBarTime : fallbackBarTime,
                                    'EXIT_MANUAL',
                                    isSameChartSymbol ? timeframe : undefined,
                                    undefined,
                                    undefined,
                                    isSameChartSymbol ? visibleBars : pos.barsSnapshot
                                  );
                                  showToast(`已平仓 ${pos.symbol}`, 'success');
                                }
                              }}
                              className={`whitespace-nowrap shrink-0 px-2.5 py-1 rounded font-bold text-[10px] transition-colors cursor-pointer border ${
                                isDark
                                  ? 'bg-[#f23645]/20 hover:bg-[#f23645] text-[#f23645] hover:text-white border-[#f23645]/40'
                                  : 'bg-[#ffebee] hover:bg-[#f23645] text-[#f23645] hover:text-white border-[#f23645]/30'
                              }`}
                              title="手动平仓"
                            >
                              平仓
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Pending Orders Section */}
          <div
            className={`p-4 rounded-lg border transition-colors ${
              isDark ? 'bg-[#131722] border-[#2a2e39]' : 'bg-white border-slate-200 shadow-sm'
            }`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#2a2e39]/50">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#2962ff]" />
                <h3 className={`text-sm font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                  当前挂单 (Pending Orders)
                </h3>
              </div>
              <span className="text-[11px] text-[#787b86]">
                共 {orders.length} 笔挂单
              </span>
            </div>

            <div className="overflow-x-auto mt-2">
              {orders.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#787b86]">
                  当前无待成交挂单 (No pending orders). 在图表快捷交易或面板提交限价/止损单后显示。
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr
                      className={`border-b text-[11px] transition-colors ${
                        isDark
                          ? 'bg-[#1e222d] text-[#787b86] border-[#2a2e39]'
                          : 'bg-slate-50 text-slate-500 border-slate-200'
                      }`}
                    >
                      <th className="py-2 px-3 font-medium">Order ID</th>
                      <th className="py-2 px-3 font-medium">Symbol</th>
                      <th className="py-2 px-3 font-medium">Side</th>
                      <th className="py-2 px-3 font-medium">Type</th>
                      <th className="py-2 px-3 font-medium">Price</th>
                      <th className="py-2 px-3 font-medium">Units</th>
                      <th className="py-2 px-3 font-medium">TP / SL</th>
                      <th className="py-2 px-3 font-medium">Created Time</th>
                      <th className="py-2 px-3 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((ord) => (
                      <tr
                        key={ord.id}
                        className={`border-b transition-colors ${
                          isDark
                            ? 'border-[#2a2e39]/50 hover:bg-[#2a2e39]/60'
                            : 'border-slate-200/60 bg-white hover:bg-slate-100/80'
                        }`}
                      >
                        <td className={`py-2 px-3 font-mono ${isDark ? 'text-[#787b86]' : 'text-slate-500'}`}>
                          {ord.orderNo || ord.id}
                        </td>
                        <td className={`py-2 px-3 font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                          {ord.symbol}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold text-[10px] border ${
                              ord.side === 'buy'
                                ? isDark
                                  ? 'bg-[#089981]/20 text-[#089981] border-[#089981]/30'
                                  : 'bg-[#e8f5e9] text-[#089981] border-[#089981]/20'
                                : isDark
                                ? 'bg-[#f23645]/20 text-[#f23645] border-[#f23645]/30'
                                : 'bg-[#ffebee] text-[#f23645] border-[#f23645]/20'
                            }`}
                          >
                            {ord.side.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-2 px-3 uppercase font-medium text-[10px] text-[#2962ff]">
                          {ord.type}
                        </td>
                        <td className={`py-2 px-3 font-mono font-medium ${isDark ? 'text-[#d1d4dc]' : 'text-slate-900'}`}>
                          {formatSymbolPrice(ord.price, ord.symbol)}
                        </td>
                        <td className={`py-2 px-3 font-medium ${isDark ? 'text-[#d1d4dc]' : 'text-slate-900'}`}>
                          {ord.units}
                        </td>
                        <td className={`py-2 px-3 font-mono ${isDark ? 'text-[#787b86]' : 'text-slate-500'}`}>
                          {ord.takeProfitPrice ? `TP: ${formatSymbolPrice(ord.takeProfitPrice, ord.symbol)}` : ''}{' '}
                          {ord.stopLossPrice ? `SL: ${formatSymbolPrice(ord.stopLossPrice, ord.symbol)}` : ''}
                          {!ord.takeProfitPrice && !ord.stopLossPrice ? '-' : ''}
                        </td>
                        <td className={`py-2 px-3 ${isDark ? 'text-[#787b86]' : 'text-slate-500'}`}>
                          {new Date(ord.createdAt > 1e11 ? ord.createdAt : ord.createdAt * 1000).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            data-testid={`cancel-order-btn-${ord.id}`}
                            onClick={() => {
                              cancelOrder(ord.id);
                              showToast(`已撤销挂单 ${ord.symbol}`, 'success');
                            }}
                            className={`whitespace-nowrap shrink-0 px-2.5 py-1 rounded font-bold text-[10px] transition-colors cursor-pointer border ${
                              isDark
                                ? 'bg-[#787b86]/20 hover:bg-[#787b86] text-[#d1d4dc] hover:text-white border-[#787b86]/40'
                                : 'bg-slate-200 hover:bg-slate-300 text-slate-700 hover:text-slate-900 border-slate-300'
                            }`}
                            title="撤销该挂单"
                          >
                            撤单
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div
          data-testid="download-svg-toast"
          className={`fixed bottom-5 right-5 z-50 ${
            toastIconType === 'warning' ? 'bg-[#d97706]' : 'bg-[#089981]'
          } text-white px-4 py-2 rounded-lg shadow-xl text-xs font-semibold flex items-center gap-2 pointer-events-none transition-all duration-200`}
        >
          {toastIconType === 'download' ? (
            <FileDown className="w-4 h-4" />
          ) : toastIconType === 'warning' ? (
            <AlertTriangle className="w-4 h-4" />
          ) : (
            <CheckCircle className="w-4 h-4" />
          )}
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
